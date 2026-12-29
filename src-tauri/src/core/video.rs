//! نماذج الفيديو وتحليل مخرجات `yt-dlp -J` — مصدر مشترك:
//! يستعمله `core::analyze` (تحليل الرابط) و`extractors::steam` (بطاقات الألعاب)،
//! فلا يبقى ملف واحد يحمل النماذج والتشغيل معاً (حدّ الأسطر §3).

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// خيار يعرضه المستخدم: مدمج (فيديو) أو صوت فقط — الاختيار يعيد `selector` لـ yt-dlp.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Choice {
    pub id: String,
    /// "video" | "audio"
    pub kind: String,
    pub height: Option<u64>,
    pub selector: String,
    /// هل توجد صيغة بهذا الارتفاع في هذا الفيديو؟ (الواجهة: أخضر = متاح،
    /// رمادي = غير مكتشف فلا يُنقر — طلب المالك 2026-10-30).
    pub available: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VideoMeta {
    pub title: String,
    pub thumbnail: Option<String>,
    /// بالثواني كما في JSON؛ التنسيق (mm:ss) مسؤولية الواجهة.
    pub duration_secs: Option<f64>,
    pub webpage_url: Option<String>,
    pub extractor: Option<String>,
    pub choices: Vec<Choice>,
    /// "video" | "playlist" — القائمة تعرض عناصرها للاختيار الفردي/الجماعي.
    pub kind: String,
    /// عناصر قائمة التشغيل (فارغة للفيديو الواحد).
    pub entries: Vec<PlaylistEntry>,
    /// العدد الكلي في القائمة (قد يزيد عن `entries` عند التقسيط).
    pub playlist_count: u64,
    /// لغات الترجمة المتوفرة (من حقل `subtitles`) — تظهر كخيار في نافذة الاختيار فقط.
    #[serde(default)]
    pub subtitles: Vec<String>,
    /// هل `choices` ارتفاعات حقيقية معلَنة (صيغ/مانيفست) لا سلّم مصطنع؟
    /// نافذة الاختيار تعرض على المالك **الجودات الحقيقية فقط**: قائمة مسطّحة
    /// أو صفحة بلا ارتفاعات معلنة تُعرض فيها «الأفضل» + «صوت فقط» حتى تُقرأ
    /// جودات المقطع فعلاً — لا 4K/8K وهميتان (شكوى المالك 2026-11-27).
    #[serde(default)]
    pub choices_real: bool,
}

/// عنصر قائمة تشغيل (سطر مسطّح من `--flat-playlist`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PlaylistEntry {
    pub id: String,
    pub title: String,
    /// رابط http صالح — العناصر بلا رابط صالح تُستبعد.
    pub url: String,
    pub duration_secs: Option<f64>,
    /// مصغّر العنصر إن وُجد — يُعرض كـ poster في المشغّل (يتغيّر مع كل نقرة).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thumb: Option<String>,
}

/// سلّم الجودات القياسي (8K ← 144p) — يُعرض كاملاً في **قوائم التشغيل** فقط
/// (العناصر مسطّحة بلا صيغ، فكل ارتفاع صالح لمقطع ما). الفيديو الواحد يعرض
/// الارتفاعات المكتشفة في صيغه فقط (طلب المالك 2026-11-10).
const LADDER: [u64; 9] = [4320, 2160, 1440, 1080, 720, 480, 360, 240, 144];

/// خيار أفضل جودة (يُحلَّل عند التنفيذ إلى ما توفّره الصيغ).
fn best_choice() -> Choice {
    Choice {
        id: "best".into(),
        kind: "video".into(),
        height: None,
        selector: "bv*+ba/b".into(),
        available: true,
    }
}

/// خيار الصوت فقط (متاح دوماً — لكل فيديو مسار صوت).
fn audio_choice() -> Choice {
    Choice {
        id: "audio".into(),
        kind: "audio".into(),
        height: None,
        selector: "bestaudio/best".into(),
        available: true,
    }
}

/// خيار ارتفاع محدّد: يُقيَّد بـ`height<=H` فيختار yt-dlp أفضل ما هو ≤ H.
fn height_choice(h: u64, available: bool) -> Choice {
    Choice {
        id: format!("p{h}"),
        kind: "video".into(),
        height: Some(h),
        selector: format!("bestvideo[height<={h}]+bestaudio/best[height<={h}]"),
        available,
    }
}

