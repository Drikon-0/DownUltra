//! تحليل بيانات Steam — الأنواع والدوال الخالصة (لا شبكة، لا tauri).
//! كل اختبارات التحليل هنا؛ التنفيذ الشبكي في `super::extract`.

use crate::core::video::{build_choices_for, build_playlist_choices, PlaylistEntry, VideoMeta};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// أقصر مقطع مقبول بالثواني (سلوك البرنامج القديم: 5 ثوانٍ).
pub const MIN_DURATION: f64 = 5.0;
/// سقف المقاطع ليبقى التحليل سريعاً (مهلة المدة × عدد المقاطع).
pub const MAX_CLIPS: usize = 24;

/// بطاقة اللعبة من `appdetails` — تُعرض في نافذة الاختيار.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GameInfo {
    pub app_id: String,
    pub name: String,
    pub header_image: String,
    pub short_description: String,
    pub developer: String,
    pub publisher: String,
    pub release_date: String,
    pub genres: Vec<String>,
}

/// مقطع فيديو واحد على صفحة Steam.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SteamClip {
    pub title: String,
    /// الرابط القابل للتنزيل/المعاينة (mp4 مباشر مفضّل ثم DASH/HLS).
    pub url: String,
    /// مانيفست DASH/HLS لقراءة المدة فقط (لا علاقة له برابط التحميل).
    pub manifest: Option<String>,
    pub thumbnail: Option<String>,
    pub duration_secs: Option<f64>,
}

/// نتيجة الاستخراج الكاملة: البطاقة + الميتاداتا الجاهزة لنافذة الاختيار.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SteamExtract {
    pub game: GameInfo,
    pub meta: VideoMeta,
}

/// معرّف التطبيق من رابط المتجر: `/app/12345` ← `12345`.
pub fn extract_app_id(url: &str) -> Option<String> {
    let idx = url.find("/app/")?;
    let rest = &url[idx + "/app/".len()..];
    let end = rest
        .find(|c: char| !c.is_ascii_digit())
        .unwrap_or(rest.len());
    if end == 0 {
        return None;
    }
    Some(rest[..end].to_string())
}

/// رابط http صالح فقط (يمنع حقول `null`/مسارات نسبية).
fn http_str(v: &Value) -> Option<&str> {
    v.as_str()
        .filter(|s| s.starts_with("http://") || s.starts_with("https://"))
}

pub fn non_empty(s: &str) -> Option<String> {
    let t = s.trim();
    if t.is_empty() {
        None
    } else {
        Some(t.to_string())
    }
}

/// بطاقة اللعبة من JSON الواجهة — تفشل حين لا يُعيد Steam بيانات للتطبيق.
pub fn parse_game_info(api: &Value, app_id: &str) -> Option<GameInfo> {
    if api[app_id]["success"].as_bool() != Some(true) {
        return None;
    }
    let d = &api[app_id]["data"];
    let name = non_empty(d["name"].as_str()?)?;
    Some(GameInfo {
        app_id: app_id.to_string(),
        header_image: d["header_image"].as_str().unwrap_or("").into(),
        short_description: d["short_description"].as_str().unwrap_or("").into(),
        developer: d["developers"][0]
            .as_str()
            .unwrap_or("Unknown")
            .into(),
        publisher: d["publishers"][0]
            .as_str()
            .unwrap_or("Unknown")
            .into(),
        release_date: d["release_date"]["date"].as_str().unwrap_or("").into(),
        genres: d["genres"]
            .as_array()
            .map(|gs| {
                gs.iter()
                    .filter_map(|g| g["description"].as_str().map(str::to_string))
                    .collect()
            })
            .unwrap_or_default(),
        name,
    })
}

/// عنوان مقطع الصفحة الاحتياطي: اسم الملف المقروء إن أمكن، وإلا ترقيم قديم.
fn extra_title(url: &str, idx: usize) -> String {
    let file = url.rsplit('/').next().unwrap_or("");
    let stem = file.split(['?', '#']).next().unwrap_or("");
    let stem = stem.split('.').next().unwrap_or("").trim();
    // اسم هكش (md5 مثل) لا يعني شيئاً — ترقيم كما في البرنامج القديم
    let hash_like = stem.len() >= 16 && stem.chars().all(|c| c.is_ascii_hexdigit());
    if stem.chars().count() < 3 || hash_like {
        return format!("Extra video {idx}");
    }
    let mut pretty: String = stem.replace(['_', '-'], " ");
    // أول حرف كبير (السمات اللاتينية فقط — بقية النص كما هو)
    if let Some(first) = pretty.get(0..1) {
        pretty = format!("{}{}", first.to_uppercase(), &pretty[first.len()..]);
    }
    pretty
}

