//! تحليل الرابط (المرحلة 3): تنفيذ `yt-dlp -J` وقراءة الميتاداتا.
//! ⚠️ نقي (بلا tauri) — `run()` تستدعي عملية خارجية لكن بلا أي معرفة بالواجهة.
//! النماذج وخيارت الجودة انتقلت إلى `core::video` (مصدر مشترك مع extractors/steam).

use crate::core::video::{parse_dump_json, VideoMeta};

/// رابط مقبول أولياً: http(s) ونقطة في المضيف — منع مداخل غريبة قبل أي تنفيذ.
pub fn validate_url(url: &str) -> Result<&str, String> {
    let trimmed = url.trim();
    let lower = trimmed.to_ascii_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://")) {
        return Err("url must start with http:// or https://".into());
    }
    let host = lower
        .split_once("://")
        .and_then(|(_, rest)| rest.split(['/','?','#']).next())
        .unwrap_or("");
    if !host.contains('.') || host.starts_with('.') || host.ends_with('.') {
        return Err("url host looks invalid".into());
    }
    if trimmed.chars().any(char::is_whitespace) {
        return Err("url must not contain whitespace".into());
    }
    Ok(trimmed)
}

/// بناء أمر التحليل بعميل مُعطى: `yt-dlp -J --yes-playlist --flat-playlist
/// --playlist-end 100 -- <url>`. رابط الفيديو العادي يبقى فيديو، ورابط يحوي
/// قائمة (‎&list=‎ أو /playlist) يُجلب كقائمة مسطّحة حتى 100 عنصر قابلة للتمرير.
/// (المكوّن مُفكوك للاختبار: نفس الأوامر التي تنفّذها `run()`.)
pub fn analyze_args_with(url: &str, client: Vec<String>) -> Vec<String> {
    analyze_args_range(url, client, 1, PAGE_SIZE)
}

/// حجم الدفعة الواحدة من القائمة (عناصر لكل طلب).
pub const PAGE_SIZE: u64 = 100;

/// شريحة من القائمة/القناة: `--playlist-start S --playlist-end E` — بها يجلب
/// زرّ «التالي» دفعة جديدة من القناة بلا إعادة تحميل المحمّل (طلب المالك 2026-11-06).
pub fn analyze_args_range(
    url: &str,
    client: Vec<String>,
    start: u64,
    end: u64,
) -> Vec<String> {
    let mut args: Vec<String> = [
        "-J".to_string(),
        "--yes-playlist".to_string(),
        "--flat-playlist".to_string(),
        "--playlist-start".to_string(),
        start.to_string(),
        "--playlist-end".to_string(),
        end.to_string(),
        "--no-warnings".to_string(),
    ]
    .into_iter()
    .collect();
    args.extend(crate::core::jsrt::current_args());
    // عميل بلا كوكيز وبلا تسجيل دخول: الأول يعيد كامل الصيغ (قياس 2026-10-30)
    args.extend(client);
    args.push("--".into());
    args.push(url.to_string());
    args
}

/// تنفيذ أمر واحد وقراءة النتيجة (عملية خارجية بلا واجهة).
fn run_args(ytdlp: &std::path::Path, args: Vec<String>) -> Result<VideoMeta, String> {
    let output = crate::core::proc::hidden(ytdlp)
        .args(args)
        .output()
        .map_err(|e| format!("failed to spawn yt-dlp: {e}"))?;
    if !output.status.success() {
        let err = String::from_utf8_lossy(&output.stderr);
        let line = err.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("");
        return Err(format!("analyze failed: {line}"));
    }
    parse_dump_json(&String::from_utf8_lossy(&output.stdout))
}

/// محلّل الأمر: نفس الرابط بعميل مُعطى (تحليل رابط ← أو مقطع واحد).

