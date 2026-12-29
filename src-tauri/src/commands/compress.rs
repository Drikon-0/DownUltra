//! ضغط x264 التلقائي بعد التحميل — ربط رقيق فقط: الإعداد + المسار + الأحداث.
//! ⚠️ كل منطق الضغط في `core::compress` (مُختبَر بلا واجهة)؛ هنا لا شيء غير الربط.

use crate::commands::engine::tool_binary;
use crate::commands::queue::set_compress_state;
use crate::commands::settings::settings_path;
use crate::core::compress::{self, Engine, GpuKind, Plan, Quality};
use crate::core::encoder::Codec;
use crate::core::target as qtarget;
use crate::core::{caps, vmaf};
use crate::core::engine::Target;
use crate::core::settings::Settings;
use serde_json::json;
use std::path::Path;
use std::path::PathBuf;
use std::sync::OnceLock;
use tauri::Emitter;

/// بيانات إشعار الاكتمال المؤجَّل: يُعرض بعد انتهاء الضغط بدل لحظة التحميل.
pub(crate) struct Notif {
    pub title: Option<String>,
    pub thumb: Option<String>,
}

/// عرض الإشعار المؤجَّل (إن وُجد) — نداء واحد من كل مسارات الخروج.
fn done_notif(app: &tauri::AppHandle, path: &str, notif: Option<Notif>) {
    if let Some(n) = notif {
        crate::commands::notify::show_done(app, path, n.title.as_deref(), n.thumb.as_deref());
    }
}

/// نوع المُرمِّز العتادي **الذي يرمّز فعلاً** على هذا الجهاز (مرة واحدة).
/// القائمة وحدها تكذب (تُسرد مُرمِّزات عتاد غير موجودة)، ونتيجتها كانت فشل
/// الضغط على أي جهاز بلا NVIDIA — يُقاس إطار حقيقي قبل الوثوق.
fn gpu_kind(ffmpeg: &Path) -> Option<GpuKind> {
    static KIND: OnceLock<Option<GpuKind>> = OnceLock::new();
    *KIND.get_or_init(|| caps::working_gpu(ffmpeg))
}

/// سقوط آمن: خطة العتاد إن فشلت أثناء الترميز تُعاد مرة على المعالج،
/// فلا يبقى التحميل بلا نسخة مضغوطة بسبب مُرمِّز «يسرد نفسه ولا يعمل».
fn run_guarded<T>(
    plan: &Plan,
    mut run: impl FnMut(&Plan) -> Result<T, String>,
) -> Result<T, String> {
    match run(plan) {
        Err(_) if plan.engine == Engine::Gpu => {
            run(&Plan::resolved(Engine::Cpu, None, plan.quality))
        }
        other => other,
    }
}

/// خطة الوظيفة: المحرّك من رغبة المهمة أو الإعدادات، والجودة من الإعدادات.
/// وضع `auto` يستخدم نتيجة آخر قياس، وإلا GPU إن توفّر.
fn plan_for(ffmpeg: &Path, job_engine: Option<&str>) -> Plan {
    let s = Settings::load(&settings_path()).unwrap_or_default();
    let quality = Quality::from_key(&s.compress_quality);
    let gpu = gpu_kind(ffmpeg);
    let key = job_engine.unwrap_or(s.compress_engine.as_str());
    let engine = if key.eq_ignore_ascii_case("auto") {
        match (s.compress_engine_faster.as_deref(), gpu) {
            (Some("gpu"), Some(_)) => Engine::Gpu,
            (Some(_), _) => Engine::Cpu,
            (None, Some(_)) => Engine::Gpu,
            (None, None) => Engine::Cpu,
        }
    } else {
        Engine::from_key(key)
    };
    Plan::resolved(engine, gpu, quality)
}

