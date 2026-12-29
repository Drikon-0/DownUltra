//! تنزيل مع تقدّم (المرحلة 3) ودعم تعدد العمليات (المرحلة 4): بناء الوسائط،
//! تفسير سطور `--newline`، وإدارة عمليات yt-dlp الجارية بمفتاح `job_id`.
//! ⚠️ نقي من tauri: التقدّم يخرج عبر callbacks يادئية تُستدعيها طبقة الأوامر.

use serde::Serialize;
use std::collections::HashMap;
use std::io::BufReader;
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::sync::{LazyLock, Mutex};

// مفسّرات السطور انتقلت إلى core::lines (تفكيك §9) — إعادة تصدير ليبقى
// المسار العام `core::download::DlProgress` كما كان.
pub use crate::core::lines::{drain, fmt_timestamp, DlProgress, FINAL_PREFIX};

/// مقطع قصّ مطلوب: البداية والنهاية بالثواني (النهاية أكبر من البداية).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Section {
    pub start: f64,
    pub end: f64,
}

impl Section {
    /// يقبل النطاق الصالح فقط: بداية سالبة أو نهاية قبل/عند البداية → None (لا قصّ).
    pub fn new(start: f64, end: f64) -> Option<Self> {
        if start.is_finite() && end.is_finite() && start >= 0.0 && end > start {
            Some(Self { start, end })
        } else {
            None
        }
    }

    /// قيمة `--download-sections`: `*HH:MM:SS-HH:MM:SS` (النجمة = من ملف واحد).
    pub fn arg(&self) -> String {
        format!(
            "*{}-{}",
            fmt_timestamp(self.start),
            fmt_timestamp(self.end)
        )
    }
}

/// إعداد جولة تنزيل واحدة.
#[derive(Debug, Clone)]
pub struct DlSpec {
    pub url: String,
    /// اختيار yt-dlp من `core::analyze::Choice.selector`.
    pub selector: String,
    /// صوت فقط (تحويل MP3 عند توفّر ffmpeg، وإلا أفضل صوت خام كما هو).
    pub audio_only: bool,
    /// هل يملك التطبيق ffmpeg؟ (منطق التحويل يقرؤه من هنا — تُحقن من طبقة الأوامر)
    pub ffmpeg_available: bool,
    /// مسار ffmpeg عند توفّره — به يعمل مسار القصّ السريع (HLS + ffmpeg).
    pub ffmpeg: Option<PathBuf>,
    pub output_dir: PathBuf,
    /// اسم قالب الملف كما يفهمه yt-dlp.
    pub out_template: String,
    /// الاسم الذي كتبه المستخدم (None = يُشتق من عنوان الفيديو). يقرؤه مسار
    /// القصّ السريع أيضاً، وإلا بقي الملف بعنوانه الأصلي (طلب المالك 2026-11-04).
    pub name: Option<String>,
    /// لغة ترجمة تُطلب مع التحميل (None = بلا ترجمة — خيار المستخدم في نافذة الاختيار).
    pub subs: Option<String>,
    /// قصّ مقطع محدّد (Some = استعمال --download-sections).
    pub section: Option<Section>,
    /// تقطيعات متوازية (-N) من الإعدادات؛ مع القصّ يُجبرها build_args على 1.
    pub concurrent: u32,
    /// حدّ سرعة `--limit-rate` (‎64K‎ … ‎25M‎) أو بلا حدّ.
    pub limit_rate: Option<String>,
}

/// إعدادات جولة تنزيل واحدة.

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct DlDone {
    pub ok: bool,
    pub path: Option<String>,
    /// حجم الملف النهائي بالبايت عند النجاح (تفاصيل حوار الاكتمال — نمط IDM).
    pub size: Option<u64>,
    pub message: String,
}

/// تقطيعات متوازية عند التحميل الكامل (بديل ما يفعله IDM بتعدد الاتصالات) —
/// أثرها على التدفّقات المجزّأة HLS/DASH فقط؛ مع القصّ يُفرض 1 (بحثنا ووثّقنا في PLAN §9).
pub const CONCURRENT_FRAGMENTS: u32 = 5;