/// محاولتان بعميلين بالترتيب: عميل الجودات الكاملة أولاً، فإن أعاد النتيجة
/// **بلا صيغة فيديو واحدة** (سلوك قابل للقياس) أو فشل، عُود إلى عميل المعاينة
/// المجرَّب — الرسالة الوحيدة المقبولة هي نتيجة صالحة، لا فشل.
fn run_two_clients<F>(ytdlp: &std::path::Path, url: &str, build: F) -> Result<VideoMeta, String>
where
    F: Fn(&str, Vec<String>) -> Vec<String>,
{
    // رابط يحمل `list=` يقصد قائمته. **القياس الحاسم (2026-11-23) على مزيج
    // `watch?…&list=RD…&start_radio=1`: تمرير `player_client=tv_embedded` يجعل
    // yt-dlp يعيد الفيديو وحده (`_type=video`) في معظم المحاولات، وبلا أي
    // `player_client` يعيد القائمة كاملة (100–112 عنصراً) — وتعداد القائمة
    // المسطّحة لا يحتاج عميل صيغ أصلاً. لذلك: محاولة نظيفة أولاً، ثم عميل
    // الصيغ احتياطاً، ونعيد ما وصل بدل إفلات القائمة.
    if crate::core::urls::youtube_list_id(url).is_some() {
        let mut best: Option<VideoMeta> = None;
        let mut last_err: Option<String> = None;
        // ثلاث محاولات متباعدة قليلاً: يوتيوب يتذبذب في تعداد المزيج أحياناً
        // حتى بلا عميل (قياس: 2 نجاح من 3) — الأولى والثانية نطيفتان، والثالثة
        // بعميل الصيغ. أول قائمة كاملة تُعاد فوراً بلا انتظار.
        for (i, client) in [
            Vec::new(),
            Vec::new(),
            crate::core::ytclient::analyze_args(),
        ]
        .into_iter()
        .enumerate()
        {
            if i > 0 {
                std::thread::sleep(std::time::Duration::from_millis(350));
            }
            match run_args(ytdlp, build(url, client)) {
                Ok(m) => {
                    if m.kind == "playlist" && m.entries.len() > 1 {
                        return Ok(m);
                    }
                    let better = match &best {
                        None => true,
                        Some(b) => {
                            (m.kind == "playlist" && b.kind != "playlist")
                                || (m.kind == b.kind && m.entries.len() > b.entries.len())
                        }
                    };
                    if better {
                        best = Some(m);
                    }
                }
                Err(e) => last_err = Some(e),
            }
        }
        if let Some(m) = best {
            return Ok(m);
        }
        if let Some(e) = last_err {
            return Err(e);
        }
    }
    let primary = run_args(ytdlp, build(url, crate::core::ytclient::analyze_args()));
    let needs_fallback = match &primary {
        Err(_) => true,
        Ok(m) => {
            m.kind == "video"
                && !m.choices.iter().any(|c| c.available && c.height.is_some())
        }
    };
    if !needs_fallback {
        return primary;
    }
    let backup = run_args(ytdlp, build(url, crate::core::ytclient::args()));
    backup.or(primary)
}

/// تحليل رابط (قد يكون قائمة): `--yes-playlist --flat-playlist`.
pub fn run(ytdlp: &std::path::Path, url: &str) -> Result<VideoMeta, String> {
    let url = validate_url(url)?;
    run_two_clients(ytdlp, url, analyze_args_with)
}

/// صفحة إضافية من قائمة/قناة: نفس التحليل لكن على شريحة `start..=end`.
pub fn run_range(
    ytdlp: &std::path::Path,
    url: &str,
    start: u64,
    end: u64,
) -> Result<VideoMeta, String> {
    let url = validate_url(url)?;
    run_two_clients(ytdlp, url, move |u, c| analyze_args_range(u, c, start, end))
}

/// أمر **مقطع واحد** بلا قائمة: `-J --no-playlist` — مصدر الحقيقة الوحيد
/// لـ«أي جودة موجودة فعلاً في هذا المقطع» داخل قائمة مسطّحة (طلب المالك
/// 2026-11-01: لا جودات وهمية تُنزل 1080p).
pub fn clip_args_with(url: &str, client: Vec<String>) -> Vec<String> {
    let mut args: Vec<String> = ["-J", "--no-playlist", "--no-warnings"]
        .iter()
        .map(|s| s.to_string())
        .collect();
    args.extend(crate::core::jsrt::current_args());
    args.extend(client);
    args.push("--".into());
    args.push(url.to_string());
    args
}

