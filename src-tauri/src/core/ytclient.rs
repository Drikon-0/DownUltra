//! عملاء يوتيوب بلا كوكيز وبلا تسجيل دخول (طلب المالك 2026-10-30:
//! «يجب أن تجد دائماً طرقاً دون كوكيز ودون تسجيل دخول»).
//! العميل الافتراضي (web) يُرفض أحياناً بفحص «Sign in to confirm you're not a bot»
//! وبلا PO-Token، بينما `android` و`web_embedded` تنجحان مباشرة (قياس عملي
//! 2026-10-30 على الرابط نفسه) — تُحقن في التحليل والمعاينة والمصغّرات.
//! ⚠️ نقي من tauri — `seekable_url()` عملية خارجية بلا واجهة.
//!
//! ملاحظة قياس: روابط DASH المجزّأة تعلّق عند البحث عبر HTTP (‎-ss‎ قبل ‎-i‎)،
//! أمّا الرابط التقدّمي (‎b[height<=480]‎) فيُلتقط خلال ‎0.6‎ ثانية.

use std::path::Path;

/// قائمة العملاء المجرَّبة: android تعيد صيغاً تقدّمية قابلة للبحث،
/// وweb_embedded يعطي زوجاً منفصلاً (فيديو + صوت) لمشغّل DASH.
pub const PLAYER_CLIENT: &str = "android,web_embedded";

/// عميل البثّ والمعاينة (قياس 2026-11-23 على فيديو يوتيوب): `android` يُسقط
/// كل صيغ DASH ويُبقي `itag 18` وحده — 360p بصوت AAC 96k، فيبدو الصوت رديئاً
/// ويتقطع مهما اختار المستخدم جودة عرض أعلى. `tv_embedded` يعيد الصيغ الكاملة
/// (480p/720p/1080p) وصوتاً منفصلاً AAC 130k أو Opus 135k (itag 251 مقاساً).
pub const PREVIEW_CLIENT: &str = "tv_embedded";

/// عميل التحليل: يعيد **كامل الصيغ** مع الترجمة (قياس عملي 2026-10-30 على
/// الرابط نفسه: ‎43‎ صيغة حتى ‎2160p‎ وترجمات، مقابل صيغة ‎360p‎ واحدة بلا
/// ترجمة لعميلي `android` و`android,web_embedded`) — وبلا كوكيز وبلا تسجيل دخول.
pub const ANALYZE_CLIENT: &str = "tv_embedded";

/// عميل قصّ المقاطع: روابط `android_vr` تُرفض من ffmpeg بـ‎403 Forbidden‎
/// (قياس عملي 2026-10-30: `ERROR: ffmpeg exited with code …`)، بينما
/// `tv_embedded` ينجح ويعطي الجودة الكاملة.
pub const SECTION_CLIENT: &str = "tv_embedded";

/// صيغة الرابط التقدّمي القابل للبحث عن بُعد (فيديو مدموج بالصوت أصلاً).
pub const SEEK_FORMAT: &str = "b[height<=480]/b/best";

/// عميل شريط المصغّرات: `android` وحده. قياس 2026-11-01 على ثلاثة فيديوهات:
/// ‎3.4–4.5‎ ث مقابل ‎6.5–7.5‎ ث للزوج `android,web_embedded` — و`web_embedded`
/// لا يقدّم صيغة تقدّمية أصلاً (يرفض `b[height<=480]`)، فوجوده يكلّف زمناً بلا فائدة.
pub const SEEK_CLIENT: &str = "android";

/// تجاوز طلب `configs` في مسار المصغّرات: لا يغيّر الصيغ المستخرجة ويوفّر جولة
/// شبكة (قياس 2026-11-01: ‎6.97‎ ث ←→ ‎3.52‎ ث، وأول إطار ffmpeg بعد ‎1.3–1.6‎ ث).
pub const SEEK_SKIP: &str = "configs";

/// أعلام عميل المصغّرات — تُستبدل بـ‎`args()` في مسار القصّ وحده (المعاينة
/// تحتاج الزوج المنفصل، فتبقى على عميلها المجرَّب).
pub fn seek_client_args() -> Vec<String> {
    vec![
        "--extractor-args".into(),
        format!("youtube:player_client={SEEK_CLIENT};player_skip={SEEK_SKIP}"),
    ]
}

/// أعلام العميل — تُضاف إلى كل أمر `yt-dlp` يخص يوتيوب (لا أثر على غيره).
pub fn client_args(client: &str) -> Vec<String> {
    vec![
        "--extractor-args".into(),
        format!("youtube:player_client={client}"),
    ]
}

/// أعلام العميل الافتراضي للمعاينة والبحث (زوج فيديو+صوت قابل للتشغيل).
pub fn args() -> Vec<String> {
    client_args(PLAYER_CLIENT)
}

/// أعلام البثّ: صيغ كاملة بصوت منفصل عالي الجودة (لا تُستعمل في تعداد
/// القوائم — `tv_embedded` يُرجع مقطعاً واحداً لرابط `watch?list=`. ولا في
/// المصغّرات — `android` أسرع بـ‎~1.2‎ ث، و`SEEK_CLIENT` يخصّها).
pub fn preview_args() -> Vec<String> {
    client_args(PREVIEW_CLIENT)
}

