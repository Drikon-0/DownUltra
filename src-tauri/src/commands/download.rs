//! أوامر نطاق `download_*` — تحليل الرابط والتحميل الفردي (المرحلة 3).
//! ⚠️ ترجمة رقيقة: كل المنطق في core::analyze و core::download؛ هنا ربط
//! مسار yt-dlp المُحلّ + مجلد الإخراج + بثّ الأحداث فقط.

use crate::commands::engine::tool_binary;
use crate::commands::settings::settings_path;
use crate::core::download::{
    self, explicit_name, out_template_for, out_template_for_name, part_base, DlSpec, Section,
};
use crate::core::engine::Target;
use crate::core::settings::Settings;
use serde_json::{json, Value};
use std::path::PathBuf;
use tauri::{Emitter, Manager};

/// yt-dlp المُحلّ (يدوي→تلقائي→PATH) أو رسالة صريحة للمستخدم.
pub(crate) fn ytdlp_or_err() -> Result<PathBuf, String> {
    tool_binary(Target::YtDlp)
        .ok_or_else(|| "yt-dlp is not installed — install it in Settings".to_string())
}

/// مجلد الإخراج: الإعدادات ← مجلد التنزيلات ← المنزل ← المؤقت.
pub(crate) fn output_dir(s: &Settings) -> PathBuf {
    s.output_dir
        .as_ref()
        .map(PathBuf::from)
        .filter(|p| !p.as_os_str().is_empty())
        .or_else(dirs::download_dir)
        .or_else(dirs::home_dir)
        .unwrap_or_else(std::env::temp_dir)
}

/// بناء مواصفة الجولة (رديف صافٍ قابل للاختبار): القالب من عنوان الوظيفة
/// (تفرّد مسارات التقطيعات المتوازية) والتعدد/الحدّ من الإعدادات.
pub(crate) fn make_spec(
    url: String,
    selector: String,
    audio_only: bool,
    section: Option<(f64, f64)>,
    title: Option<&str>,
    name: Option<&str>,
    part: Option<u32>,
    subs: Option<&str>,
    s: &Settings,
    ffmpeg: Option<PathBuf>,
) -> DlSpec {
    // «اسم part N» يغلب الاسم المفرد حين تكون هناك عدّة أجزاء من الفيديو نفسه.
    let base = part_base(name, title, part).or_else(|| explicit_name(name));
    DlSpec {
        url,
        selector,
        audio_only,
        ffmpeg_available: ffmpeg.is_some(),
        ffmpeg,
        output_dir: output_dir(s),
        out_template: base
            .as_deref()
            .and_then(|b| out_template_for_name(Some(b)))
            .unwrap_or_else(|| out_template_for(title)),
        name: base,
        subs: subs.map(str::to_string),
        // نطاق معكوس/فاسد يُسقط القصّ (تحميل كامل أفضل من فشل غامض)
        section: section.and_then(|(start, end)| Section::new(start, end)),
        concurrent: s.concurrent_fragments,
        limit_rate: s.limit_rate.clone(),
    }
}

/// تحليل الرابط: `yt-dlp -J` في خيط منفصل (لا يمنع الخيط غير المحجوب).
#[tauri::command]
pub async fn download_analyze(url: String) -> Result<Value, String> {
    // لصق جديد = سياق جديد: كاش إطارات الشريط يُمسح كاملاً (طلب المالك 2026-11-02)
    // حتى لا تظهر إطارات فيديو سابق في نافذة لصق آخر.
    let _ = std::fs::remove_dir_all(crate::commands::settings::cache_dir("thumbs"));
    let ytdlp = ytdlp_or_err()?;
    let mut meta = tauri::async_runtime::spawn_blocking(move || {
        crate::core::analyze::run(&ytdlp, &url)
    })
    .await
    .map_err(|e| format!("analyze task failed: {e}"))??;
    // المصغّر يُحضر كـ data-URL عبر النواة — WebView2 يمنع نطاقات التتبّع
    crate::core::analyze::inline_thumbnail(&mut meta).await;
    serde_json::to_value(&meta).map_err(|e| e.to_string())
}