/// روابط مقاطع الوصف من HTML: بحث حرفي عن بادئات CDN Steam ثم قصّ حتى
/// اقتباس/مسافة (سلوك النسخة القديمة بلا تعبيرات نمطية).
pub fn extra_urls(html: &str) -> Vec<String> {
    const PREFIXES: [&str; 2] = [
        "https://shared.fastly.steamstatic.com/",
        "https://shared.akamai.steamstatic.com/",
    ];
    // نفس الملف يظهر بصيغتين (mp4/webm) وعلى مرآتين (fastly/akamai) ← مدخل واحد
    let mut picked: Vec<(String, String)> = Vec::new();
    for prefix in PREFIXES {
        let mut cursor = 0usize;
        while let Some(rel) = html[cursor..].find(prefix) {
            let begin = cursor + rel;
            let tail = &html[begin..];
            let end = tail
                .find(|c: char| c == '"' || c.is_whitespace())
                .unwrap_or(tail.len());
            cursor = begin + end.max(prefix.len());
            let clean: String = tail[..end].chars().filter(|c| *c != '\\').collect();
            if !clean.contains("/extras/")
                || !(clean.contains(".mp4") || clean.contains(".webm"))
            {
                continue;
            }
            let stem = extra_stem(&clean);
            let prefer_mp4 = clean.contains(".mp4");
            match picked.iter_mut().find(|(s, _)| *s == stem) {
                Some(slot) => {
                    if prefer_mp4 && !slot.1.contains(".mp4") {
                        slot.1 = clean;
                    }
                }
                None => picked.push((stem, clean)),
            }
        }
    }
    picked.into_iter().map(|(_, u)| u).collect()
}

/// جذر الملف (بلا امتداد ولا query) — للتفريق بين الملفات لا بين الروابط.
fn extra_stem(url: &str) -> String {
    let file = url.rsplit('/').next().unwrap_or("");
    let file = file.split(['?', '#']).next().unwrap_or("");
    file.split('.').next().unwrap_or(file).to_string()
}

/// جمع المقاطع: أفلام `appdetails` (الصيغة المباشرة مفضّلة للتشغيل) ثم مقاطع HTML.
pub fn collect_clips(api: &Value, html: &str, app_id: &str) -> Vec<SteamClip> {
    let mut out: Vec<SteamClip> = Vec::new();
    if let Some(movies) = api[app_id]["data"]["movies"].as_array() {
        for m in movies {
            // mp4 مباشر يُشغَّل في <video>؛ DASH/HLS بديله — والمانيفست للمدة
            let url = [
                http_str(&m["mp4"]["max"]),
                http_str(&m["dash_h264"]),
                http_str(&m["dash_av1"]),
                http_str(&m["hls_h264"]),
                http_str(&m["mp4"]["480"]),
            ]
            .into_iter()
            .flatten()
            .next();
            let Some(url) = url else { continue };
            if out.iter().any(|c| c.url == url) {
                continue;
            }
            let manifest = [
                http_str(&m["dash_h264"]),
                http_str(&m["dash_av1"]),
                http_str(&m["hls_h264"]),
            ]
            .into_iter()
            .flatten()
            .next()
            .map(str::to_string);
            let title = m["name"]
                .as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("Trailer")
                .to_string();
            out.push(SteamClip {
                title,
                url: url.to_string(),
                manifest,
                thumbnail: http_str(&m["thumbnail"]).map(str::to_string),
                duration_secs: None,
            });
        }
    }
    // مقاطع الوصف من HTML بديل فقط عند غياب الأفلام: روابط بأسماء هكش
    // بصيغتين مكرّرتين كانت تلوّث القائمة (طلب المالك 2026-10-27).
    if out.is_empty() {
        for (i, url) in extra_urls(html).into_iter().enumerate() {
            out.push(SteamClip {
                title: extra_title(&url, i + 1),
                url,
                manifest: None,
                thumbnail: None,
                duration_secs: None,
            });
        }
    }
    out
}

/// فلترة المقاطع القصيرة: المعروف أنه < 5 ثوانٍ يُرفض، وغير المعروف يبقى
/// (حذف محتوى صالح أسوأ من إبقاء مقطع بلا مدة).
pub fn filter_short(clips: Vec<SteamClip>) -> Vec<SteamClip> {
    clips
        .into_iter()
        .filter(|c| c.duration_secs.map_or(true, |d| d >= MIN_DURATION))
        .collect()
}

