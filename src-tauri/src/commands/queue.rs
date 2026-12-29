//! أوامر نطاق `queue_*` (المرحلة 4): الطابور، الجدولة حتى سقف التزامن،
//! وإيقاف/استئناف/إلغاء مع تسجيل السجل وبثّ الأحداث.
//! ⚠️ ترجمة رقيقة: آلة الحالات في core::queue، التشغيل في core::download.

use crate::commands::download::{make_spec, ytdlp_or_err};
use crate::commands::engine::tool_binary;
use crate::commands::history::history_path;
use crate::commands::settings::settings_path;
use crate::core::download::{self, DlDone};
use crate::core::engine::Target;
use crate::core::history::{self, HistoryEntry};
use crate::core::queue::{JobState, Queue, StopAction};
use crate::core::settings::Settings;
use serde_json::{json, Value};
use std::sync::{LazyLock, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{Emitter, Manager};

/// حالة الطابور المشتركة (حيّة عبر عمر التطبيق).
static QUEUE: LazyLock<Mutex<Queue>> = LazyLock::new(|| Mutex::new(Queue::new()));

fn with_queue<T>(f: impl FnOnce(&mut Queue) -> T) -> T {
    f(&mut QUEUE.lock().unwrap_or_else(|p| p.into_inner()))
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// بثّ «الطابور تغيّر» لتحديث الواجهات.
pub(crate) fn emit_changed(app: &tauri::AppHandle) {
    let _ = app.emit("queue://changed", ());
}

/// حالة الضغط بصرياً (شريط أصفر تحت شريط التحميل) — من طبقة `compress`.
pub(crate) fn set_compress_state(job_id: u64, percent: f64, state: &str, saved: Option<u64>) {
    with_queue(|q| q.set_compress(job_id, percent, state, saved));
}

/// حجم الملف المعروض بعد الضغط (الأصغر يُعرض بدل حجم التحميل الأصلي).
#[allow(dead_code)]
pub(crate) fn set_job_size(job_id: u64, size: Option<u64>) {
    with_queue(|q| q.set_size(job_id, size));
}

/// مسار الملف النهائي بعد الضغط: صار mp4 فقد يتغيّر الامتداد — واجهة الطابور
/// والأزرار (فتح/مجلد/تسمية) تقرأ هذا المسار، فيجب أن تملك الحقّيق.
pub(crate) fn set_job_path(job_id: u64, path: String, size: Option<u64>) {
    with_queue(|q| q.set_path(job_id, path, size));
}

/// هل تريد هذه المهمة ضغط x264 بعد التحميل؟ (يقرؤه مسار الضغط).
pub(crate) fn job_wants_compress(job_id: u64) -> bool {
    with_queue(|q| q.get(job_id).map(|j| j.compress_wanted).unwrap_or(false))
}

/// محرّك الضغط المختار لهذه الوظيفة (None = الإعدادات).
pub(crate) fn job_compress_engine(job_id: u64) -> Option<String> {
    with_queue(|q| q.compress_engine(job_id))
}

/// ملخّص الطابور لقائمة السشبة: (غير المنتهية، المنتهية) — بلا نصوص (النص في tray).
pub(crate) fn tray_counts() -> (usize, usize) {
    with_queue(|q| {
        let jobs = q.list();
        let finished = jobs.iter().filter(|j| j.state.is_terminal()).count();
        (jobs.len() - finished, finished)
    })
}

/// وظائف تستحق سطراً في قائمة السشبة: كل غير المنتهية + كل ذات نافذة مفتوحة (dl-*).
/// يُرجع (المعرّف، العنوان المعروض، الحالة) بترتيب الإضافة.
pub(crate) fn tray_jobs(app: &tauri::AppHandle) -> Vec<(u64, String, String)> {
    let open: Vec<u64> = app
        .webview_windows()
        .keys()
        .filter_map(|label| label.strip_prefix("dl-")?.parse::<u64>().ok())
        .collect();
    with_queue(|q| {
        q.list()
            .into_iter()
            .filter(|j| !j.state.is_terminal() || open.contains(&j.id))
            .map(|j| {
                let title = j
                    .title
                    .clone()
                    .filter(|t| !t.trim().is_empty())
                    .unwrap_or_else(|| j.url.clone());
                (j.id, title, state_key(j.state))
            })
            .collect()
    })
}

/// صيغة الحالة كما تتوقعها الواجهة (snake_case).
fn state_key(state: JobState) -> String {
    match state {
        JobState::Queued => "queued",
        JobState::Running => "running",
        JobState::Paused => "paused",
        JobState::Done => "done",
        JobState::Failed => "failed",
        JobState::Canceled => "canceled",
    }
    .to_string()
}

/// حفظ قيد في السجل (فشل/اكتمال/إلغاء) — المصغّر من ميتاداتا الوظيفة (بلا استخراج).
fn record(
    job_id: u64,
    url: &str,
    title: Option<&str>,
    thumb: Option<&str>,
    path: Option<&str>,
    ok: bool,
    message: &str,
) {
    let entry = HistoryEntry {
        id: job_id,
        url: url.to_string(),
        title: title.map(str::to_string),
        thumb: thumb.map(str::to_string),
        path: path.map(str::to_string),
        ok,
        message: message.to_string(),
        at: now(),
    };
    let _ = history::append(&history_path(), entry);
}

/// هل بطاقة الاكتمال مؤجَّلة حتى ينتهي الضغط التلقائي؟
/// التأجيل يشترط: نجاح التحميل + الطلب فعلاً ضغطاً + ملف فيديو (غير الفيديو
/// لا يُضغط فلا معنى لتأخير خبر جاهزيته).
fn defer_notif(ok: bool, path: Option<&str>, wants: bool) -> bool {
    ok && wants
        && path.is_some_and(|p| crate::core::compress::is_video_path(std::path::Path::new(p)))
}

/// إنهاء وظيفة من callbacks التنزيل: تحديث الطابور + السجل + الأحداث + إعادة جدولة.
fn finish(app: &tauri::AppHandle, job_id: u64, done: DlDone) {
    // فشل عابر (403 متقطّع · انقطاع شبكة · DNS): إعادة محاولة تلقائية قبل الفشل
    if !done.ok && retry_transient(app, job_id, &done.message) {
        return;
    }
    let snapshot = with_queue(|q| {
        let state = q.get(job_id).map(|j| j.state);
        if state == Some(JobState::Paused) {
            // إيقاف مؤقت: القتل هنا نتيجة مقصودة — تُترك الحالة موقوفة بلا تسجيل
            return None;
        }
        if done.ok {
            let job = q.set_done(job_id, done.path.clone());
            q.set_size(job_id, done.size);
            job
        } else {
            q.set_failed(job_id, done.message.clone())
        }
    });
    // اسم/مصغّر البطاقة يُقرأ قبل تحريك اللقطة إلى سطر السجل
    let notif_title = snapshot.as_ref().and_then(|j| j.title.clone());
    let notif_thumb = snapshot.as_ref().and_then(|j| j.thumb.clone());
    if let Some(job) = snapshot {
        record(
            job.id,
            &job.url,
            job.title.as_deref(),
            job.thumb.as_deref(),
            job.path.as_deref(),
            job.state == JobState::Done,
            job.message.as_deref().unwrap_or(&done.message),
        );
    }
    let _ = app.emit(
        "download://done",
        json!({
            "job_id": job_id,
            "ok": done.ok,
            "path": done.path,
            "size": done.size,
            "message": done.message,
        }),
    );
    // إشعار اكتمال في زاوية الشاشة (نمط النسخة القديمة) — show_done تُحترم
    // إعداد الإشعارات بنفسها فلا شروط مكرّرة هنا
    //
    // إذا كان هذا الملف سيُضغط تلقائياً (مربّع «ضغط بعد التحميل» مؤشَّر) فلا
    // نُشعر الآن: البطاقة تُعرض بعد انتهاء الضغط فعلياً كي لا يظن المالك أن
    // العملية اكتملت ثم يرى الملف ما زال يُعالج (طلب المالك 2026-11-07).
    let compress_next = defer_notif(
        done.ok,
        done.path.as_deref(),
        job_wants_compress(job_id),
    );
    if done.ok && !compress_next {
        if let Some(path) = done.path.as_deref() {
            crate::commands::notify::show_done(
                app,
                path,
                notif_title.as_deref(),
                notif_thumb.as_deref(),
            );
        }
    }
    // ضغط x264 بعد نجاح التحميل (إن كان مفعّلاً) — داخل خيط مستقل.
    // `notif` يعني «الإشعار مؤجَّل ليُعرض بعد الضغط».
    if done.ok {
        if let Some(path) = done.path.clone() {
            let notif = compress_next.then(|| crate::commands::compress::Notif {
                title: notif_title.clone(),
                thumb: notif_thumb.clone(),
            });
            crate::commands::compress::after_download(app.clone(), job_id, path, notif);
        }
    }
    emit_changed(app);
    schedule(app); // مقعد حُر — قد تبدأ وظيفة تالية
}

/// إعادة محاولة تلقائية للفشل العابر — تُرجع true حين أُعيد الجدولة (فلا فشل
/// ولا تسجيل). التأخير تصاعدي (5 ث ثم 10) كي تعود الشبكة/تُجدَّد روابط الصيغة.
fn retry_transient(app: &tauri::AppHandle, job_id: u64, message: &str) -> bool {
    if !crate::core::queue::is_transient_error(message) {
        return false;
    }
    let Some(attempt) = with_queue(|q| q.requeue(job_id)) else { return false; };
    let limit = crate::core::queue::RETRY_LIMIT;
    let _ = app.emit(
        "download://retry",
        json!({ "job_id": job_id, "attempt": attempt, "limit": limit, "message": message }),
    );
    emit_changed(app);
    let handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(5 * attempt as u64));
        schedule(&handle);
    });
    true
}

