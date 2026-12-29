//! قراءة مانيفستات Steam: المدّة والارتفاعات المتاحة فعلاً (DASH/HLS).
//! ⚠️ نقي — نصوص فقط، بلا شبكة (الجلب في `super::extract`).

/// مدة من ISO-8601 الصوتية: `PT1H2M3.5S` ← 3723.5 ثانية.
pub fn parse_iso_duration(raw: &str) -> Option<f64> {
    let body = raw.trim().strip_prefix("PT")?;
    let mut total = 0.0f64;
    let mut num = String::new();
    for c in body.chars() {
        if c.is_ascii_digit() || c == '.' {
            num.push(c);
            continue;
        }
        let v: f64 = num.parse().ok()?;
        match c {
            'H' => total += v * 3600.0,
            'M' => total += v * 60.0,
            'S' => total += v,
            _ => return None,
        }
        num.clear();
    }
    if !num.is_empty() || total <= 0.0 {
        return None;
    }
    Some(total)
}

/// مدة من مانيفست: DASH (‎mediaPresentationDuration‎) أو HLS (مجموع ‎#EXTINF‎).
pub fn duration_from_manifest(url: &str, body: &str) -> Option<f64> {
    if url.contains(".mpd") {
        const KEY: &str = "mediaPresentationDuration=\"";
        let i = body.find(KEY)?;
        let rest = &body[i + KEY.len()..];
        let end = rest.find('"')?;
        return parse_iso_duration(&rest[..end]);
    }
    if url.contains(".m3u8") {
        let mut total = 0.0f64;
        let mut found = false;
        for line in body.lines() {
            if let Some(v) = line.strip_prefix("#EXTINF:") {
                let num = v.split(',').next().unwrap_or("").trim();
                if let Ok(x) = num.parse::<f64>() {
                    total += x;
                    found = true;
                }
            }
        }
        return if found && total > 0.0 { Some(total) } else { None };
    }
    None
}

/// رقم من سمة `name="NNN"` داخل وسم واحد.
fn attr(chunk: &str, name: &str) -> Option<u64> {
    let key = format!("{name}=\"");
    let i = chunk.find(&key)?;
    let rest = &chunk[i + key.len()..];
    let end = rest.find('"')?;
    rest[..end].parse().ok()
}