/// الارتفاعات المكتشفة فعلاً من حقل `formats` (فيديو فقط، بلا تكرار).
fn discovered_heights(v: &Value) -> Vec<u64> {
    let mut heights: Vec<u64> = v["formats"]
        .as_array()
        .map(|formats| {
            formats
                .iter()
                .filter(|f| {
                    f["vcodec"].as_str().map_or(false, |c| c != "none")
                        && f["height"].as_u64().is_some()
                })
                .filter_map(|f| f["height"].as_u64())
                .collect()
        })
        .unwrap_or_default();
    heights.sort_unstable();
    heights.dedup();
    heights
}

/// بناء قائمة الخيارات من حقل `formats` في JSON: **المكتشف فقط** مرتّباً
/// تنازلياً مع «الأفضل» و«الصوت فقط» — الارتفاعات الغائبة تُخفى ولا تُعرض
/// رمادية معطّلة (طلب المالك 2026-11-10).
pub fn build_choices(v: &Value) -> Vec<Choice> {
    let mut heights = discovered_heights(v); // تصاعدي بلا تكرار
    heights.reverse(); // تنازلياً للعرض (الأعلى أوّلاً)
    let mut choices = vec![best_choice()];
    choices.extend(heights.into_iter().map(|h| height_choice(h, true)));
    choices.push(audio_choice());
    choices
}

/// خيارات من ارتفاعات مكتشفة فعلاً (تنازلياً، بلا تكرار) — تُستعمل حين تأتي
/// الارتفاعات من مصدر غير JSON يوتيوب (مانيفست Steam مثلاً) فلا تُعرض جودة
/// غير موجودة (شكوى المالك 2026-11-27: ستيم أظهر 4K والمتاح 1080p).
pub fn build_choices_for(heights: &[u64]) -> Vec<Choice> {
    let mut sorted: Vec<u64> = heights.iter().copied().filter(|h| *h > 0).collect();
    sorted.sort_unstable_by(|a, b| b.cmp(a));
    sorted.dedup();
    let mut choices = vec![best_choice()];
    choices.extend(sorted.into_iter().map(|h| height_choice(h, true)));
    choices.push(audio_choice());
    choices
}

/// خيارات قائمة التشغيل: سلّم كامل **متاح** — العناصر مسطّحة بلا صيغ معلومة،
/// ومعيار `height<=H` يختار لكل مقطع أفضل ما يوازره (لا جودة وهمية مفقودة).
pub fn build_playlist_choices() -> Vec<Choice> {
    let mut choices = vec![best_choice()];
    choices.extend(LADDER.iter().copied().map(|h| height_choice(h, true)));
    choices.push(audio_choice());
    choices
}