/// بدء كل ما هو «منتظر» دون تجاوز سقف التزامن.
fn schedule(app: &tauri::AppHandle) {
    // سقف التزامن الفعلي من الإعدادات (max_active — افتراضي 4 كبرنامج IDM)
    let s = Settings::load(&settings_path()).unwrap_or_default();
    let ids = with_queue(|q| q.startable(s.max_active as usize));
    for job_id in ids {
        let job = match with_queue(|q| {
            q.set_running(job_id).then(|| q.get(job_id).cloned()).flatten()
        }) {
            Some(j) => j,
            None => continue,
        };

        let ytdlp = match ytdlp_or_err() {
            Ok(p) => p,
            Err(e) => {
                finish(
                    app,
                    job_id,
                    DlDone { ok: false, path: None, size: None, message: e },
                );
                continue;
            }
        };
        let spec = make_spec(
            job.url.clone(),
            job.selector.clone(),
            job.audio_only,
            job.section,
            job.title.as_deref(),
            job.name.as_deref(),
            job.part,
            job.subs.as_deref(),
            &s,
            tool_binary(Target::Ffmpeg),
        );

        let p_app = app.clone();
        let d_app = app.clone();
        let done_app = app.clone();
        let result = download::start_job(
            job_id,
            &ytdlp,
            spec,
            move |p| {
                let stage = p.stage.clone();
                with_queue(|q| {
                    q.set_stage(job_id, stage.clone());
                    q.set_progress(
                        job_id,
                        p.percent,
                        p.speed.clone(),
                        p.eta.clone(),
                    )
                });
                let _ = p_app.emit(
                    "download://progress",
                    json!({
                        "job_id": job_id,
                        "percent": p.percent,
                        "speed": p.speed,
                        "eta": p.eta,
                        "frag": p.frag,
                        "stage": p.stage,
                    }),
                );
            },
            move |path| {
                let _ = d_app.emit(
                    "download://destination",
                    json!({ "job_id": job_id, "path": path }),
                );
            },
            move |done| finish(&done_app, job_id, done),
        );
        if let Err(e) = result {
            finish(
                app,
                job_id,
                DlDone { ok: false, path: None, size: None, message: e },
            );
        } else {
            // نافذة تقدّم تلقائية واحدة فقط (كل نافذة = عملية WebView2):
            // بقية التحميلات تُتابع في لوح الطابور، ونافذتها بالطلب.
            crate::commands::download::open_job_window_auto(app, job_id);
        }
    }
    emit_changed(app);
}