/// جودات مقطع واحد حقيقية (بلا توسيع قائمة) — تستدعيها نافذة الاختيار عند
/// كل تبديل مقطع، والسلّم المعروض يُبنى من صيغه المكتشفة فقط.
pub fn run_single(ytdlp: &std::path::Path, url: &str) -> Result<VideoMeta, String> {
    let url = validate_url(url)?;
    run_two_clients(ytdlp, url, clip_args_with)
}

// ── المصغّر الآمن: يُحضر عبر النواة إلى data-URL ──────────────────────
// WebView2 «Tracking Prevention» يمنع نطاقات مصوّرات مثل i.ytimg.com،
// فتنزل الصورة من Rust ولا يطلبه المتصفح إطلاقاً (أي فشل يُبقي الرابط الأصلي).

/// ترميز base64 قياسي (بلا اعتمادية خارجية) — مُختبر بمتّجهات معروفة.
pub fn base64_encode(bytes: &[u8]) -> String {
    const T: &[u8; 64] =
        b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((bytes.len() + 2) / 3 * 4);
    for chunk in bytes.chunks(3) {
        let b1 = chunk[0];
        let b2 = *chunk.get(1).unwrap_or(&0);
        let b3 = *chunk.get(2).unwrap_or(&0);
        let n = ((b1 as u32) << 16) | ((b2 as u32) << 8) | b3 as u32;
        out.push(T[((n >> 18) & 63) as usize] as char);
        out.push(T[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 {
            T[((n >> 6) & 63) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            T[(n & 63) as usize] as char
        } else {
            '='
        });
    }
    out
}

/// data-URL لصورة: المايب من Content-Type (افتراضي JPEG — غالبيّة المصغّرات).
pub fn thumbnail_data_url(content_type: &str, bytes: &[u8]) -> String {
    let mime = if content_type.contains("png") {
        "image/png"
    } else if content_type.contains("webp") {
        "image/webp"
    } else if content_type.contains("gif") {
        "image/gif"
    } else {
        "image/jpeg"
    };
    format!("data:{mime};base64,{}", base64_encode(bytes))
}

/// استبدال `meta.thumbnail` بـ data-URL مُنَزَّل — لا يُفشل التحليل أبداً.
pub async fn inline_thumbnail(meta: &mut VideoMeta) {
    let Some(url) = meta.thumbnail.clone() else {
        return;
    };
    if url.starts_with("data:") {
        return;
    }
    if let Ok(data) = fetch_image_data_url(&url).await {
        meta.thumbnail = Some(data);
    }
}

/// عميل HTTP واحد للمصغّرات: بناء عميل لكل صورة يعيد TLS handshake جديداً
/// (قائمة بـ100 صف = مئة اتصال). المهلة 8 ث والاتصال يُعاد استخدامه.
static HTTP: std::sync::LazyLock<reqwest::Client> = std::sync::LazyLock::new(|| {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(8))
        .pool_idle_timeout(std::time::Duration::from_secs(90))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new())
});

