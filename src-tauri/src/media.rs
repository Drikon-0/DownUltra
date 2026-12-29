//! بثّ ملفات البلاي ليست المحلية إلى مشغّل الويب عبر بروتوكول `media://`
//! الخاص بالتطبيق (تسجيله في `lib.rs`). يدعم `Range` كي يعمل البحث داخل
//! المقطع، ويحصر كل استجابة بكتلة `MAX_CHUNK` فلا يبتلع فيديو كبيرٌ الذاكرة.
//! ⚠️ لا منطق واجهة هنا: قواعد النطاق والأنواع قابلة للاختبار في `cargo test`.

use std::borrow::Cow;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

/// أقصى كتلة تُرسل في استجابة واحدة — المشغّل يطلب الباقي بنطاقات.
pub const MAX_CHUNK: u64 = 8 * 1024 * 1024;

/// كتلة جاهزة للإرسال: `partial` = استجابة 206 بنطاق محدّد.
pub struct Chunk {
    pub partial: bool,
    pub start: u64,
    pub end: u64,
    pub total: u64,
    pub body: Vec<u8>,
}

/// نوع المحتوى من الامتداد — WebView2 يحتاجه ليقرّر مشغّل الصوت أو الفيديو.
pub fn content_type(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .as_deref()
    {
        Some("mp4") | Some("m4v") => "video/mp4",
        Some("webm") => "video/webm",
        Some("mkv") => "video/x-matroska",
        Some("mov") => "video/quicktime",
        Some("avi") => "video/x-msvideo",
        Some("mp3") => "audio/mpeg",
        Some("m4a") => "audio/mp4",
        Some("aac") => "audio/aac",
        Some("ogg") | Some("opus") => "audio/ogg",
        Some("wav") => "audio/wav",
        Some("flac") => "audio/flac",
        _ => "application/octet-stream",
    }
}

fn hex(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// فكّ ترميز النسبة المئوية في مسار الرابط (`%3A` ← `:`).
pub fn percent_decode(s: &str) -> Vec<u8> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex(bytes[i + 1]), hex(bytes[i + 2])) {
                out.push(hi * 16 + lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    out
}

/// مسار الملف من رابط البروتوكول: `http://media.localhost/<مسار مرمّز>`.
pub fn decode_uri(uri: &str) -> Option<String> {
    let rest = uri.split_once("://")?.1;
    let path = rest.split_once('/').map(|(_, p)| p)?;
    let raw = path.split(['?', '#']).next().unwrap_or(path);
    let text = String::from_utf8(percent_decode(raw)).ok()?;
    let cleaned = text.trim_start_matches('/');
    if cleaned.is_empty() || cleaned.contains("..") {
        None
    } else {
        Some(cleaned.to_string())
    }
}

/// نطاق الطلب داخل ملف بحجم `len` (النهاية **شاملة**). `None` = بلا نطاق صالح.
pub fn parse_range(header: Option<&str>, len: u64) -> Option<(u64, u64)> {
    if len == 0 {
        return None;
    }
    let spec = header?.trim().strip_prefix("bytes=")?.split(',').next()?.trim();
    let (a, b) = spec.split_once('-')?;
    if a.is_empty() {
        let suffix: u64 = b.trim().parse().ok()?;
        if suffix == 0 {
            return None;
        }
        let n = suffix.min(len);
        return Some((len - n, len - 1));
    }
    let start: u64 = a.trim().parse().ok()?;
    if start >= len {
        return None;
    }
    let end = if b.trim().is_empty() {
        len - 1
    } else {
        b.trim().parse::<u64>().ok()?.min(len - 1)
    };
    if end < start {
        return None;
    }
    Some((start, end))
}

/// قراءة الكتلة المطلوبة من الملف (مع حصرها بسقف الكتلة).
pub fn plan(path: &Path, range: Option<&str>) -> std::io::Result<Chunk> {
    let total = std::fs::metadata(path)?.len();
    let (start, mut end, mut partial) = match parse_range(range, total) {
        Some((s, e)) => (s, e, true),
        None => (0, total.saturating_sub(1), false),
    };
    if end >= start + MAX_CHUNK {
        end = start + MAX_CHUNK - 1;
        // ملف كبير بلا Range: نعلن النطاق صراحةً كي يعرف المشغّل أن هناك بقية
        // (بدل Content-Length يقصّ الملف عند أول كتلة).
        partial = true;
    }
    let mut body = Vec::new();
    if total > 0 {
        let mut file = File::open(path)?;
        file.seek(SeekFrom::Start(start))?;
        file.take(end - start + 1).read_to_end(&mut body)?;
    }
    let end = if body.is_empty() {
        start
    } else {
        start + body.len() as u64 - 1
    };
    Ok(Chunk {
        partial,
        start,
        end,
        total,
        body,
    })
}

/// ترويسات CORS لمصادر الوسائط: تسمح للمشغّل بتحليل صوت الملف (Web Audio /
/// captureStream) من أصل مختلف. لا تؤثّر على التشغيل العادي إطلاقاً.
pub const CORS: [(&str, &str); 4] = [
    ("access-control-allow-origin", "*"),
    ("access-control-allow-methods", "GET, HEAD, OPTIONS"),
    ("access-control-allow-headers", "range"),
    (
        "access-control-expose-headers",
        "content-range, content-length, accept-ranges",
    ),
];

fn not_found() -> tauri::http::Response<Cow<'static, [u8]>> {
    let mut res = tauri::http::Response::new(Cow::Owned(Vec::new()));
    *res.status_mut() = tauri::http::StatusCode::NOT_FOUND;
    res.headers_mut().insert(
        tauri::http::header::CONTENT_TYPE,
        tauri::http::HeaderValue::from_static("text/plain"),
    );
    res
}