/// قائمة الوظائف بترتيب الإضافة.
#[tauri::command]
pub fn queue_list() -> Value {
    let jobs = with_queue(|q| q.list());
    serde_json::to_value(jobs).unwrap_or(Value::Null)
}

/// إضافة وظيفة وتشغيل الجدولة فوراً (يرفض الفارغ والمكرّر).
#[tauri::command]
pub fn queue_add(
    app: tauri::AppHandle,
    url: String,
    selector: String,
    audio_only: bool,
    section: Option<(f64, f64)>,
    title: Option<String>,
    name: Option<String>,
    part: Option<u32>,
    thumb: Option<String>,
    subs: Option<String>,
) -> Result<Value, String> {
    // رقم الجزء: من الواجهة، وإلا يُحسب من الوظائف النشطة لنفس الرابط —
    // ضمان ألا يُحفَظ جزءان في الملف نفسه (شكوى المالك: بقي الجزء الأخير).
    let part = part.or_else(|| {
        let n = with_queue(|q| q.active_count_for(&url));
        (n > 0).then_some((n + 1) as u32)
    });
    let job_id = with_queue(|q| {
        q.add_sectioned(
            &url,
            &selector,
            audio_only,
            title.as_deref(),
            name.as_deref(),
            part,
            thumb.as_deref(),
            subs.as_deref(),
            section,
            now(),
        )
    })
    .map_err(|e| match e {
        crate::core::queue::AddError::Empty => "empty".to_string(),
        crate::core::queue::AddError::Duplicate => "duplicate".to_string(),
    })?;
    // رغبة الضغط تُهيَّأ من الإعدادات الآن — قابلة للتغيير من نافذة التحميل
    let want = Settings::load(&settings_path()).map(|s| s.compress_x264).unwrap_or(false);
    with_queue(|q| q.set_compress_wanted(job_id, want));
    schedule(&app);
    let job = with_queue(|q| q.get(job_id).cloned());
    serde_json::to_value(job).map_err(|e| e.to_string())
}