/// انتظار المحرّك أثناء تثبيته التلقائي عند أول تشغيل (حتى دقيقتين):
/// تنزيل ffmpeg كبير، وكان يسبقه بدء تحميلٍ فيُعلن الضغط فشلاً بلا سبب.
fn wait_for_ffmpeg() -> Option<PathBuf> {
    for _ in 0..60 {
        std::thread::sleep(std::time::Duration::from_secs(2));
        if let Some(p) = tool_binary(Target::Ffmpeg) {
            return Some(p);
        }
    }
    None
}

/// اختبار سرعة صغير لـ CPU وGPU معاً ⇒ يُحفظ الأسرع ويُعاد للتلوين فوراً.
#[tauri::command]
pub fn compress_bench() -> serde_json::Value {
    let Some(ffmpeg) = tool_binary(Target::Ffmpeg) else {
        return json!({ "error": "ffmpeg not found" });
    };
    let s = Settings::load(&settings_path()).unwrap_or_default();
    let quality = Quality::from_key(&s.compress_quality);
    let gpu = gpu_kind(&ffmpeg);
    let cpu_ms = compress::bench_ms(&ffmpeg, &Plan::new(Engine::Cpu, None, quality));
    let gpu_ms = gpu.and_then(|k| compress::bench_ms(&ffmpeg, &Plan::new(Engine::Gpu, Some(k), quality)));
    let winner = match (cpu_ms, gpu_ms) {
        (Some(c), Some(g)) => {
            if g < c {
                Engine::Gpu
            } else {
                Engine::Cpu
            }
        }
        (None, Some(_)) => Engine::Gpu,
        _ => Engine::Cpu,
    };
    // الحفظ: وضع auto يستخدم الفائز في كل ضغطة قادمة
    let mut next = s;
    next.compress_engine_faster = Some(winner.key().to_string());
    let _ = next.save(&settings_path());
    json!({
        "cpu_ms": cpu_ms,
        "gpu_ms": gpu_ms,
        "gpu": gpu.map(|k| k.encoder()),
        "winner": winner.key(),
        "quality": quality.key(),
    })
}

/// وصف ملفات الضاغط المستقلة (سحب وإفلات أو اختيار يدوي): الاسم والحجم والفيديو.
#[tauri::command]
pub fn compress_probe(paths: Vec<String>) -> Vec<compress::FileInfo> {
    paths
        .iter()
        .map(|p| compress::file_info(Path::new(p)))
        .collect()
}

/// بثّ حالة ملف واحد في عرض الضاغط — نفس حلبة `download://compress`.
fn emit_file(
    app: &tauri::AppHandle,
    id: &str,
    percent: f64,
    state: &str,
    before: Option<u64>,
    after: Option<u64>,
    message: Option<String>,
) {
    emit_file_at(app, id, percent, state, before, after, None, message, None);
}

/// بثّ نتيجة ملف مع مساره النهائي (يُصبح mp4 بعد الضغط).
fn emit_file_at(
    app: &tauri::AppHandle,
    id: &str,
    percent: f64,
    state: &str,
    before: Option<u64>,
    after: Option<u64>,
    path: Option<&str>,
    message: Option<String>,
    vmaf: Option<f64>,
) {
    let _ = app.emit(
        "compress://file",
        json!({
            "id": id,
            "percent": percent,
            "state": state,
            "before": before,
            "after": after,
            "path": path,
            "saved": match (before, after) {
                (Some(b), Some(a)) => Some(b.saturating_sub(a)),
                _ => None,
            },
            "message": message,
            "vmaf": vmaf,
        }),
    );
}