/// أعلام عميل التحليل — كامل الصيغ والترجمات (يُحاوَل أولاً ثم يُسقط للخلفية).
pub fn analyze_args() -> Vec<String> {
    client_args(ANALYZE_CLIENT)
}


/// بناء أمر جلب رابط قابل للبحث: العميل + الفاصل ثم الرابط.
/// `js_runtime` يضيف أعلام runtime JS — راجع `seekable_url` لترتيب المحاولتين.
pub fn seek_args_with(url: &str, js_runtime: bool) -> Vec<String> {
    let mut argv: Vec<String> = ["-g", "-f", SEEK_FORMAT, "--no-playlist", "--no-warnings"]
        .iter()
        .map(|s| s.to_string())
        .collect();
    if js_runtime {
        argv.extend(crate::core::jsrt::current_args());
    }
    argv.extend(seek_client_args());
    argv.push("--".into());
    argv.push(url.to_string());
    argv
}

/// المحاولة السريعة (بلا runtime JS): قياس 2026-11-01 — ‎3.5‎ ث بدل ‎4.7‎ ث.
pub fn seek_args(url: &str) -> Vec<String> {
    seek_args_with(url, false)
}

fn resolve_once(ytdlp: &Path, args: Vec<String>) -> Result<String, String> {
    let out = crate::core::proc::hidden(ytdlp)
        .args(args)
        .output()
        .map_err(|e| format!("failed to spawn yt-dlp: {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        let line = err
            .lines()
            .rev()
            .find(|l| !l.trim().is_empty())
            .unwrap_or("yt-dlp failed");
        return Err(format!("seekable url failed: {line}"));
    }
    crate::core::preview::parse_direct_urls(&String::from_utf8_lossy(&out.stdout))
        .into_iter()
        .next()
        .ok_or_else(|| "yt-dlp returned no stream url".to_string())
}

/// رابط تقدّمي قابل للبحث للمصغّرات — فشل = رسالة صريحة (يتراجع المستدعي
/// للرابط الأصلي). محاولتان: بلا runtime JS أولاً (أسرع بـ‎~1.2‎ ث مقاسة)،
/// ثم به — فالفيديوهات التي تحتاج حلّ التوقيع لا تفقد شريطها.
pub fn seekable_url(ytdlp: &Path, url: &str) -> Result<String, String> {
    resolve_once(ytdlp, seek_args(url))
        .or_else(|first| resolve_once(ytdlp, seek_args_with(url, true))
            .map_err(|retry| format!("{first}; with js runtime: {retry}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn client_args_are_cookie_free_and_two_clients() {
        let joined = args().join(" ");
        assert!(
            joined.contains("--extractor-args youtube:player_client="),
            "{joined}"
        );
        assert!(PLAYER_CLIENT.contains("android"), "العميل الناجح من القياس");
        assert!(PLAYER_CLIENT.contains("web_embedded"), "احتياطي بلا PO-Token");
        assert!(!joined.contains("cookies"), "بلا كوكيز إطلاقاً");
    }

    #[test]
    fn preview_client_keeps_full_audio_formats() {
        let joined = preview_args().join(" ");
        assert!(
            joined.contains("youtube:player_client=tv_embedded"),
            "صوت 135k يحتاج الصيغ الكاملة — {joined}"
        );
        assert!(!joined.contains("cookies"), "بلا كوكيز إطلاقاً");
    }

    #[test]
    fn seek_args_lead_with_g_and_separate_url_after_double_dash() {
        let argv = seek_args("https://youtu.be/x");
        assert_eq!(argv[0], "-g");
        assert!(argv.contains(&"-f".to_string()));
        let ddash = argv.iter().position(|a| a == "--").expect("فاصل --");
        assert_eq!(argv.last().map(String::as_str), Some("https://youtu.be/x"));
        assert_eq!(argv.len() - 2, ddash, "الرابط بعد الفاصل مباشرة");
        let joined = argv.join(" ");
        assert!(joined.contains(SEEK_FORMAT), "صيغة تقدّمية قابلة للبحث");
        assert!(joined.contains("youtube:player_client="), "عميل بلا كوكيز");
    }

    #[test]
    fn seek_args_try_without_js_runtime_first() {
        assert!(
            !seek_args("https://youtu.be/x").join(" ").contains("--js-runtimes"),
            "المحاولة السريعة بلا runtime أولاً"
        );
        assert!(
            seek_args_with("https://youtu.be/x", true)
                .join(" ")
                .contains("--js-runtimes") || crate::core::jsrt::current_args().is_empty(),
            "المحاولة الثانية تُمرّر أعلام runtime عند توفّرها"
        );
    }

    #[test]
    fn seek_args_use_the_fast_thumb_client_without_configs() {
        let joined = seek_args("https://youtu.be/x").join(" ");
        assert!(
            joined.contains("youtube:player_client=android"),
            "أسرع عميل للصيغة التقدّمية: {joined}"
        );
        assert!(
            joined.contains("player_skip=configs"),
            "تجاوز جولة configs — ‎3.5‎ ث بدل ‎7.0‎: {joined}"
        );
        assert!(
            !joined.contains("web_embedded"),
            "الزوج الأبطأ لا يخدم شريط المصغّرات: {joined}"
        );
        assert!(!joined.contains("cookies"), "بلا كوكيز إطلاقاً");
    }
}