/// صفحة إضافية من قائمة/قناة (زرّ «التالي» في نافذة الاختيار): yt-dlp على شريحة
/// `start..=end` وحدها، فتُضاف العناصر إلى المحمّل بلا تكرار ولا إعادة تحميل.
#[tauri::command]
pub async fn download_page(url: String, start: u64, end: u64) -> Result<Value, String> {
    let ytdlp = ytdlp_or_err()?;
    let meta = tauri::async_runtime::spawn_blocking(move || {
        crate::core::analyze::run_range(&ytdlp, &url, start, end)
    })
    .await
    .map_err(|e| format!("page task failed: {e}"))??;
    serde_json::to_value(&meta).map_err(|e| e.to_string())
}

/// بدء تحميل فردي: يبثّ `download://progress|destination|done` أثناء العمل.
#[tauri::command]
pub async fn download_start(
    app: tauri::AppHandle,
    url: String,
    selector: String,
    audio_only: bool,
) -> Result<(), String> {
    let ytdlp = ytdlp_or_err()?;
    let s = Settings::load(&settings_path()).unwrap_or_default();
    let spec = make_spec(
        url,
        selector,
        audio_only,
        None,
        None,
        None,
        None,
        None,
        &s,
        tool_binary(Target::Ffmpeg),
    );

    let progress_app = app.clone();
    let dest_app = app.clone();
    download::start(
        &ytdlp,
        spec,
        move |p| {
            let _ = progress_app.emit("download://progress", p);
        },
        move |path| {
            let _ = dest_app.emit("download://destination", json!({ "path": path }));
        },
        move |done| {
            let _ = app.emit("download://done", done);
        },
    )
}

/// إلغاء التحميل الجاري (عندلا شيء = false).
#[tauri::command]
pub fn download_cancel() -> bool {
    download::cancel()
}

// ── النوافذ المنبثقة المنعزلة لكل تحميل (نمط IDM) ─────────────────────

/// مسمّي نافذة وظيفة: `dl-{id}` — كل تحميل نافذته المستقلة.
pub(crate) fn job_window_label(id: u64) -> String {
    format!("dl-{id}")
}

/// خلفية ثيم النافذة المنبثقة — نفس ‎#09090b‎ في tauri.conf.json (لا نافذة بيضاء).
pub(crate) fn theme_background() -> tauri::utils::config::Color {
    tauri::utils::config::Color(9, 9, 11, 255)
}

/// نوافذ تقدّم مفتوحة الآن (`dl-*`).
/// ⚠️ كل نافذة = عملية WebView2 مستقلة (WebView2 يعطي كل عنصر عرض عملية
/// رندر خاصة به)، فعددها هو عدد عمليات `msedgewebview2.exe` الظاهرة في مدير
/// المهام (شكوى المالك 2026-11-28: «العديد من صفحات WebView»).
pub(crate) fn open_job_windows(app: &tauri::AppHandle) -> usize {
    app.webview_windows()
        .keys()
        .filter(|label| label.starts_with("dl-"))
        .count()
}

/// نافذة تقدّم تلقائية **واحدة فقط**: الطابور الذي يبدأ عدّة تحميلات معاً كان
/// يفتح نافذة لكل واحد (دوماً فوق كل النوافذ) فتمتلئ الشاشة ومدير المهام
/// بعمليات WebView2. النافذة الأولى تظهر تلقائياً، وأي نافذة أخرى تُفتح
/// بالطلب الصريح من لوح الطابور أو من قائمة السشبة (`open_job_window`).
pub(crate) fn open_job_window_auto(app: &tauri::AppHandle, id: u64) {
    if app.get_webview_window(&job_window_label(id)).is_some() {
        return;
    }
    if open_job_windows(app) > 0 {
        return;
    }
    open_job_window(app, id);
}