/// ضغط ملف اختياري من جهاز المستخدم (عرض الضاغط) — يعمل في خيط مستقل
/// ويبثّ `compress://file` بالتقدّم ثم بالنتيجة. المحرّك من الإعدادات والجودة من الطلب.
/// هنا **لا يُحذف الأصل**: تُكتب نسخة جديدة بجانبه (`الاسم.compressed.<صيغة>`) —
/// خلافاً لضغط ما بعد التحميل الذي يستبدل الأصل.
#[tauri::command]
pub fn compress_local(
    app: tauri::AppHandle,
    id: String,
    path: String,
    quality: String,
    format: Option<String>,
    codec: Option<String>,
    target: Option<f64>,
) -> bool {
    // صيغة الخروج: اختيار المستخدم عند الإفلات — والافتراضي mp4 كما كان
    let fmt = compress::Format::from_key(format.as_deref().unwrap_or("mp4"));
    let Some(ffmpeg) = tool_binary(Target::Ffmpeg) else {
        emit_file(
            &app,
            &id,
            0.0,
            "failed",
            None,
            None,
            Some("ffmpeg not found".into()),
        );
        return false;
    };
    let input = PathBuf::from(&path);
    if !compress::is_video_path(&input) {
        emit_file(&app, &id, 0.0, "failed", None, None, Some("not a video".into()));
        return false;
    }
    // الجودة من المستخدم، والمحرّك (CPU/GPU/auto) من إعدادات البرنامج
    let base = plan_for(&ffmpeg, None);
    let plan = Plan::resolved(base.engine, base.gpu, Quality::from_key(&quality));
    // المُرمِّز: اختيار المستخدم، و"auto" = أفضل ما يعمل فعلاً على هذا الجهاز.
    // WebM يبقى VP9 ولا معنى لاختيار الترميز معه.
    let want = codec.as_deref().and_then(Codec::from_key);
    let enc = if fmt == compress::Format::WebM {
        None
    } else {
        caps::resolve(&ffmpeg, want)
    };
    emit_file(&app, &id, 0.0, "running", None, None, None);
    std::thread::spawn(move || {
        // هدف الجودة (اختياري): قياس VMAF على عيّنة ← أصغر إعداد يبلغه
        let mut opts = compress::Opts { enc, crf: None };
        let mut measured = None;
        if let (Some(e), Some(goal)) = (enc, target.filter(|t| *t > 0.0)) {
            if vmaf::supported(&ffmpeg) {
                if let Ok(choice) = qtarget::pick(&ffmpeg, &input, e, goal) {
                    opts.crf = Some(choice.level);
                    measured = Some(choice.vmaf);
                }
            }
        }
        let progress_app = app.clone();
        let progress_id = id.clone();
        let result = run_guarded(&plan, |p| {
            compress::run_copy_opts(&ffmpeg, &input, p, fmt, opts, |percent| {
                emit_file(&progress_app, &progress_id, percent, "running", None, None, None);
            })
        });
        match result {
            Ok(outcome) => {
                let state = if outcome.replaced() { "done" } else { "skipped" };
                // المسار النهائي (نسخة `.compressed`) ⇒ يُرسل مع النتيجة
                emit_file_at(
                    &app,
                    &id,
                    100.0,
                    state,
                    Some(outcome.before),
                    Some(outcome.after),
                    Some(&outcome.path.to_string_lossy()),
                    None,
                    measured,
                );
            }
            Err(message) => emit_file(&app, &id, 0.0, "failed", None, None, Some(message)),
        }
    });
    true
}

/// إشعار اكتمال دفعة الضغط اليدوي — نفس بطاقة اكتمال التحميل: تحترم إعدادات
/// الإشعارات والصوت، وتظهر فوق النوافذ ولو كان التطبيق في الخلفية (طلب المالك
/// 2026-11-11: فيديو طويل يُترك في الخلفية). النص يأتي من الواجهة بلغة المستخدم.
#[tauri::command]
pub fn compress_notify(app: tauri::AppHandle, title: String, path: String) -> bool {
    crate::commands::notify::show_done(&app, &path, Some(&title), None);
    true
}