pub(crate) async fn fetch_image_data_url(url: &str) -> Result<String, String> {
    let resp = HTTP.get(url).send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("thumbnail http {}", resp.status()));
    }
    let ct = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !ct.is_empty() && !ct.starts_with("image/") {
        return Err(format!("not an image: {ct}"));
    }
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    if bytes.is_empty() || bytes.len() > 5 * 1024 * 1024 {
        return Err("thumbnail size out of range".into());
    }
    Ok(thumbnail_data_url(&ct, &bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_http_urls_and_rejects_garbage() {
        assert!(validate_url("https://youtu.be/abc").is_ok());
        assert!(validate_url("  http://a.b/c ").is_ok());
        assert!(validate_url("ftp://x.y/z").is_err());
        assert!(validate_url("javascript:alert(1)").is_err());
        assert!(validate_url("https://nodot/path").is_err());
        assert!(validate_url("https://bad host/").is_err());
    }

    #[test]
    fn analyze_args_inject_js_runtime_and_cookie_free_client() {
        let argv = analyze_args_with("https://youtu.be/x", crate::core::ytclient::analyze_args());
        let joined = argv.join(" ");
        assert!(joined.starts_with("-J "), "‎-J‎ أولاً: {joined}");
        assert!(
            joined.contains("youtube:player_client=tv_embedded"),
            "عميل كامل الصيغ بلا كوكيز: {joined}"
        );
        assert!(!joined.contains("cookies"), "بلا كوكيز ولا تسجيل دخول");
        assert!(joined.contains("--yes-playlist"), "اكتشاف القوائم");
        let ddash = argv.iter().position(|a| a == "--").expect("فاصل --");
        assert_eq!(argv.last().map(String::as_str), Some("https://youtu.be/x"));
        assert_eq!(argv.len() - 2, ddash, "الرابط بعد الفاصل");
    }

    #[test]
    fn range_args_slice_the_playlist() {
        let argv = analyze_args_range("https://yt.be/p", crate::core::ytclient::analyze_args(), 101, 200);
        let joined = argv.join(" ");
        assert!(joined.contains("--playlist-start 101"), "بداية الدفعة: {joined}");
        assert!(joined.contains("--playlist-end 200"), "نهاية الدفعة: {joined}");
        // الافتراضي يبقى الدفعة الأولى كما كانت
        let first = analyze_args_with("https://yt.be/p", crate::core::ytclient::analyze_args());
        assert!(first.join(" ").contains("--playlist-start 1"));
        assert!(first.join(" ").contains("--playlist-end 100"));
    }

    #[test]
    fn clip_args_never_expand_a_playlist() {
        let argv = clip_args_with("https://youtu.be/x", crate::core::ytclient::analyze_args());
        let joined = argv.join(" ");
        assert!(joined.starts_with("-J "), "{joined}");
        assert!(joined.contains("--no-playlist"), "مقطع واحد فقط: {joined}");
        assert!(!joined.contains("--yes-playlist"), "لا توسيع قائمة: {joined}");
        assert!(!joined.contains("--flat-playlist"), "الصيغ مطلوبة: {joined}");
        assert!(
            joined.contains("youtube:player_client=tv_embedded"),
            "عميل الجودات الكاملة: {joined}"
        );
        assert_eq!(argv.last().map(String::as_str), Some("https://youtu.be/x"));
    }

    #[test]
    fn fallback_args_use_the_proven_stream_client() {
        let argv = analyze_args_with("https://youtu.be/x", crate::core::ytclient::args());
        assert!(
            argv.join(" ").contains("youtube:player_client=android,web_embedded"),
            "العميل الاحتياطي مجرَّب للمعاينة"
        );
    }

    #[test]
    fn base64_matches_known_vectors() {
        assert_eq!(base64_encode(b""), "");
        assert_eq!(base64_encode(b"f"), "Zg==");
        assert_eq!(base64_encode(b"fo"), "Zm8=");
        assert_eq!(base64_encode(b"foo"), "Zm9v");
        assert_eq!(base64_encode(b"foobar"), "Zm9vYmFy");
        assert_eq!(base64_encode(&[0xFF, 0xD8, 0xFF]), "/9j/", "صدارة JPEG");
        assert_eq!(base64_encode(&[0x89]), "iQ==");
    }

    #[test]
    fn data_url_uses_content_type_with_jpeg_fallback() {
        assert_eq!(
            thumbnail_data_url("image/jpeg", &[0xFF, 0xD8, 0xFF]),
            "data:image/jpeg;base64,/9j/"
        );
        assert_eq!(thumbnail_data_url("", &[0x89]), "data:image/jpeg;base64,iQ==");
        assert_eq!(
            thumbnail_data_url("image/png; charset=binary", &[0x89]),
            "data:image/png;base64,iQ=="
        );
    }
}