/// ميتاداتا نافذة الاختيار: قائمة مقاطع + جودات المانيفست الحقيقية + صورة اللعبة.
///
/// `heights` = الارتفاعات الموجودة فعلاً في مانيفستات المقاطع. كانت القائمة
/// تعرض سلّم الجودات الثابت (حتى 8K) لأن `appdetails` لا يُعلن ارتفاعاً، فبدت
/// صفحة فيها 1080p وكأنها 4K (شكوى المالك 2026-11-27). حين تفشل قراءة كل
/// المانيفستات نبقى على السلّم الكامل: إخفاء جودة موجود أسوأ من عرض جودة زائدة.
pub fn build_meta(
    game: &GameInfo,
    clips: &[SteamClip],
    heights: &[u64],
    store_url: &str,
) -> VideoMeta {
    let entries = clips
        .iter()
        .enumerate()
        .map(|(i, c)| PlaylistEntry {
            id: format!("steam-{i}"),
            title: c.title.clone(),
            url: c.url.clone(),
            duration_secs: c.duration_secs,
            thumb: c.thumbnail.clone(),
        })
        .collect::<Vec<_>>();
    let total = clips
        .iter()
        .filter_map(|c| c.duration_secs)
        .fold(0.0f64, |a, b| a + b);
    VideoMeta {
        title: game.name.clone(),
        thumbnail: non_empty(&game.header_image),
        duration_secs: if total > 0.0 { Some(total) } else { None },
        webpage_url: Some(store_url.to_string()),
        extractor: Some("steam".into()),
        choices:         if heights.is_empty() {
            build_playlist_choices()
        } else {
            build_choices_for(heights)
        },
        choices_real: !heights.is_empty(),
        kind: "playlist".into(),
        playlist_count: entries.len() as u64,
        entries,
        subtitles: Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const APP: &str = "123456";

    fn api_fixture() -> Value {
        json!({
            "123456": {
                "success": true,
                "data": {
                    "name": "Sample Game",
                    "header_image": "https://cdn.example/header.jpg",
                    "short_description": "A test game",
                    "developers": ["Dev Co"],
                    "publishers": ["Pub Co"],
                    "release_date": { "date": "1 Jan, 2026" },
                    "genres": [{"description": "Action"}],
                    "movies": [
                        {
                            "name": "Launch Trailer",
                            "thumbnail": "https://cdn.example/t1.jpg",
                            "dash_h264": "https://cdn.example/trailer.mpd",
                            "hls_h264": "https://cdn.example/trailer.m3u8",
                            "mp4": { "max": "https://cdn.example/trailer_max.mp4" }
                        },
                        { "name": "Broken", "thumbnail": "x" },
                        {
                            "name": "Second",
                            "mp4": { "480": "https://cdn.example/second_480.mp4" }
                        }
                    ]
                }
            }
        })
    }

    #[test]
    fn extracts_app_id_from_store_urls() {
        assert_eq!(
            extract_app_id("https://store.steampowered.com/app/123456/Sample/").as_deref(),
            Some("123456")
        );
        assert_eq!(
            extract_app_id("https://store.steampowered.com/app/7?l=arabic").as_deref(),
            Some("7")
        );
        assert_eq!(extract_app_id("https://store.steampowered.com/"), None);
        assert_eq!(extract_app_id("https://example.com/app/abc"), None);
    }

    #[test]
    fn parses_game_info_fields_and_requires_success() {
        let api = api_fixture();
        let g = parse_game_info(&api, APP).expect("game");
        assert_eq!(g.name, "Sample Game");
        assert_eq!(g.developer, "Dev Co");
        assert_eq!(g.publisher, "Pub Co");
        assert_eq!(g.release_date, "1 Jan, 2026");
        assert_eq!(g.genres, vec!["Action".to_string()]);
        assert_eq!(g.header_image, "https://cdn.example/header.jpg");

        let failed = json!({ "123456": { "success": false } });
        assert!(parse_game_info(&failed, APP).is_none(), "success=false يُرفض");
        assert!(parse_game_info(&api, "999999").is_none(), "معرّف غائب");
    }

    #[test]
    fn movies_prefer_direct_mp4_and_keep_dash_manifest_for_duration() {
        let api = api_fixture();
        let clips = collect_clips(&api, "", APP);
        assert_eq!(clips.len(), 2, "المقطع بلا صيغة صالحة يُستبعد");
        assert_eq!(clips[0].url, "https://cdn.example/trailer_max.mp4");
        assert_eq!(
            clips[0].manifest.as_deref(),
            Some("https://cdn.example/trailer.mpd"),
            "المانيفست يبقى لمدة المقطع"
        );
        assert_eq!(clips[0].title, "Launch Trailer");
        assert_eq!(
            clips[0].thumbnail.as_deref(),
            Some("https://cdn.example/t1.jpg")
        );
        assert_eq!(clips[1].url, "https://cdn.example/second_480.mp4");
        assert_eq!(clips[1].manifest, None);
    }

    #[test]
    fn extra_urls_are_cleaned_deduped_and_validated() {
        let html = r#"
          <video src="https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1/extras/game_play.mp4?t=1"></video>
          <source src="https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1/extras/game_play.mp4?t=1">
          <video src="https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1/extras/\/cut.webm">
          <video src="https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1/extras/notes.txt">
        "#;
        let urls = extra_urls(html);
        assert_eq!(urls.len(), 2, "تكرار واحد + ملف غير فيديو يُستبعد");
        assert_eq!(
            urls[0],
            "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1/extras/game_play.mp4?t=1"
        );
        assert!(!urls[1].contains('\\'), "الشرطة المائلة المهرَّبة تُزال");
        assert!(urls[1].ends_with("cut.webm"));
    }

    #[test]
    fn extras_are_a_fallback_only_and_hash_names_become_numbers() {
        let html = r#"
          <video src="https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1/extras/deadbeefdeadbeefdeadbeefdeadbeef.mp4">
        "#;
        let with_movies = collect_clips(&api_fixture(), html, APP);
        assert_eq!(with_movies.len(), 2, "الأفلام تكفي — بلا هكش الصفحة");

        let no_movies =
            json!({ "123456": { "success": true, "data": { "name": "X", "movies": [] } } });
        let fallback = collect_clips(&no_movies, html, APP);
        assert_eq!(fallback.len(), 1, "بديل عند غياب الأفلام");
        assert_eq!(
            fallback[0].title, "Extra video 1",
            "اسم هكش ← ترقيم مقروء"
        );
    }

    #[test]
    fn same_extra_file_in_two_formats_and_mirrors_yields_one_mp4() {
        let html = r#"
          <a href="https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/9/extras/abc123.webm">x</a>
          <a href="https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/9/extras/abc123.mp4">x</a>
          <a href="https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/9/extras/abc123.mp4">x</a>
        "#;
        let urls = extra_urls(html);
        assert_eq!(urls.len(), 1, "صيغتان + مرآتان = ملف واحد");
        assert!(urls[0].ends_with("abc123.mp4"), "mp4 مفضّل");
    }

    #[test]
    fn filter_keeps_unknown_duration_and_drops_short_known() {
        let mk = |d: Option<f64>| SteamClip {
            title: "t".into(),
            url: "https://cdn/x.mp4".into(),
            manifest: None,
            thumbnail: None,
            duration_secs: d,
        };
        let kept = filter_short(vec![mk(Some(5.0)), mk(Some(4.9)), mk(None)]);
        assert_eq!(kept.len(), 2, "5 ثوانٍ مقبول · 4.9 مرفوض · غير معروفة تبقى");
    }

    #[test]
    fn build_meta_makes_a_playlist_with_total_duration() {
        let api = api_fixture();
        let game = parse_game_info(&api, APP).unwrap();
        let mut clips = collect_clips(&api, "", APP);
        clips[0].duration_secs = Some(100.0);
        clips[1].duration_secs = Some(50.0);
        let meta = build_meta(
            &game,
            &clips,
            &[1080, 720, 480, 360],
            "https://store.steampowered.com/app/123456/",
        );
        assert_eq!(meta.kind, "playlist");
        assert_eq!(meta.playlist_count, 2);
        assert_eq!(meta.title, "Sample Game");
        assert_eq!(meta.duration_secs, Some(150.0), "مجموع المدد");
        assert_eq!(meta.extractor.as_deref(), Some("steam"));
        assert_eq!(meta.entries.len(), 2);
        assert_eq!(meta.entries[1].duration_secs, Some(50.0));
        let ids: Vec<&str> = meta.choices.iter().map(|c| c.id.as_str()).collect();
        assert_eq!(
            ids,
            vec!["best", "p1080", "p720", "p480", "p360", "audio"],
            "جودات المانيفست فقط — لا 4K في صفحة أعلاها 1080p"
        );
        assert!(
            meta.choices_real,
            "ارتفاعات المانيفست حقيقية فتُعرض فوراً في النافذة"
        );
        let blind = build_meta(&game, &clips, &[], "https://store.steampowered.com/app/1/");
        assert!(!blind.choices_real, "بلا مانيفست = سلّم مصطنع لا يُعرض");
        assert!(meta.choices.iter().all(|c| c.available));
        assert_eq!(
            meta.thumbnail.as_deref(),
            Some("https://cdn.example/header.jpg")
        );
    }
}
