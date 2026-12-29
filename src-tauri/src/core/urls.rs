//! تطبيع الروابط — منطق نقي مشترك (كشف تكرار الطابور في المقام الأول).
//! ⚠️ بلا tauri وبلا شبكة: دوال سلسلة محضة تُختبر مباشرةً.

/// تطبيع الرابط لكشف التكرار: يزيل المُعرِّفات التتبُّعية والـ fragment،
/// ويضبط الحالة على المضيف فقط (المسار يبقى مهماً حالياً).
pub fn normalize_url(raw: &str) -> String {
    let trimmed = raw.trim();
    // إزالة الـ fragment (#...)
    let without_frag = match trimmed.find('#') {
        Some(i) => &trimmed[..i],
        None => trimmed,
    };
    // فصل المُضيف عن المسار/الاستعلام لضبط حالة المضيف فقط
    let scheme_end = without_frag.find("://").map(|i| i + 3).unwrap_or(0);
    let host_end = without_frag[scheme_end..]
        .find('/')
        .map(|i| scheme_end + i)
        .unwrap_or(without_frag.len());
    let mut out = String::with_capacity(without_frag.len());
    out.push_str(&without_frag[..scheme_end].to_ascii_lowercase());
    out.push_str(&without_frag[scheme_end..host_end].to_ascii_lowercase());
    let rest = &without_frag[host_end..];
    // فلترة مفاتيح الاستعلام التتبُّعية
    match rest.find('?') {
        None => out.push_str(rest),
        Some(q) => {
            out.push_str(&rest[..q]);
            let mut kept: Vec<&str> = Vec::new();
            for pair in rest[q + 1..].split('&') {
                if pair.is_empty() {
                    continue;
                }
                let key = pair.split('=').next().unwrap_or("").to_ascii_lowercase();
                let tracking = key.starts_with("utm_")
                    || matches!(
                        key.as_str(),
                        "si" | "fbclid" | "gclid" | "ref" | "feature" | "app" | "pp"
                    );
                if !tracking {
                    kept.push(pair);
                }
            }
            if !kept.is_empty() {
                out.push('?');
                out.push_str(&kept.join("&"));
            }
        }
    }
    // الشريط الجذري الموحّد: لا شريط أخير (example.com/ == example.com)
    while out.ends_with('/') {
        out.pop();
    }
    out
}

/// مُعرِّف قائمة يوتيوب في الرابط (`watch?…&list=…`) — وجوده يعني أن المطلوب
/// القائمة كلها لا المقطع وحده. يُستعمل لتحقيق تعداد المزيج (RD) الذي قد يعيده
/// yt-dlp فيديو واحداً بلا قائمة (قياس 2026-11-23: 3 من 5 محاولات).
pub fn youtube_list_id(raw: &str) -> Option<String> {
    let lower = raw.to_ascii_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://")) {
        return None;
    }
    let host = lower
        .split_once("://")?
        .1
        .split(['/', '?', '#'])
        .next()
        .unwrap_or("");
    if !(host == "youtube.com"
        || host.ends_with(".youtube.com")
        || host == "youtu.be"
        || host.ends_with(".youtu.be"))
    {
        return None;
    }
    let query = raw.split_once('?')?.1;
    let query = query.split('#').next().unwrap_or(query);
    for pair in query.split('&') {
        let Some((key, value)) = pair.split_once('=') else {
            continue;
        };
        if key.eq_ignore_ascii_case("list") {
            let id = value.trim();
            if !id.is_empty() {
                return Some(id.to_string());
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_strips_tracking_and_fragment() {
        assert_eq!(
            normalize_url("https://YouTube.com/watch?v=abc&utm_source=x&si=YT#t=10"),
            "https://youtube.com/watch?v=abc"
        );
        assert_eq!(normalize_url("https://example.com/"), "https://example.com");
        // مسار حساس لحالة الأحرف يبقى كما هو
        assert_eq!(
            normalize_url("https://ex.Com/Path?Page=1"),
            "https://ex.com/Path?Page=1"
        );
    }

    #[test]
    fn youtube_list_id_reads_only_youtube_list_params() {
        assert_eq!(
            youtube_list_id("https://www.youtube.com/watch?v=abc&list=RDMMmldc&start_radio=1"),
            Some("RDMMmldc".into())
        );
        assert_eq!(
            youtube_list_id("https://youtu.be/abc?list=PL1&index=2").as_deref(),
            Some("PL1")
        );
        assert_eq!(youtube_list_id("https://www.youtube.com/watch?v=abc"), None);
        assert_eq!(youtube_list_id("https://vimeo.com/1?list=PL1"), None);
        assert_eq!(youtube_list_id("https://youtube.com/watch?v=a&list="), None);
        assert_eq!(youtube_list_id("not a url"), None);
    }

    #[test]
    fn normalize_keeps_empty_and_root_inputs_stable() {
        assert_eq!(normalize_url("   "), "");
        assert_eq!(normalize_url("https://e.com/a?utm_medium=x&b=2"), "https://e.com/a?b=2");
        // بلا مفاتيح محفوظة يُحذف علامة الاستفهام وحدها
        assert_eq!(normalize_url("https://e.com/a?si=1"), "https://e.com/a");
    }
}
