//! معاينة حية (المرحلة 4 — طلب المالك 2026-10-26): رابط البثّ المباشر
//! لمشغّل الفيديو عبر `yt-dlp -g` بزوج (فيديو + صوت) حين ينفصلان — يوتيوب 2026
//! بلا ملف مدموج بالصوت إطلاقاً (تحقّق عملي 2026-10-27) — مُعاد بناؤه بمنطقنا.
//! ⚠️ نقي من tauri — `parse_direct_urls` محقون ومختبر؛ `run()` عملية خارجية بلا واجهة.

use crate::core::analyze::validate_url;
use serde::Serialize;
use std::path::Path;

/// سطور مخرجات `-g`: روابط http(s) فقط بترتيب ظهورها (السطور الفارغة
/// والتحذيرات وأسماء الملفات تُستبعد).
pub fn parse_direct_urls(stdout: &str) -> Vec<String> {
    stdout
        .lines()
        .map(str::trim)
        .filter(|l| l.starts_with("http://") || l.starts_with("https://"))
        .map(str::to_string)
        .collect()
}

/// مرشّح الزوج المنفصل أولاً: طلبَان (فيديو بلا صوت + صوت) يطبع `-g` سطرين.
/// يوتيوب 2026 بلا ملف مدموج بالصوت (تحقّق عملي: كل مرشّحات الصوت الفردية
/// تفشل و`best*` يلتقط فيديو صامتاً — شكوى المالك «البريفيو بلا صوت»).
pub const SPLIT_SELECTOR: &str = "bv*+ba/b";

/// روابط المعاينة: الفيديو دائماً، وصوت منفصل حين لا يوجد ملف مدموج (DASH).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PreviewUrls {
    pub video: String,
    pub audio: Option<String>,
}

/// سلسلة مرشّحات المعاينة (الزوج أولاً): بعض المستخرجات (Steam مثلها) ترفضه
/// بخطأ «Requested format is not available» — كل مرشّح احتياطي يُجرَّب حتى
/// ينجح واحد (سلوك موثّق في yt-dlp format-selection).
pub const PREVIEW_SELECTORS: [&str; 5] = [
    SPLIT_SELECTOR,
    "best[ext=mp4]/best",
    "best",
    "best[protocol^=http]",
    "best*",
];

/// امتدادات وسائط/بيان مباشر لا يحتاج yt-dlp إطلاقاً (ملف مضغوط أو بيان
/// يستقبله المشغّل مباشرة) — مسار «بلا استدعاء» هو حل بطء بداية التشغيل.
const DIRECT_EXTS: [&str; 14] = [
    "mp4", "webm", "m4v", "mov", "mkv", "mpd", "m3u8", "mp3", "m4a", "aac", "ogg",
    "ogv", "wav", "flac",
];

/// رابط وسائط/بيان مباشر؟ (يتجاهل الـ query/fragment عند قراءة الامتداد).
pub fn is_direct_media(url: &str) -> bool {
    let path = url.split(['?', '#']).next().unwrap_or(url);
    match path.rsplit('.').next() {
        Some(ext) => {
            let ext = ext.to_ascii_lowercase();
            // شرط `/` يمنع اعتماد "com/path" على امتداد المضيف
            ext.len() <= 5
                && path.contains('.')
                && path.rsplit('/').next().is_some_and(|f| f.contains('.'))
                && DIRECT_EXTS.contains(&ext.as_str())
        }
        None => false,
    }
}

/// سقف جودة **العرض**: صيغة لا تتجاوز الارتفاع المطلوب تُحلّ أسرع (صيغ أقل
/// وسلّم أقصر) وتبدأ فوراً وتستهلك شبكة أقل — اختيار المستخدم من إعدادات
/// المشغّل، ولا علاقة له بجودة التحميل.
pub fn display_selectors(height: Option<u32>) -> Vec<String> {
    match height {
        Some(h) if h >= 144 => vec![
            format!("bv*[height<={h}]+ba/b[height<={h}]/bv*+ba/b"),
            format!("b[height<={h}]/b"),
        ],
        _ => PREVIEW_SELECTORS.iter().map(|s| (*s).to_string()).collect(),
    }
}