/// فتح نافذة التقدّم الخاصة بالوظيفة — الفشل لا يُفشل الجدولة أبداً.
/// الكشف يتم في الواجهة عبر مسمّي النافذة (لا رابط توجيه).
/// ⚠️ البناء في خيط منفصل: ‎WebviewWindowBuilder‎ يتعطّل داخل الأوامر المتزامنة
/// على Windows (قضية WebView2 المعروفة) فتظهر نافذة بيضاء لا تُحمَّل أبداً.
pub(crate) fn open_job_window(app: &tauri::AppHandle, id: u64) {
    let label = job_window_label(id);
    // موجودة (ربما خلف الرئيسية أو مخفية): تُبرز بدل تجاهل النقرة
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
        return;
    }
    let handle = app.clone();
    std::thread::spawn(move || {
        let built = tauri::WebviewWindowBuilder::new(
            &handle,
            &label,
            tauri::WebviewUrl::App("/".into()),
        )
        .title("DownUltra")
        .inner_size(480.0, 300.0)
        // مقاس ثابت: أقلّ عرض يُظهر كل عناصر الرأس (شارات + نشاط) بلا قصّ
        .min_inner_size(480.0, 200.0)
        // بلا إطار نظام: الشريط العلوي المخصّص في الواجهة فيه السحب والتصغير/التكبير/الغلق
        .decorations(false)
        .resizable(true)
        .always_on_top(true)
        .center()
        .additional_browser_args(crate::webview::BROWSER_ARGS)
        .background_color(theme_background())
        .build();
        match built {
            // الإظهار والتركيز داخل الخيط: نافذة تُبنى في الخلفية قد تبقى خلف
            // الرئيسية فلا يراها المالك فيظن أنّ زر «النافذة» لم يعمل (بلاغ 2026-11-10)
            Ok(w) => {
                let _ = w.show();
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
            // بناء فاشل: إن سبقنا خيط آخر بالمسمّى ذاته نُبرز الموجود
            Err(e) => match handle.get_webview_window(&label) {
                Some(w) => {
                    let _ = w.show();
                    let _ = w.unminimize();
                    let _ = w.set_focus();
                }
                None => eprintln!("[downultra] job window {label} failed: {e}"),
            },
        }
    });
}

pub(crate) fn close_job_window(app: &tauri::AppHandle, id: u64) {
    if let Some(w) = app.get_webview_window(&job_window_label(id)) {
        let _ = w.close();
    }
}

/// فتح/إغلاق نافذة وظيفة يدوياً من الواجهة (زر «النافذة» في لوح الطابور).
#[tauri::command]
pub fn download_window(app: tauri::AppHandle, id: u64, open: bool) -> bool {
    if open {
        open_job_window(&app, id);
        // النافذة تُبنى في خيط مستقل (WebView2 يتعطّل داخل الأمر المتزامن على
        // Windows) فلا وجود لها في هذه اللحظة — الفحص الفوري كان يُرجع false
        // دائماً فيبدو الزر معطّلاً. الطلب قُبل ⇒ true، والواجهة لا تنتظر.
        true
    } else {
        close_job_window(&app, id);
        true
    }
}

/// فتح مجلد الملف وإبرازه — زر «فتح المجلد» في نافذة الاكتمال (نمط IDM).
/// يستخدم API الصحيح ‎SHOpenFolderAndSelectItems‎ عبر tauri-plugin-opener:
/// أمر ‎explorer /select‎ لا يُبرز الملف مع مسافات الأسماء (شكوى المالك المتكرّرة).
#[tauri::command]
pub fn download_reveal(path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    // مسار موجود → إبرازه نفسه؛ مفقود (حُذف/فشل) → المجلد الأب إن وُجد
    let target = if p.exists() {
        p
    } else if let Some(dir) = p.parent().filter(|d| d.exists()) {
        dir.to_path_buf()
    } else {
        return Err(format!("path not found: {path}"));
    };
    tauri_plugin_opener::reveal_item_in_dir(target).map_err(|e| e.to_string())
}

// نافذة الاختيار صارت في `commands::pickerwin` (حدّ الأسطر) — المسار هنا يبقى
// كما يستدعيه نطاق `extension_*` عبر الجسر.
pub(crate) use super::pickerwin::deliver_pick;

/// جودات **مقطع واحد** الحقيقية (طلب المالك 2026-11-01): قائمة التشغيل تُحلَّل
/// مسطّحة بلا صيغ، فكانت تعرض السلّم كاملاً ثم ينزل `bestvideo[height<=H]`
/// بأقرب جودة فعلية (1080p) فيبدو الاختيار كذباً. `-J --no-playlist` على
/// المقطع نفسه يرجع الصيغ الحقيقية، والواجهة تعرضها وحدها.
#[tauri::command]
pub async fn download_clip_choices(url: String) -> Result<Value, String> {
    let ytdlp = ytdlp_or_err()?;
    let meta = tauri::async_runtime::spawn_blocking(move || {
        crate::core::analyze::run_single(&ytdlp, &url)
    })
    .await
    .map_err(|e| format!("clip choices task failed: {e}"))??;
    serde_json::to_value(&meta.choices).map_err(|e| e.to_string())
}