/// تشغيل الضغط لوظيفة اكتمل تحميلها (إن كان مُفعّلاً في الإعدادات).
/// يعمل في خيط مستقل فلا يعطّل الطابور، ويبثّ `download://compress`:
/// `{ job_id, percent, state: running|done|failed|skipped, saved }`.
/// `notif` = إشعار اكتمال مؤجَّل من الطابور يُعرض **بعد** انتهاء الضغط.
pub(crate) fn after_download(
    app: tauri::AppHandle,
    job_id: u64,
    path: String,
    notif: Option<Notif>,
) {
    // القرار لهذه المهمة (يُهيَّأ من الإعدادات ويُعدَّل من نافذة التحميل).
    if !crate::commands::queue::job_wants_compress(job_id) {
        return;
    }
    let input = PathBuf::from(&path);
    if !compress::is_video_path(&input) {
        emit(&app, job_id, 0.0, "skipped", None);
        done_notif(&app, &path, notif);
        return;
    }
    let Some(ffmpeg) = tool_binary(Target::Ffmpeg).or_else(wait_for_ffmpeg) else {
        // بلا ffmpeg لا ضغط — تُعلن الحالة بدل الصمت
        set_compress_state(job_id, 0.0, "failed", None);
        emit(&app, job_id, 0.0, "failed", None);
        done_notif(&app, &path, notif);
        return;
    };

    // المحرّك: رغبة المهمة (CPU/GPU/AUTO) وما ضبطه المستخدم في الإعدادات
    let engine = crate::commands::queue::job_compress_engine(job_id);
    let plan = plan_for(&ffmpeg, engine.as_deref());

    set_compress_state(job_id, 0.0, "running", None);
    emit(&app, job_id, 0.0, "running", None);

    std::thread::spawn(move || {
        let progress_app = app.clone();
        let result = run_guarded(&plan, |p| {
            compress::run(&ffmpeg, &input, p, compress::Format::Mp4, |percent| {
                set_compress_state(job_id, percent, "running", None);
                emit(&progress_app, job_id, percent, "running", None);
            })
        });
        // آخر مسار للملف (يُحدّث إن صار mp4) — البطاقة تفتح الملف الحقّيق
        let mut final_path = path.clone();
        match result {
            Ok(outcome) => {
                // بلا توفير حقيقي (ومصدر mp4): لا استبدال ولا تغيير للحجم — "skipped"
                let state = if outcome.replaced() { "done" } else { "skipped" };
                set_compress_state(job_id, 100.0, state, Some(outcome.saved()));
                if outcome.replaced() {
                    // المسار الجديد (mp4) يُسجّل في الطابور والسجل معاً، وإلّا
                    // بقيت الواجهة تشير إلى الويبم المحذوف (شكوى المالك 2026-11-07)
                    let p = outcome.path.to_string_lossy().to_string();
                    crate::commands::queue::set_job_path(job_id, p.clone(), Some(outcome.after));
                    let _ = crate::core::history::relink(
                        &crate::commands::history::history_path(),
                        job_id,
                        &p,
                    );
                    final_path = p;
                }
                emit(&app, job_id, 100.0, state, Some(outcome.saved()));
            }
            Err(message) => {
                set_compress_state(job_id, 0.0, "failed", None);
                let _ = app.emit(
                    "download://compress",
                    json!({
                        "job_id": job_id,
                        "percent": 0.0,
                        "state": "failed",
                        "saved": null,
                        "message": message,
                    }),
                );
            }
        }
        crate::commands::queue::emit_changed(&app);
        // الملف جاهز الآن (مضغوطاً أو بنسخته الأصلية) ⇒ بطاقة الاكتمال هنا
        done_notif(&app, &final_path, notif);
    });
}

fn emit(app: &tauri::AppHandle, job_id: u64, percent: f64, state: &str, saved: Option<u64>) {
    let _ = app.emit(
        "download://compress",
        json!({
            "job_id": job_id,
            "percent": percent,
            "state": state,
            "saved": saved,
            "message": null,
        }),
    );
}