/// أوّل مرشّح للمعاينة في نافذة الاختيار: زوج فيديو+صوت مع احتياطي `b*`.
/// قياس 2026-11-24 على فيديو يوتيوب بعميل البثّ `tv_embedded`:
/// - `b/b` (الملف المدموج) يفشل دائماً بـ`Requested format is not available`:
///   يوتيوب لا يقدّم صيغة تقدّمية مدموجة لهذا العميل. المحاولة وحدها ‎4.3‎ث،
///   وكانت تليها أربع محاولات فاشلة (‎21‎ث هدراً) فيقف المشغّل على `0:00`
///   نحو نصف دقيقة بعد **كل** نقرة مقطع.
/// - `bv*+ba/b*` ينجح في ‎4.4‎ث ويعيد الزوج (فيديو + صوت) فيبدأ الصوت فوراً.
/// فيتصدّر هذا المرشّح، وتبقى بقية السلّم احتياطاً لمستخرجات أخرى.
pub const MERGED_SELECTOR: &str = "bv*+ba{cap}/b*";

/// مرشّحات المعاينة في نافذة الاختيار: الزوج العامل أولاً، ثم الملف المدموج
/// ثم السلّم المعتاد احتياطاً (بعض المستخرجات لا تقدّم إلا ملفاً واحداً).
pub fn preview_selectors(height: Option<u32>, merged: bool) -> Vec<String> {
    if !merged {
        return display_selectors(height);
    }
    let cap = match height {
        Some(h) if h >= 144 => format!("[height<={h}]"),
        _ => String::new(),
    };
    let mut out = vec![MERGED_SELECTOR.replace("{cap}", &cap), format!("b{cap}/b")];
    out.extend(display_selectors(height));
    out
}