/// وسائط آمنة: قالب اسم يمنع المسارات الخارجية (لا شرطات مسار في القالب).
pub fn build_args(spec: &DlSpec) -> Vec<String> {
    let mut args = vec![
        // إجبار UTF-8: بلا ذلك يكتب yt-dlp العنوان بترميز ويندوز القديم (cp1256)،
        // فتبلغ بايتات غير صالحة قارئنا — راجع core::lines::drain (خطأ Errno 22).
        "--encoding".into(),
        "utf-8".into(),
        "--newline".into(),
        "--no-playlist".into(),
        "--no-warnings".into(),
        "--progress".into(),
        // يُعيد سطور [youtube]/[info] التي يكتمها --print (بها تظهر المراحل)
        "--no-quiet".into(),
        "-f".into(),
        spec.selector.clone(),
    ];
    if spec.audio_only && spec.ffmpeg_available {
        // صوت → MP3 بجودة 0 (يحتاج ffmpeg؛ غيابه يعني أفضل صوت خام بلا تحويل)
        args.push("--extract-audio".into());
        args.push("--audio-format".into());
        args.push("mp3".into());
        args.push("--audio-quality".into());
        args.push("0".into());
    }
    if let Some(sec) = spec.section {
        // قصّ مقطع: عزل الجزء المطلوب بعميل مجرَّب — روابط `android_vr` تُرفض من
        // ffmpeg بـ‎403 Forbidden‎ (قياس عملي 2026-10-30: ‎ffmpeg exited with code…‎)،
        // و`tv_embedded` ينجح ويعطي الجودة الكاملة، مع محاولات لا نهائية للقطع
        // وتتابع واحد (ffmpeg يقسم تدفّق DASH داخلياً فلا يُسرّع).
        args.push("--download-sections".into());
        args.push(sec.arg());
        args.extend(crate::core::ytclient::client_args(
            crate::core::ytclient::SECTION_CLIENT,
        ));
        args.push("--fragment-retries".into());
        args.push("infinite".into());
        args.push("--concurrent-fragments".into());
        args.push("1".into());
        // حاوية mp4 إلزامية للقصّ (قياس 2026-10-31): webm (‎VP9+Opus‎) يبقى بتوقيتات
        // المصدر بعد القطع — ملفه أعلن ‎25.0‎ث لقطع ‎10→25‎ بينما المحتوى ‎15.0‎ث و‎pts‎
        // يبدأ ‎9.78‎ (شريط تقدّم خاطئ وفراغ أول الملف)، وmp4 يعيد ضبطها فوراً
        // (‎15.014‎ث، ‎pts‎ ‎0→14.96‎) بلا إعادة ترميز: ‎VP9/Opus‎ يبقيان كما هما.
        if !spec.audio_only {
            args.push("--merge-output-format".into());
            args.push("mp4".into());
        } else {
            // صوت فقط: قطع الصوت بلا إعادة ضبط يخرج بطول النهاية من الصفر
            // (قياس 2026-10-31: قطع ‎5→20‎ أعطى ملفاً ‎20.0‎ث، ومعه ‎15.000‎ث بدقة).
            // تكلفته معدومة هنا لأن تحويل MP3 يعيد الترميز أصلاً.
            args.push("--force-keyframes-at-cuts".into());
        }
    } else {
        // بلا قصّ: تقطيعات متوازية (yt-dlp -N) — بديل التعدد في IDM (من الإعدادات)
        args.push("--concurrent-fragments".into());
        args.push(spec.concurrent.max(1).to_string());
    }
    if let Some(rate) = spec.limit_rate.as_deref().map(str::trim).filter(|r| !r.is_empty()) {
        args.push("--limit-rate".into());
        args.push(rate.to_string());
    }
    // ترجمة عند اختيار المستخدم فقط: لغة معلَّمة نقيّة (منع حقن أعلام) بلا auto-subs
    if let Some(lang) = spec.subs.as_deref().map(str::trim).filter(|l| !l.is_empty()) {
        if !lang.chars().any(|c| c.is_control() || c.is_whitespace()) {
            args.push("--write-subs".into());
            args.push("--sub-langs".into());
            args.push(lang.to_string());
        }
    }
    args.push("-P".into());
    args.push(spec.output_dir.display().to_string());
    args.push("-o".into());
    args.push(spec.out_template.clone());
    // المسار النهائي الحقيقي بعد كل معالجات — يُفضَّل على Destination المؤقت
    // (‎.f137.mp4‎ المُدمَج يُحذف بعد الدمج فلا يصلح لزر «فتح المجلد»)
    args.push("--no-simulate".into());
    args.push("--print".into());
    args.push(format!("after_move:{FINAL_PREFIX}%(filepath)s"));
    // حلاّ تحديات JS (نظام EJS) — يسبقّ فاصل الرابط كي لا يُقرأ كعنوان
    args.extend(crate::core::jsrt::current_args());
    args.push("--".into());
    args.push(spec.url.clone());
    args
}