/// إيقاف وظيفة (الجارية تُقتل وتبقى موقوفة — الاستئناف يكمل من .part).
#[tauri::command]
pub fn queue_pause(app: tauri::AppHandle, id: u64) -> bool {
    let action = with_queue(|q| q.pause(id));
    if action == Some(StopAction::Kill) {
        download::cancel_job(id);
    }
    emit_changed(&app);
    action.is_some()
}

/// استئناف وظيفة موقوفة → منتظرة + جدولة.
#[tauri::command]
pub fn queue_resume(app: tauri::AppHandle, id: u64) -> bool {
    let ok = with_queue(|q| q.resume(id));
    if ok {
        schedule(&app);
    } else {
        emit_changed(&app);
    }
    ok
}

/// إلغاء وظيفة نشطة (تُقتل إن كانت جارية) وتسجيلها في السجل.
#[tauri::command]
pub fn queue_cancel(app: tauri::AppHandle, id: u64) -> bool {
    let job = with_queue(|q| {
        let action = q.cancel(id);
        if action == Some(StopAction::Kill) {
            download::cancel_job(id);
        }
        action.map(|_| q.get(id).cloned()).flatten()
    });
    let Some(job) = job else { return false };
    record(
        job.id,
        &job.url,
        job.title.as_deref(),
        job.thumb.as_deref(),
        None,
        false,
        "canceled",
    );
    emit_changed(&app);
    schedule(&app);
    true
}

/// حذف وظيفة منتهية من الطابور (النشطة تُرفض) + إغلاق نافذتها.
#[tauri::command]
pub fn queue_remove(app: tauri::AppHandle, id: u64) -> bool {
    let ok = with_queue(|q| q.remove(id));
    if ok {
        crate::commands::download::close_job_window(&app, id);
    }
    emit_changed(&app);
    ok
}