/// الارتفاعات الموجودة فعلاً في المانيفست (تنازلياً، بلا تكرار).
///
/// شكوى المالك 2026-11-27: ستيم أظهر أعلى جودة 4K وصفحة Call of Duty فيها 1080p
/// فقط. السبب أن Steam لا يُعلن الارتفاعات في `appdetails` فكانت القائمة تعرض
/// سلّم الجودات الثابت كاملاً. المانيفست هو المصدر الصادق:
/// DASH: وسوم `<Representation>` ذات `mimeType="video/…"` فقط — مانيفست ستيم
/// يحمل أيضاً تمثيل صور مصغّرة بارتفاع 864 كان سيُقرأ كجودة.
/// HLS: `RESOLUTION=1920x1080` في سطور `#EXT-X-STREAM-INF`.
pub fn manifest_heights(url: &str, body: &str) -> Vec<u64> {
    let mut out: Vec<u64> = Vec::new();
    if url.contains(".mpd") {
        for part in body.split("<Representation").skip(1) {
            let tag = part.split('>').next().unwrap_or("");
            if !tag.contains("mimeType=\"video/") {
                continue;
            }
            if let Some(h) = attr(tag, "height") {
                out.push(h);
            }
        }
    } else if url.contains(".m3u8") {
        for line in body.lines() {
            if !line.trim_start().starts_with("#EXT-X-STREAM-INF") {
                continue;
            }
            let Some(i) = line.find("RESOLUTION=") else {
                continue;
            };
            let value = line[i + "RESOLUTION=".len()..]
                .split([',', ' ', '\r', '\t'])
                .next()
                .unwrap_or("");
            if let Some(h) = value.split(['x', 'X']).nth(1).and_then(|s| s.parse::<u64>().ok()) {
                out.push(h);
            }
        }
    }
    out.sort_unstable_by(|a, b| b.cmp(a));
    out.dedup();
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iso_and_manifest_durations() {
        assert_eq!(parse_iso_duration("PT1H2M3.5S"), Some(3723.5));
        assert_eq!(parse_iso_duration("PT45S"), Some(45.0));
        assert_eq!(parse_iso_duration("PT0S"), None, "صفر ليس مدّة");
        assert_eq!(parse_iso_duration("1H"), None, "بلا بادئة PT");
        assert_eq!(parse_iso_duration("PT1X"), None);

        let mpd = r#"<MPD mediaPresentationDuration="PT2M10S" minBufferTime="PT1S">"#;
        assert_eq!(
            duration_from_manifest("https://cdn/x.mpd", mpd),
            Some(130.0)
        );
        let m3u8 = "#EXTM3U\n#EXTINF:10.5,\nseg1.ts\n#EXTINF:4.5,\nseg2.ts\n";
        assert_eq!(
            duration_from_manifest("https://cdn/x.m3u8", m3u8),
            Some(15.0),
            "مجموع EXTINF"
        );
        assert_eq!(duration_from_manifest("https://cdn/x.mp4", "binary"), None);
        assert_eq!(
            duration_from_manifest("https://cdn/x.m3u8", "#EXTM3U\n"),
            None
        );
    }

    /// مانيفست حقيقي الشكل من Steam (Call of Duty): 1080/720/480/360 فيديو،
    /// صوت بلا ارتفاع، وتمثيل صور مصغّرة بارتفاع 864 يُستبعد.
    #[test]
    fn dash_heights_ignore_audio_and_thumbnail_representations() {
        let mpd = r#"<MPD mediaPresentationDuration="PT2M18.4S">
          <Representation id="0" mimeType="video/mp4" codecs="avc1.640029" bandwidth="5800000" width="1920" height="1080" sar="1:1">
          <Representation id="1" mimeType="video/mp4" codecs="avc1.640029" bandwidth="2600000" width="1280" height="720">
          <Representation id="2" mimeType="video/mp4" bandWidth="1400000" width="854" height="480">
          <Representation id="3" mimeType="video/mp4" bandwidth="1000000" width="640" height="360">
          <Representation id="4" mimeType="audio/mp4" codecs="mp4a.40.2" bandwidth="192000" audioSamplingRate="48000">
          <Representation id="dash_thumbnails" bandwidth="0" width="1280" height="864">
        </MPD>"#;
        assert_eq!(
            manifest_heights("https://cdn/x/dash_h264.mpd?t=1", mpd),
            vec![1080, 720, 480, 360],
            "لا 864 من الصور المصغّرة، لا 4K غير موجود"
        );
    }

    #[test]
    fn hls_master_lists_the_same_real_resolutions() {
        let m3u8 = "#EXTM3U\n\
#EXT-X-STREAM-INF:BANDWIDTH=5800000,CODECS=\"avc1.640029,mp4a.40.2\",RESOLUTION=1920x1080,FRAME-RATE=30,AUDIO=\"audio\"\n\
v0/index.m3u8\n\
#EXT-X-STREAM-INF:BANDWIDTH=2600000,RESOLUTION=1280x720\n\
v1/index.m3u8\n\
#EXT-X-STREAM-INF:BANDWIDTH=1400000,RESOLUTION=854x480\n\
v2/index.m3u8\n";
        assert_eq!(
            manifest_heights("https://cdn/x/hls_264_master.m3u8?t=1", m3u8),
            vec![1080, 720, 480]
        );
    }

    #[test]
    fn unknown_or_broken_manifests_yield_no_heights() {
        assert!(manifest_heights("https://cdn/x.mp4", "binary").is_empty());
        assert!(manifest_heights("https://cdn/x.mpd", "").is_empty());
        assert!(manifest_heights("https://cdn/x.m3u8", "#EXTM3U\n").is_empty());
        // ارتفاع مكرّر يُدمج مرة واحدة
        let mpd = r#"<Representation mimeType="video/mp4" height="720"><Representation mimeType="video/mp4" height="720">"#;
        assert_eq!(manifest_heights("https://cdn/x.mpd", mpd), vec![720]);
    }
}