/// رابط المعاينة الحية: `yt-dlp -g` في خيط منفصل — زوج (فيديو + صوت) حين
/// ينفصلان (DASH). `height` سقف جودة **العرض** وحده (لا التحميل) فيُقلّل الصيغ
/// ويُحلّ أسرع، و`merged` يطلب ملفاً واحداً فيه الصوت (نافذة الاختيار) فلا
/// يمكن أن يخرج الاستعراض صامتاً ويستهلك مسار شبكة واحداً.
#[tauri::command]
pub async fn download_preview(
    url: String,
    height: Option<u32>,
    merged: Option<bool>,
) -> Result<crate::core::preview::PreviewUrls, String> {
    let ytdlp = ytdlp_or_err()?;
    let merged = merged.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        crate::core::preview::run(&ytdlp, &url, height, merged)
    })
    .await
    .map_err(|e| format!("preview task failed: {e}"))?
}

/// المسار الفعلي للحفظ الآن (الإعدادات ← مجلد التنزيلات ← المنزل) —
/// سطر «حفظ في» أعلى نافذة الاختيار (نمط IDM: يُقرأ ويُغيَّر قبل التحميل).
#[tauri::command]
pub fn download_output_dir() -> String {
    let s = Settings::load(&settings_path()).unwrap_or_default();
    output_dir(&s).display().to_string()
}

/// مصغّرات شريط القصّ من الرابط المباشر (‎14‎ إطاراً ‎~160px‎) — نمط مشغّل الفيديو.
/// ffmpeg مطلوب هنا حتماً (يُفحص في المكان): الإطارات data-URL جاهزة للـ DOM.
#[tauri::command]
pub async fn download_thumbs(
    url: String,
    duration: f64,
    from: Option<f64>,
    to: Option<f64>,
) -> Result<Value, String> {
    // زوم الشريط يمرّر نطاقاً: ‎from/to‎ داخل المدة. غيابهما = الشريط كامل.
    let (f, e) = crate::core::thumbs::clamp_range(
        from.unwrap_or(0.0),
        to.unwrap_or(duration),
        duration,
    );
    let full = duration > 0.0 && f <= 0.001 && e >= duration - 0.05;
    // الكاش أولاً وقبل كل شيء: مقطع سبق عرضه يُخدم بلا أي أداة خارجية إطلاقاً
    // (ولا يشترط أن يكون ffmpeg مُثبَّتاً الآن).
    let cache = crate::commands::settings::cache_dir("thumbs");
    if full {
        if let Some(frames) = crate::core::thumbs::cached(&url, duration, &cache) {
            return serde_json::to_value(frames).map_err(|e| e.to_string());
        }
    }
    let ffmpeg = tool_binary(Target::Ffmpeg)
        .ok_or_else(|| "ffmpeg is not installed — install it in Settings".to_string())?;
    let ytdlp = ytdlp_or_err()?;
    let frames = tauri::async_runtime::spawn_blocking(move || {
        // رابط تقدّمي قابل للبحث (بلا كوكيز): روابط DASH المجزّأة تعلّق عند ‎-ss‎
        // فتبقى الشريط فارغاً إلى الأبد (قياس 2026-10-30 ‎~0.6‎ ث للطريق الصحيح).
        // فشل جلب الرابط = الرجوع للمُمرَّر (مواقع لا تخضع لأعلام العميل).
        let source = url.clone();
        let target = crate::core::ytclient::seekable_url(&ytdlp, &url).unwrap_or(url);
        if full {
            crate::core::thumbs::run_and_store(&ffmpeg, &source, &target, duration, &cache)
        } else {
            crate::core::thumbs::strip_range(&ffmpeg, &target, f, e)
        }
    })
    .await
    .map_err(|e| format!("thumbs task failed: {e}"))??;
    serde_json::to_value(frames).map_err(|e| e.to_string())
}

