//! تحليل حقيقي لصوت بثّ يوتيوب: تنزيل **الصوت وحده** بجودة منخفضة إلى ذاكرة
//! مؤقتة، فيُشغَّل محلياً عبر بروتوكول `media` (ترويسات CORS) ويُحلَّل
//! بـWeb Audio. لا نسخة فيديو ثانية ولا تزاحم لتشغيل المشغّل.
//!
//! المقاس 2026-11-23: روابط googlevideo لا ترسل `Access-Control-Allow-Origin`
//! إطلاقاً، فيستحيل تحليلها من المتصفح مباشرة. الملف الصوتي ‎≤96kbps‎ يكلّف
//! نحو 0.7MB للدقيقة، ويُخزَّن مرة لكل رابط.
//! ⚠️ نقي من tauri — الأوامر تحقن مسار yt-dlp والمجلد.

use std::path::Path;

/// صوت فقط: **أخف m4a أصلي** (‎48kbps‎ ثم 64) بلا تحويل، ثم أخف جودة.
/// التحليل لا يحتاج جودة عالية: ‎48kbps ≈ 0.35MB/دقيقة‎ بدل ‎0.9MB‎ عند
/// 128k المختار سابقاً (`ba[ext=m4a]` وحدها تأخذ أفضل m4a) — فالنسخة تصل
/// أسرع وتبدأ البيتات أبكر، والأصلي m4a يُنسخ (`-x`) بلا ترميز.
pub const AUDIO_SELECTOR: &str =
    "ba[ext=m4a][abr<=48]/ba[ext=m4a][abr<=64]/ba[ext=m4a]/ba[abr<=64]/ba[abr<=96]/ba";
/// سقف حجم النسخة الصوتية: مقطع طويل جداً لا يُنزَّل كاملاً للتحليل.
pub const MAX_BYTES: &str = "24M";

/// اسم الملف الثابت لكل رابط (FNV-1a): لا تنزيل مكرّر بين الجلسات.
pub fn file_name(url: &str) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in url.as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{hash:016x}.m4a")
}

/// أوامر yt-dlp: صوت فقط ثم تحويل إلى m4a (ترميز يفهمه WebView2 ويُخدَم
/// بنوع `audio/mp4`). `--` قبل الرابط يمنع تفسيره كخيار.
pub fn args(url: &str, out: &Path, ffmpeg_dir: Option<&Path>) -> Vec<String> {
    let mut args: Vec<String> = [
        "--no-playlist",
        "--no-warnings",
        "--no-progress",
        "--no-part",
        "--max-filesize",
        MAX_BYTES,
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    // مع ffmpeg: أخف صوت ثم تحويل إلى m4a. وبلا ffmpeg: تنزيل m4a الأصلي
    // مباشرةً بلا أي معالجة لاحقة (yt-dlp لا يحتاج ffmpeg حينها) — فيصل
    // الطيف الحقيقي حتى قبل انتهاء تثبيت الأدوات، بدل قرص ساكن بلا نبضات.
    match ffmpeg_dir {
        Some(_) => args.extend(
            ["-f", AUDIO_SELECTOR, "-x", "--audio-format", "m4a", "--audio-quality", "9"]
                .map(String::from),
        ),
        None => args.extend(["-f", "ba[ext=m4a][abr<=48]/ba[ext=m4a]"].map(String::from)),
    }
    args.push("-o".into());
    args.push(out.display().to_string());
    if let Some(dir) = ffmpeg_dir {
        // ffmpeg المحلي قد لا يكون في PATH: نمرّره لـyt-dlp صراحةً
        args.push("--ffmpeg-location".into());
        args.push(dir.display().to_string());
    }
    args.extend(crate::core::jsrt::current_args());
    args.extend(crate::core::ytclient::preview_args());
    args.push("--".into());
    args.push(url.to_string());
    args
}

/// ملف صالح للتحليل؟ (موجود وغير فارغ)
pub fn ready(out: &Path) -> bool {
    std::fs::metadata(out).map(|m| m.len() > 2048).unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn cache_name_is_stable_and_distinct() {
        let a = file_name("https://youtu.be/abc");
        assert_eq!(a, file_name("https://youtu.be/abc"), "ثابت بين الجلسات");
        assert_ne!(a, file_name("https://youtu.be/abd"));
        assert!(a.ends_with(".m4a"));
        assert_eq!(a.len(), 20);
    }

    #[test]
    fn args_download_audio_only_under_a_size_cap() {
        let out = PathBuf::from(r"C:\cache\probe\abc.m4a");
        let args = args("https://youtu.be/abc", &out, Some(Path::new(r"C:\tools")));
        let joined = args.join(" ");
        assert!(
            joined.contains("-f ba[ext=m4a][abr<=48]/ba[ext=m4a][abr<=64]"),
            "أخف m4a أولاً: {joined}"
        );
        assert!(joined.contains("-x --audio-format m4a"), "تحويل آمن: {joined}");
        assert!(joined.contains("--max-filesize 24M"), "{joined}");
        assert!(joined.contains("--no-playlist"), "{joined}");
        assert!(joined.contains(r"--ffmpeg-location C:\tools"), "{joined}");
        assert!(joined.contains(r"C:\cache\probe\abc.m4a"), "{joined}");
        assert_eq!(args.last().map(String::as_str), Some("https://youtu.be/abc"));
        assert_eq!(args[args.len() - 2], "--", "فاصل الخيارات قبل الرابط");
    }

    #[test]
    fn without_ffmpeg_the_native_m4a_is_downloaded_directly() {
        let out = PathBuf::from(r"C:\cache\probe\abc.m4a");
        let joined = args("https://youtu.be/abc", &out, None).join(" ");
        assert!(joined.contains("-f ba[ext=m4a][abr<=48]/ba[ext=m4a]"), "{joined}");
        assert!(!joined.contains("-x"), "بلا معالجة لاحقة: {joined}");
        assert!(joined.contains(r"C:\cache\probe\abc.m4a"), "{joined}");
    }
}