/// قالب اسم الملف: عنوان مُنقّى حرفياً + ` [id]` لضمان التفرّد — إصلاح تصادم
/// `.part-FragN` حين يعمل تقطيعان متزامنان في مجلد واحد: لكل مقطع عنوانه
/// في القالب فلا يتشاركان المسار المؤقت (شكوى المالك: ‎part-Frag11‎).
pub fn out_template_for(title: Option<&str>) -> String {
    match title.map(sanitize_title).filter(|t| !t.is_empty()) {
        Some(base) => format!("{base} [%(id)s].%(ext)s"),
        None => "%(title)s [%(id)s].%(ext)s".to_string(),
    }
}

/// قالب الاسم الصريح الذي كتبه المستخدم في حقل المسار قبل التحميل:
/// `{name}.%(ext)s` — الامتداد الحقيقي من yt-dlp، ولا لاحقة ` [id]` لأن الاسم
/// الذي يراه في الحقل هو ما يجب أن يُحفظ (طلب المالك 2026-11-04).
pub fn out_template_for_name(name: Option<&str>) -> Option<String> {
    explicit_name(name).map(|base| format!("{base}.%(ext)s"))
}

/// اسم ملف الجزء: «اسم part N» — يضمن تفرّد أسماء الأجزاء حين تُقطَّع عدّة
/// مقاطع من فيديو واحد (طلب المالك 2026-11-04: كانت كلها باسم واحد فيبقى
/// آخرها فقط). بلا اسم مكتوب يُستعمل عنوان الفيديو.
pub fn part_base(name: Option<&str>, title: Option<&str>, part: Option<u32>) -> Option<String> {
    let n = part?;
    let base = explicit_name(name).or_else(|| explicit_name(title))?;
    Some(format!("{base} part {n}"))
}

/// الاسم الصريح مُنقّى (None = لا اسم — يبقى العنوان هو المصدر).
pub fn explicit_name(name: Option<&str>) -> Option<String> {
    let base = sanitize_title(name?);
    (!base.is_empty()).then_some(base)
}

/// تنقية عنوان لاسم ملف: محظورات ويندوز/تحكّم → `_`، وقصّ الحواف والطول 90.
pub(crate) fn sanitize_title(raw: &str) -> String {
    let mapped: String = raw
        .chars()
        .map(|c| if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || c.is_control() { '_' } else { c })
        .collect();
    let trimmed = mapped.trim().trim_matches(|c: char| c == '.' || c == ' ');
    trimmed.chars().take(90).collect()
}

/// العمليات الجارية: كل واحدة بمفتاح وظيفة (`job_id`؛ الفردية تستعمل 0).
static RUNNING: LazyLock<Mutex<HashMap<u64, Child>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

/// هل توجد جولة تنزيل جارية الآن (أي مفتاح)؟ — تُستخدم في الاختبارات وحدها.
#[cfg(test)]
pub fn is_running() -> bool {
    RUNNING.lock().map(|g| !g.is_empty()).unwrap_or(false)
}

/// تنزيل فردي (مفتاح 0) — توافق مع المرحلة 3.
pub fn start(
    ytdlp: &Path,
    spec: DlSpec,
    on_progress: impl FnMut(DlProgress) + Send + 'static,
    on_destination: impl FnMut(String) + Send + 'static,
    on_done: impl FnOnce(DlDone) + Send + 'static,
) -> Result<(), String> {
    start_job(0, ytdlp, spec, on_progress, on_destination, on_done)
}