/// مصغّر قائمة التشغيل إلى data-URL عند الطلب فقط (طلب المالك 2026-10-30:
/// صورة مصغّرة لكل مقطع في الشريط الجانبي). WebView2 يمنع نطاقات التتبّع
/// (i.ytimg.com) فتصل الصورة من Rust ولا يطلبه المتصفح إطلاقاً — تُطلب للعناصر
/// المرئية وحدها عبر IntersectionObserver فلا شيء يُحمَّل مسبقاً.
#[tauri::command]
pub async fn download_thumb(url: String) -> Result<String, String> {
    crate::core::analyze::validate_url(&url)?;
    crate::core::analyze::fetch_image_data_url(url.trim()).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn make_spec_pins_safe_template_and_ffmpeg_flag() {
        let s = Settings::default();
        let spec = make_spec(
            "https://youtu.be/x".into(),
            "bv*+ba/b".into(),
            true,
            None,
            None,
            None,
            None,
            None,
            &s,
            None,
        );
        assert_eq!(spec.out_template, "%(title)s [%(id)s].%(ext)s");
        assert!(!spec.out_template.contains('/'), "القالب بلا مسارات");
        assert!(!spec.ffmpeg_available, "تُمرَّر أعلام ffmpeg كما هي");
        assert!(spec.output_dir.is_absolute() || spec.output_dir.exists());
    }

    #[test]
    fn output_dir_prefers_settings_then_system() {
        let mut s = Settings::default();
        s.output_dir = Some("D:/CustomOut".into());
        assert_eq!(output_dir(&s), PathBuf::from("D:/CustomOut"));

        let plain = Settings::default();
        let fallback = output_dir(&plain);
        assert!(!fallback.as_os_str().is_empty(), "لا يعود بمسار فارغ");
    }

    #[test]
    fn make_spec_maps_section_range_and_drops_inverted_one() {
        let s = Settings::default();
        let ok = make_spec("https://youtu.be/x".into(), "bv".into(), false, Some((5.0, 15.0)), None, None, None, None, &s, None);
        assert_eq!(ok.section, Section::new(5.0, 15.0));
        let bad = make_spec("https://youtu.be/x".into(), "bv".into(), false, Some((15.0, 5.0)), None, None, None, None, &s, None);
        assert!(bad.section.is_none(), "النطاق المعكوس يُسقط القصّ");
    }

    #[test]
    fn make_spec_user_name_beats_the_title_both_ways() {
        let s = Settings::default();
        let spec = make_spec(
            "https://youtu.be/x".into(),
            "b".into(),
            false,
            Some((5.0, 15.0)),
            Some("العنوان الأصلي"),
            Some("اسمي (2)"),
            None,
            None,
            &s,
            None,
        );
        assert_eq!(spec.out_template, "اسمي (2).%(ext)s", "قالب yt-dlp");
        assert_eq!(
            spec.name.as_deref(),
            Some("اسمي (2)"),
            "مسار القصّ السريع يقرأ الاسم نفسه"
        );
    }

    #[test]
    fn make_spec_part_number_keeps_multi_clips_apart() {
        let s = Settings::default();
        let spec = make_spec(
            "https://youtu.be/x".into(),
            "b".into(),
            false,
            Some((5.0, 15.0)),
            Some("العنوان"),
            Some("اسمي"),
            Some(2),
            None,
            &s,
            None,
        );
        assert_eq!(spec.out_template, "اسمي part 2.%(ext)s");
        assert_eq!(spec.name.as_deref(), Some("اسمي part 2"), "مسار القصّ");
        // بلا اسم مكتوب: العنوان + رقم الجزء (لا تبقى الأجزاء باسم واحد)
        let bare = make_spec(
            "https://youtu.be/x".into(),
            "b".into(),
            false,
            Some((5.0, 15.0)),
            Some("العنوان"),
            None,
            Some(3),
            None,
            &s,
            None,
        );
        assert_eq!(bare.name.as_deref(), Some("العنوان part 3"));
    }

    #[test]
    fn make_spec_title_drives_unique_out_template_and_settings_drive_tuning() {
        let s = Settings::default();
        let spec = make_spec(
            "https://youtu.be/x".into(),
            "b".into(),
            false,
            None,
            Some("War | Trailer"),
            None,
            None,
            None,
            &s,
            None,
        );
        assert!(spec.out_template.starts_with("War _ Trailer [%(id)s]"), "{}", spec.out_template);
        assert_eq!(spec.concurrent, 5, "التقطيعات من الإعدادات");
        assert_eq!(spec.limit_rate, None, "بلا حدّ افتراضياً");
    }
    #[tokio::test]
    async fn analyze_rejects_bad_url_even_before_network() {
        // إما أن yt-dlp غائب (خطأ صريح) أو الرابط مرفوض بالتحقق — الاثنان Err
        assert!(download_analyze("not a url".into()).await.is_err());
    }
}