/// جلب روابط البثّ (فيديو + صوت إن انفصل) — الوسائط المباشرة تعود فوراً بلا
/// عملية خارجية، والمرشّحات تُجرَّب بالترتيب حتى ينجح واحد.
pub fn run(
    ytdlp: &Path,
    url: &str,
    height: Option<u32>,
    merged: bool,
) -> Result<PreviewUrls, String> {
    let url = validate_url(url)?;
    if is_direct_media(url) {
        return Ok(PreviewUrls { video: url.to_string(), audio: None });
    }
    let mut last_err = "yt-dlp returned no stream url".to_string();
    for sel in preview_selectors(height, merged) {
        // أعلام runtime JS قبل الفاصل — نفس سبب نجاح التحليل (بوابة العمر الكاذبة)
        let mut args: Vec<String> = ["-g", "-f", sel.as_str(), "--no-playlist", "--no-warnings"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        args.extend(crate::core::jsrt::current_args());
        // عميل بلا كوكيز — نفس سبب نجاح التحليل (فحص «ليست أنت روبوتاً»)
        args.extend(crate::core::ytclient::preview_args());
        args.push("--".into());
        args.push(url.to_string());
        let output = match crate::core::proc::hidden(ytdlp)
            .args(args)
            .output()
        {
            Ok(o) => o,
            // غياب الملف التنفيذي لا يستحق جولة محاولة أخرى
            Err(e) => return Err(format!("failed to spawn yt-dlp: {e}")),
        };
        if !output.status.success() {
            let err = String::from_utf8_lossy(&output.stderr);
            last_err = err
                .lines()
                .rev()
                .find(|l| !l.trim().is_empty())
                .unwrap_or("preview failed")
                .to_string();
            continue;
        }
        let mut urls =
            parse_direct_urls(&String::from_utf8_lossy(&output.stdout)).into_iter();
        if let Some(video) = urls.next() {
            // مرشّح الزوج مجزّأ (سطران)؛ البقية ملف مدموج واحد
            let audio = sel.contains("+ba").then(|| urls.next()).flatten();
            return Ok(PreviewUrls { video, audio });
        }
        last_err = "yt-dlp returned no stream url".to_string();
    }
    Err(format!("preview failed: {last_err}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_only_http_lines_in_order() {
        let raw = "https://a/v.mp4\n\nWARNING: x\nhttps://b/v.mp4\nnot-a-url\n";
        assert_eq!(
            parse_direct_urls(raw),
            vec![
                "https://a/v.mp4".to_string(),
                "https://b/v.mp4".to_string()
            ]
        );
        assert!(parse_direct_urls("").is_empty());
    }

    #[test]
    fn rejects_bad_url_before_spawning() {
        assert!(run(Path::new("yt-dlp-absent"), "not a url", None, true).is_err());
        assert!(run(Path::new("yt-dlp-absent"), "javascript:alert(1)", None, false).is_err());
    }

    #[test]
    fn direct_media_and_manifests_skip_the_external_tool() {
        assert!(is_direct_media("https://cdn.x/v.mp4"));
        assert!(is_direct_media("https://cdn.x/v.webm?token=1#x"));
        assert!(is_direct_media("https://v.x/trailer.mpd"), "بيان DASH مباشر");
        assert!(is_direct_media("https://v.x/master.m3u8"), "بيان HLS مباشر");
        assert!(is_direct_media("https://cdn.x/a.mp3"));
        assert!(!is_direct_media("https://youtu.be/watch?v=1"));
        assert!(!is_direct_media("https://store.x/app/1/"));
        // الأهم: رابط مباشر يعود فوراً حتى لو كان yt-dlp غائباً (بلا استدعاء)
        assert_eq!(
            run(Path::new("yt-dlp-absent"), "https://cdn.x/v.mp4", Some(480), true).unwrap(),
            PreviewUrls { video: "https://cdn.x/v.mp4".into(), audio: None }
        );
    }

    #[test]
    fn selectors_lead_with_the_split_pair_then_fall_back() {
        assert_eq!(PREVIEW_SELECTORS[0], SPLIT_SELECTOR, "الزوج أولاً — صوت يوتيوب");
        assert!(
            PREVIEW_SELECTORS.contains(&"best"),
            "احتياطي بلا قيد صيغة — حلّ مشكلة Steam"
        );
        assert_eq!(*PREVIEW_SELECTORS.last().unwrap(), "best*");
    }

    #[test]
    fn missing_binary_is_an_explicit_error() {
        assert!(run(Path::new("yt-dlp-absent-xyz"), "https://e.com/v", None, false).is_err());
    }

    #[test]
    fn merged_preview_leads_with_a_working_video_plus_audio_pair() {
        let merged = preview_selectors(None, true);
        // قياس 2026-11-24: `b/b` يفشل مع tv_embedded — الزوج أولاً
        assert_eq!(merged[0], "bv*+ba/b*", "زوج فيديو+صوت أولاً — لا انتظار فاشل");
        assert_eq!(
            preview_selectors(Some(480), true)[0],
            "bv*+ba[height<=480]/b*",
            "سقف العرض يدخل المرشّح العامل"
        );
        assert!(
            merged.iter().any(|s| s.starts_with("b/")),
            "الملف المدموج يبقى احتياطاً لمستخرج آخر"
        );
        // مشغّل العرض يبقى على الزوج المنفصل (جودة أعلى بحدّ المستخدم)
        assert_eq!(preview_selectors(Some(720), false), display_selectors(Some(720)));
    }

    #[test]
    fn display_height_caps_the_format_with_a_full_quality_fallback() {
        let capped = display_selectors(Some(480));
        assert!(capped[0].starts_with("bv*[height<=480]+ba"), "سقف العرض أولاً");
        assert!(capped[0].ends_with("/bv*+ba/b"), "احتياطي بلا سقف إن لم تتوفر");
        assert_eq!(capped[1], "b[height<=480]/b");
        // بلا سقف: السلّم القديم كما هو (بلا تقييد)
        assert_eq!(display_selectors(None), PREVIEW_SELECTORS.to_vec());
        assert_eq!(display_selectors(Some(0)), PREVIEW_SELECTORS.to_vec());
    }
}