/// بدء تنزيل بوظيفة محددة — يرفض تكرار المفتاح (جولة لم تنتهِ بعد).
pub fn start_job(
    job_id: u64,
    ytdlp: &Path,
    spec: DlSpec,
    mut on_progress: impl FnMut(DlProgress) + Send + 'static,
    mut on_destination: impl FnMut(String) + Send + 'static,
    on_done: impl FnOnce(DlDone) + Send + 'static,
) -> Result<(), String> {
    // قصّ مقطع: المسار السريع (مانيفست HLS + ffmpeg) — قياس 2026-11-03:
    // 30 ثانية من فيديو 27 دقيقة في ثوانٍ معدودة مقابل تعليق --download-sections.
    if let (Some(_), Some(ffmpeg)) = (spec.section, spec.ffmpeg.clone()) {
        return crate::core::clip::start_job(
            job_id,
            ytdlp,
            &ffmpeg,
            spec,
            on_progress,
            on_destination,
            on_done,
        );
    }
    {
        let guard = RUNNING.lock().map_err(|_| "progress state poisoned".to_string())?;
        if guard.contains_key(&job_id) {
            return Err("a download is already running".into());
        }
    }

    let mut child = {
        // مجلد الإخراج قد لا وجود له بعد (أول تحميل) — إنشاؤه هنا مسؤولية النواة
        std::fs::create_dir_all(&spec.output_dir)
            .map_err(|e| format!("cannot create output dir: {e}"))?;
        crate::core::proc::hidden(ytdlp)
            .args(build_args(&spec))
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .current_dir(&spec.output_dir)
            .spawn()
            .map_err(|e| format!("failed to spawn yt-dlp: {e}"))?
    };

    let stdout = child.stdout.take().ok_or("yt-dlp stdout unavailable")?;
    let stderr = child.stderr.take();
    {
        let mut guard = RUNNING.lock().map_err(|_| "progress state poisoned".to_string())?;
        guard.insert(job_id, child);
    }

    std::thread::spawn(move || {
        // كل تفسير السطور في core::lines::drain (يدخل هنا بثّ المراحل مع النسب)
        let (final_path, last_dest) =
            drain(BufReader::new(stdout), &mut on_progress, &mut on_destination);
        // ابتلاع آخر خطأ لعرض رسالة صادقة عند الفشل
        let err_tail = stderr
            .and_then(|s| {
                let mut buf = String::new();
                use std::io::Read;
                let _ = s.take(4096).read_to_string(&mut buf);
                Some(buf)
            })
            .map(|buf| {
                buf.lines()
                    .rev()
                    .find(|l| !l.trim().is_empty())
                    .unwrap_or("")
                    .to_string()
            })
            .unwrap_or_default();

        // إنهاء: إزالة العملية من الحالة (إن بقيت) ثم انتظارها
        let status = {
            let removed = RUNNING
                .lock()
                .ok()
                .and_then(|mut g| g.remove(&job_id));
            match removed {
                Some(mut c) => c.wait().map(|s| s.success()).unwrap_or(false),
                // أُزيلت مسبقاً (إلغاء/إيقاف من طبقة الأوامر)
                None => false,
            }
        };
        // المسار النهائي الفعلي يفضَّل على Destination (وحجمه عند النجاح فقط)
        let path = final_path.or(last_dest);
        let size = if status {
            path.as_deref().and_then(|p| std::fs::metadata(p).ok()).map(|m| m.len())
        } else {
            None
        };
        on_done(if status {
            DlDone {
                ok: true,
                path,
                size,
                message: "completed".into(),
            }
        } else {
            DlDone {
                ok: false,
                path,
                size: None,
                message: if err_tail.is_empty() {
                    "download failed".into()
                } else {
                    err_tail
                },
            }
        });
    });
    Ok(())
}

/// إلغاء جولة بمفتاحها (قتْل العملية؛ تُقرأ النتيجة كفشل عبر الخيط).
pub fn cancel_job(job_id: u64) -> bool {
    let clipped = crate::core::clip::cancel_job(job_id);
    let downloading = RUNNING
        .lock()
        .ok()
        .and_then(|mut g| g.remove(&job_id))
        .map(|mut c| c.kill().is_ok())
        .unwrap_or(false);
    clipped || downloading
}

/// إلغاء الجولة الفردية الجارية إن وُجدت (مفتاح 0).
pub fn cancel() -> bool {
    cancel_job(0)
}

#[cfg(test)]
#[path = "download_tests.rs"]
mod tests;