/// تفسير مخرجات `-J` (سطر JSON واحد) إلى الميتاداتا + الخيارات.
/// يميّز قائمة التشغيل (`_type: playlist` أو حقل `entries`) عن الفيديو الواحد.
pub fn parse_dump_json(raw: &str) -> Result<VideoMeta, String> {
    let v: Value =
        serde_json::from_str(raw.trim()).map_err(|e| format!("invalid metadata json: {e}"))?;
    let title = v["title"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .ok_or("metadata has no title")?
        .to_string();

    let is_playlist = v["_type"].as_str() == Some("playlist")
        || v.get("entries").and_then(Value::as_array).is_some();
    if is_playlist {
        let entries = parse_entries(&v);
        let playlist_count = v["playlist_count"].as_u64().unwrap_or(entries.len() as u64);
        let thumbnail = v["thumbnail"].as_str().map(str::to_string).or_else(|| {
            v["thumbnails"][0]["url"].as_str().map(str::to_string)
        });
        return Ok(VideoMeta {
            title,
            thumbnail,
            duration_secs: v["duration"].as_f64(),
            webpage_url: v["webpage_url"].as_str().map(str::to_string),
            extractor: v["extractor"]
                .as_str()
                .or_else(|| v["extractor_key"].as_str())
                .map(str::to_string),
            choices: build_playlist_choices(),
            kind: "playlist".into(),
            entries,
            playlist_count,
            subtitles: Vec::new(),
            // التحليل المسطّح لا يحمل صيغاً ← السلّم المعروض مصطنع
            choices_real: false,
        });
    }
    Ok(VideoMeta {
        title,
        thumbnail: v["thumbnail"].as_str().map(str::to_string),
        duration_secs: v["duration"].as_f64(),
        webpage_url: v["webpage_url"].as_str().map(str::to_string),
        extractor: v["extractor"].as_str().map(str::to_string),
        choices: build_choices(&v),
        kind: "video".into(),
        entries: Vec::new(),
        playlist_count: 1,
        subtitles: subtitle_langs(&v),
        // ارتفاعات مقروءة من `formats` — حقيقية
        choices_real: true,
    })
}

/// لغات الترجمة من كائن `subtitles`: مفاتيح مرتبة بلا تكرار (قائمة فارغة = لا ترجمة).
fn subtitle_langs(v: &Value) -> Vec<String> {
    let mut langs: Vec<String> = v["subtitles"]
        .as_object()
        .map(|o| o.keys().cloned().filter(|k| !k.is_empty()).collect())
        .unwrap_or_default();
    langs.sort();
    langs.dedup();
    langs
}

/// عناصر مسطّحة: العنوان + الرابط الصالح + المدة إن وُجدت (null placeholders تُستبعد).
///
/// روابط مكرّرة تُدمج في عنصر واحد: اختيار المقاطع مفتاحه الرابط، فقائمة يعيدها
/// yt-dlp بعناصر **كلها بنفس رابط الصفحة** (صفحة Steam مثالاً) كانت تجعل كل
/// الصفوف تبدو محدّدة وتحمّل القائمة كاملة (شكوى المالك 2026-11-27).
fn parse_entries(v: &Value) -> Vec<PlaylistEntry> {
    v["entries"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|e| {
                    let http = |s: Option<&str>| {
                        s.map(str::to_string)
                            .filter(|u| u.starts_with("http://") || u.starts_with("https://"))
                    };
                    let url =
                        http(e["webpage_url"].as_str()).or_else(|| http(e["url"].as_str()))?;
                    let id = e["id"].as_str().unwrap_or("").to_string();
                    let title = e["title"]
                        .as_str()
                        .filter(|s| !s.trim().is_empty())
                        .map(str::to_string)
                        .unwrap_or_else(|| id.clone());
                    let thumb = e["thumbnail"]
                        .as_str()
                        .map(str::to_string)
                        .or_else(|| e["thumbnails"][0]["url"].as_str().map(str::to_string));
                    Some(PlaylistEntry {
                        id,
                        title,
                        url,
                        duration_secs: e["duration"].as_f64(),
                        thumb,
                    })
                })
                .fold(Vec::new(), |mut out: Vec<PlaylistEntry>, entry| {
                    if !out.iter().any(|x| x.url == entry.url) {
                        out.push(entry);
                    }
                    out
                })
        })
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_discovered_heights_are_offered_for_a_video() {
        let v = json!({
            "formats": [
                {"height": 720, "vcodec": "avc1"},
                {"height": 1080, "vcodec": "avc1"},
                {"height": 1080, "vcodec": "avc1"},
                {"height": 360, "vcodec": "none"},
                {"height": 1440, "vcodec": "vp9"},
            ]
        });
        let choices = build_choices(&v);
        assert_eq!(choices[0].id, "best");
        assert_eq!(choices.last().unwrap().kind, "audio");
        let ids: Vec<&str> = choices.iter().map(|c| c.id.as_str()).collect();
        assert_eq!(
            ids,
            vec!["best", "p1440", "p1080", "p720", "audio"],
            "المكتشف فقط تنازلياً — لا صفوف رمادية معطّلة"
        );
        assert!(
            choices.iter().all(|c| c.available),
            "كل ما يُعرض قابل للنقر"
        );
        assert!(choices
            .iter()
            .all(|c| !c.selector.is_empty() && !c.id.is_empty()));
    }

    #[test]
    fn audio_only_metadata_offers_only_best_and_audio() {
        let v = json!({ "formats": [{"vcodec": "none", "acodec": "opus", "height": null}] });
        let choices = build_choices(&v);
        assert_eq!(choices.len(), 2, "أفضل + صوت فقط (لا ارتفاع مكتشف)");
        assert_eq!(choices[0].id, "best");
        assert_eq!(choices.last().unwrap().id, "audio");
        assert!(choices.iter().all(|c| c.available));
    }

    #[test]
    fn explicit_heights_become_the_only_video_choices() {
        let choices = build_choices_for(&[720, 1080, 360, 1080]);
        let ids: Vec<&str> = choices.iter().map(|c| c.id.as_str()).collect();
        assert_eq!(ids, vec!["best", "p1080", "p720", "p360", "audio"]);
        assert!(choices.iter().all(|c| c.available));
        assert_eq!(
            build_choices_for(&[]).len(),
            2,
            "بلا ارتفاعات = أفضل + صوت"
        );
        assert_eq!(build_choices_for(&[0, 0]).len(), 2, "صفر ليس ارتفاعاً");
    }

    #[test]
    fn playlist_ladder_is_fully_available_for_flat_entries() {
        let choices = build_playlist_choices();
        assert_eq!(choices.len(), 11);
        assert!(choices.iter().all(|c| c.available), "قائمة مسطّحة = كل الجودات صالحة");
        assert_eq!(choices[1].id, "p4320");
        assert_eq!(choices[10].id, "audio");
    }

    #[test]
    fn parses_real_shaped_dump_json() {
        let raw = r#"{"id":"dQw4w9WgXcQ","title":"Rick Astley","thumbnail":"https://x/t.jpg","duration":213.0,"webpage_url":"https://youtu.be/x","extractor":"youtube","formats":[{"format_id":"22","height":720,"vcodec":"avc1","acodec":"mp4a"},{"format_id":"140","height":null,"vcodec":"none","acodec":"mp4a"}]}"#;
        let meta = parse_dump_json(raw).expect("parse");
        assert_eq!(meta.kind, "video");
        assert!(meta.entries.is_empty());
        assert_eq!(meta.playlist_count, 1);
        assert_eq!(meta.title, "Rick Astley");
        assert_eq!(meta.duration_secs, Some(213.0));
        assert_eq!(meta.thumbnail.as_deref(), Some("https://x/t.jpg"));
        assert_eq!(meta.choices[0].id, "best");
        assert_eq!(meta.choices.last().unwrap().kind, "audio");
        assert!(meta.subtitles.is_empty(), "بلا حقل subtitles = خيار مطفأ");
    }

    #[test]
    fn subtitle_langs_are_sorted_and_deduped() {
        let v = serde_json::json!({
            "title": "x",
            "subtitles": { "ar": [], "en": [], "fr": [], "en": [] }
        });
        assert_eq!(subtitle_langs(&v), vec!["ar".to_string(), "en".to_string(), "fr".to_string()]);
        assert!(subtitle_langs(&serde_json::json!({ "title": "x" })).is_empty());
    }

    #[test]
    fn missing_title_is_an_explicit_error() {
        assert!(parse_dump_json(r#"{"id":"x"}"#).is_err());
        assert!(parse_dump_json("not json").is_err());
    }

    #[test]
    fn parses_flat_playlist_and_keeps_only_entries_with_http_url() {
        let raw = r#"{"_type":"playlist","id":"PL1","title":"My List","extractor":"youtube:playlist","webpage_url":"https://www.youtube.com/playlist?list=PL1","playlist_count":4,"entries":[{"_type":"url","id":"a1","title":"First","url":"https://www.youtube.com/watch?v=a1","duration":10.0},{"_type":"url","id":"a2","title":"Second","url":"https://www.youtube.com/watch?v=a2"},{"id":"bad","url":"not-a-url"},null]}"#;
        let meta = parse_dump_json(raw).expect("playlist parse");
        assert_eq!(meta.kind, "playlist");
        assert_eq!(meta.entries.len(), 2, "بلا رابط صالح أو null تُستبعد");
        assert_eq!(meta.playlist_count, 4, "العدّ الكلي من playlist_count");
        assert_eq!(meta.entries[0].title, "First");
        assert_eq!(meta.entries[0].duration_secs, Some(10.0));
        assert_eq!(meta.entries[1].duration_secs, None);
        let ids: Vec<&str> = meta.choices.iter().map(|c| c.id.as_str()).collect();
        assert_eq!(
            ids,
            vec![
                "best", "p4320", "p2160", "p1440", "p1080", "p720", "p480", "p360",
                "p240", "p144", "audio"
            ],
            "قائمة التشغيل تعرض السلّم كاملاً"
        );
    }

    #[test]
    fn duplicate_entry_urls_collapse_to_one_row() {
        let raw = r#"{"_type":"playlist","title":"Steam","playlist_count":3,"entries":[
            {"id":"a","title":"v1","webpage_url":"https://store.steampowered.com/app/1/"},
            {"id":"b","title":"v2","webpage_url":"https://store.steampowered.com/app/1/"},
            {"id":"c","title":"v3","webpage_url":"https://store.steampowered.com/app/1/x"}]}"#;
        let meta = parse_dump_json(raw).expect("parse");
        assert_eq!(
            meta.entries.len(),
            2,
            "رابط متكرر = صف واحد (وإلا بدت المقاطع كلها محدّدة وتحمّلت كلها)"
        );
        assert_eq!(meta.entries[0].title, "v1", "الأول يُحتفظ به");
    }

    #[test]
    fn playlist_json_without_explicit_type_is_still_detected() {
        let raw = r#"{"title":"L","entries":[{"id":"x","title":"X","url":"https://e.com/watch?v=x"}]}"#;
        let meta = parse_dump_json(raw).expect("parse");
        assert_eq!(meta.kind, "playlist");
        assert_eq!(meta.playlist_count, 1, "يعتمد على العناصر عند غياب playlist_count");
    }
}