/// معالج البروتوكول: يحوّل طلب WebView2 إلى استجابة 200/206 للكتلة المطلوبة.
pub fn respond(request: &tauri::http::Request<Vec<u8>>) -> tauri::http::Response<Cow<'static, [u8]>> {
    // طلب التمهيد (CORS preflight) قبل نطاق الوسائط: 204 بلا جسم
    if request.method() == tauri::http::Method::OPTIONS {
        let mut ok = tauri::http::Response::new(Cow::Owned(Vec::new()));
        *ok.status_mut() = tauri::http::StatusCode::NO_CONTENT;
        for (key, value) in CORS {
            if let (Ok(name), Ok(val)) = (
                tauri::http::header::HeaderName::from_bytes(key.as_bytes()),
                tauri::http::HeaderValue::from_str(value),
            ) {
                ok.headers_mut().insert(name, val);
            }
        }
        return ok;
    }
    let path = decode_uri(&request.uri().to_string()).map(std::path::PathBuf::from);
    let range = request.headers().get("range").and_then(|v| v.to_str().ok());
    let chunk = match path.as_deref().map(|p| plan(p, range)) {
        Some(Ok(chunk)) => chunk,
        _ => return not_found(),
    };
    let ctype = path.as_deref().map(content_type).unwrap_or("application/octet-stream");
    let len = chunk.body.len();
    let mut builder = tauri::http::Response::builder()
        .status(if chunk.partial { 206 } else { 200 })
        .header(tauri::http::header::CONTENT_TYPE, ctype)
        .header(tauri::http::header::ACCEPT_RANGES, "bytes")
        .header(tauri::http::header::CACHE_CONTROL, "no-store")
        .header(tauri::http::header::CONTENT_LENGTH, len.to_string());
    for (key, value) in CORS {
        builder = builder.header(key, value);
    }
    let mut res = builder;
    if chunk.partial && chunk.total > 0 {
        res = res.header(
            tauri::http::header::CONTENT_RANGE,
            format!("bytes {}-{}/{}", chunk.start, chunk.end, chunk.total),
        );
    }
    res.body(Cow::Owned(chunk.body))
        .unwrap_or_else(|_| not_found())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn tmp_file(tag: &str, bytes: &[u8]) -> PathBuf {
        let path = std::env::temp_dir().join(format!(
            "du-media-{}-{}-{}.bin",
            tag,
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        std::fs::write(&path, bytes).unwrap();
        path
    }

    #[test]
    fn preflight_returns_no_content_with_cors() {
        let req = tauri::http::Request::builder()
            .method("OPTIONS")
            .uri("http://media.localhost/song.mp3")
            .body(Vec::new())
            .unwrap();
        let res = respond(&req);
        assert_eq!(res.status(), tauri::http::StatusCode::NO_CONTENT);
        assert_eq!(
            res.headers().get("access-control-allow-origin").unwrap(),
            "*"
        );
        assert!(res.body().is_empty());
    }

    #[test]
    fn ranges_are_bounded_and_support_suffix() {
        assert_eq!(parse_range(Some("bytes=0-"), 100), Some((0, 99)));
        assert_eq!(parse_range(Some("bytes=10-19"), 100), Some((10, 19)));
        assert_eq!(parse_range(Some("bytes=90-200"), 100), Some((90, 99)));
        assert_eq!(parse_range(Some("bytes=-10"), 100), Some((90, 99)));
        assert_eq!(parse_range(Some("bytes=-500"), 100), Some((0, 99)));
        // نطاقات غير صالحة = بلا نطاق (يُخدم الملف من بدايته)
        assert_eq!(parse_range(None, 100), None);
        assert_eq!(parse_range(Some("bytes=100-"), 100), None);
        assert_eq!(parse_range(Some("bytes=20-10"), 100), None);
        assert_eq!(parse_range(Some("items=0-1"), 100), None);
        assert_eq!(parse_range(Some("bytes=0-"), 0), None);
    }

    #[test]
    fn uri_decoding_handles_windows_paths_and_queries() {
        let uri = "http://media.localhost/E%3A%5CVideos%5Cmy%20clip.mp4";
        assert_eq!(decode_uri(uri).as_deref(), Some("E:\\Videos\\my clip.mp4"));
        let uri = "media://localhost/D%3A%2Fmedia%2Fsong.mp3?t=3";
        assert_eq!(decode_uri(uri).as_deref(), Some("D:/media/song.mp3"));
        assert_eq!(decode_uri("http://media.localhost/"), None);
        assert_eq!(decode_uri("http://media.localhost/..%2Fsecret"), None);
    }

    #[test]
    fn content_types_cover_the_added_formats() {
        assert_eq!(content_type(Path::new("a.MP4")), "video/mp4");
        assert_eq!(content_type(Path::new("a.webm")), "video/webm");
        assert_eq!(content_type(Path::new("a.mp3")), "audio/mpeg");
        assert_eq!(content_type(Path::new("a.flac")), "audio/flac");
        assert_eq!(content_type(Path::new("a.xyz")), "application/octet-stream");
    }

    #[test]
    fn plan_reads_only_the_requested_chunk() {
        let bytes: Vec<u8> = (0..=255u8).collect();
        let path = tmp_file("plan", &bytes);
        let full = plan(&path, None).unwrap();
        assert!(!full.partial);
        assert_eq!((full.start, full.end, full.total), (0, 255, 256));
        assert_eq!(full.body, bytes);

        let part = plan(&path, Some("bytes=10-12")).unwrap();
        assert!(part.partial);
        assert_eq!((part.start, part.end), (10, 12));
        assert_eq!(part.body, vec![10, 11, 12]);

        let tail = plan(&path, Some("bytes=-4")).unwrap();
        assert_eq!(tail.body, vec![252, 253, 254, 255]);

        let missing = plan(&path.join("nope"), None);
        assert!(missing.is_err());
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn chunk_never_exceeds_the_cap() {
        let path = tmp_file("cap", &vec![7u8; (MAX_CHUNK + 100) as usize]);
        let chunk = plan(&path, Some("bytes=0-")).unwrap();
        assert_eq!(chunk.body.len() as u64, MAX_CHUNK);
        assert!(chunk.partial);
        // بلا Range: يبقى الإعلان عن نطاق كي لا يظن المشغّل أن الملف انتهى
        let whole = plan(&path, None).unwrap();
        assert_eq!(whole.body.len() as u64, MAX_CHUNK);
        assert!(whole.partial);
        let _ = std::fs::remove_file(&path);
    }
}