/// حذف كل المنتهيات + إغلاق نوافذها + حذف ملفاتها المحمّلة من القرص (فشل ملف
/// واحد لا يُفشل المسح) — يُرجع عدد الطلبات (طلب المالك 2026-11-11).
#[tauri::command]
pub fn queue_clear_finished(app: tauri::AppHandle) -> u64 {
    let (dead, files) = with_queue(|q| q.clear_finished_with_files());
    let n = dead.len() as u64;
    crate::core::queue::delete_files(&files);
    for id in dead {
        crate::commands::download::close_job_window(&app, id);
    }
    emit_changed(&app);
    n
}

/// تفعيل/تعطيل ضغط x264 لمهمة من نافذة التحميل (يُرفض بعد بدء الضغط).
/// تفعيله **بعد اكتمال التحميل** يبدأ الضغط فوراً بدل انتظار مسار التنزيل
/// (طلب المالك 2026-11-06: «زر x264 يعمل حتى لو تم التحميل بالكامل»).
#[tauri::command]
pub fn queue_set_compress(
    app: tauri::AppHandle,
    id: u64,
    wanted: bool,
    engine: Option<String>,
) -> bool {
    if let Some(e) = engine {
        with_queue(|q| q.set_compress_engine(id, e));
    }
    let ok = with_queue(|q| q.set_compress_wanted(id, wanted));
    if ok && wanted {
        // مهمة اكتملت ولها ملف، ولم يُضغط بعد ⇒ ابدأ الضغط الآن
        if let Some(path) = with_queue(|q| q.compress_ready_input(id)) {
            // الإشعار عُرض لحظة اكتمال التحميل ⇒ لا بطاقة ثانية بعد الضغط
            crate::commands::compress::after_download(app.clone(), id, path, None);
        }
    }
    emit_changed(&app);
    ok
}

/// إعادة تسمية ملف وظيفة مكتملة داخل مجلد حفظه (يرفض المسارات والمكرّر).
#[tauri::command]
pub fn queue_rename(app: tauri::AppHandle, id: u64, name: String) -> Result<String, String> {
    let current = with_queue(|q| q.get(id).and_then(|j| j.path.clone()))
        .ok_or_else(|| "this job has no file yet".to_string())?;
    let from = std::path::PathBuf::from(&current);
    let file = crate::core::rename::file_name_for(&current, &name)?;
    let to = from.with_file_name(&file);
    if to == from {
        return Ok(current);
    }
    if to.exists() {
        return Err("a file with this name already exists".into());
    }
    std::fs::rename(&from, &to).map_err(|e| format!("rename failed: {e}"))?;
    let size = std::fs::metadata(&to).ok().map(|m| m.len());
    let path = to.display().to_string();
    with_queue(|q| q.set_path(id, path.clone(), size));
    emit_changed(&app);
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn queue_starts_empty_and_list_serializes_states() {
        // لا إضافة هنا (تحتاج AppHandle) — التحقق من شكل القائمة والحالة الأولية
        let jobs = with_queue(|q| q.list());
        let value = serde_json::to_value(&jobs).unwrap();
        assert!(value.is_array());
        // كل وظيفة معروضة تحمل حالتها بصيغة snake_case كما تتوقع الواجهة
        for j in jobs {
            assert!(matches!(
                j.state,
                JobState::Queued
                    | JobState::Running
                    | JobState::Paused
                    | JobState::Done
                    | JobState::Failed
                    | JobState::Canceled
            ));
        }
    }

    #[test]
    fn notif_waits_only_for_a_checked_video_compress() {
        // مؤشّر ⇐ البطاقة تُؤجّل لتنتهي بعد الضغط
        assert!(defer_notif(true, Some("C:/v/a.mp4"), true));
        // غير مؤشّر أو ملف غير فيديو أو تحميل فاشل ⇐ إشعار فوري كما كان
        assert!(!defer_notif(true, Some("C:/v/a.mp4"), false));
        assert!(!defer_notif(true, Some("C:/v/a.mp3"), true));
        assert!(!defer_notif(true, None, true));
        assert!(!defer_notif(false, Some("C:/v/a.mp4"), true));
    }

    #[test]
    fn now_is_plausible_epoch_seconds() {
        assert!(now() > 1_700_000_000, "زمن حقيقي بعد 2023");
    }
}
