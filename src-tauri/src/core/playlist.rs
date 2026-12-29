//! قائمة التشغيل المشتركة — ملف JSON واحد تقرأه وتكتبه نافذة الاختيار
//! والرئيسية معاً (طلب المالك 2026-11-21: إضافة المقاطع من الروابط الملصقة
//! بزر واحد أمام كل مقطع، مع خلط الأونلاين والملفات المحلية).
//! ⚠️ نقي من tauri: التخزين والمنطق هنا، والترجمة في commands/playlist.rs.

use serde::{Deserialize, Serialize};
use std::path::Path;

/// مقطع في القائمة: `online` يُشغَّل بالبثّ من رابطه، و`local` من ملف على القرص.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Track {
    pub key: String,
    /// "online" | "local"
    pub kind: String,
    pub path: Option<String>,
    pub url: Option<String>,
    pub name: String,
    pub dur: Option<f64>,
    /// مصغّر الفيديو (data-URL أو رابط المصدر) — يظهر على قرص المشغّل.
    pub thumb: Option<String>,
}

/// مفتاح الهوية: مسار محلي بلا حساسية لحالة الأحرف (Windows)، ورابط Online كما هو
/// (معرّفات يوتيوب حسّاسة لحالة الأحرف فلا تُحوَّل لصغير).
pub fn make_key(kind: &str, value: &str) -> String {
    let v = value.trim();
    if kind == "local" {
        format!("local:{}", v.to_lowercase())
    } else {
        format!("online:{v}")
    }
}

/// هوية الرابط المتشابهة: يوتيوب يُختصر إلى مُعرِّف الفيديو وحده فتتشابه
/// `youtu.be/ID` و`watch?v=ID&list=…` و`shorts/ID`؛ وسواه يبقى كما هو (بعض
/// المواقع تحمل المعرّف في المعاملات فلا تُقصّ).
pub fn canonical(value: &str) -> String {
    let v = value.trim();
    let low = v.to_ascii_lowercase();
    let cut = low.find(['?', '#']).unwrap_or(low.len());
    let path = &low[..cut];
    // موضع بداية المعرّف: youtu.be أو youtube.com (watch / shorts / embed / live)
    let at = if let Some(i) = path.find("youtu.be/") {
        Some(i + 9)
    } else if path.contains("youtube.com/") || path.contains("youtube-nocookie.com/") {
        low.match_indices("v=")
            .find(|(i, _)| {
                let before = *i as i64 - 1;
                *i == 0 || before < 0 || matches!(low.as_bytes()[before as usize], b'?' | b'&')
            })
            .map(|(i, _)| i + 2)
            .or_else(|| {
                ["shorts/", "embed/", "live/", "v/"]
                    .iter()
                    .find_map(|p| path.find(p).map(|i| i + p.len()))
            })
    } else {
        None
    };
    if let Some(start) = at {
        let id = &v[start..];
        let end = id
            .find(|c: char| !(c.is_ascii_alphanumeric() || c == '_' || c == '-'))
            .unwrap_or(id.len());
        if end == 11 {
            return format!("https://youtu.be/{}", &id[..end]);
        }
    }
    v.to_string()
}

/// توحيد المقطع القادم من الواجهة: المفتاح يُحسب دائماً من المصدر لا من العميل.
pub fn normalize(mut track: Track) -> Option<Track> {
    let value = if track.kind == "local" {
        track.path.clone()?
    } else {
        track.kind = "online".to_string();
        track.url.clone()?
    };
    if value.trim().is_empty() {
        return None;
    }
    // الهوية من الشكل الموحّد: رابط القائمة نفسه بصيغة أخرى لا يعود مقطعاً ثانياً
    let identity = if track.kind == "local" {
        value.clone()
    } else {
        canonical(&value)
    };
    track.key = make_key(&track.kind, &identity);
    track.name = track.name.trim().to_string();
    if track.name.is_empty() {
        track.name = value;
    }
    Some(track)
}

/// تبديل عضوية: موجود ⇒ يُحذف (`false`)، غير موجود ⇒ يُضاف (`true`).
pub fn toggle(list: &mut Vec<Track>, track: Track) -> bool {
    let Some(t) = normalize(track) else {
        return false;
    };
    if let Some(i) = list.iter().position(|x| x.key == t.key) {
        list.remove(i);
        false
    } else {
        list.push(t);
        true
    }
}

/// إضافة بلا تبديل (دفعة ملفات محلية) — الموجود يُترك كما هو. يعيد عدد المضاف.
pub fn add_all(list: &mut Vec<Track>, tracks: Vec<Track>) -> usize {
    let mut added = 0;
    for track in tracks {
        let Some(t) = normalize(track) else { continue };
        if list.iter().any(|x| x.key == t.key) {
            continue;
        }
        list.push(t);
        added += 1;
    }
    added
}

/// حذف بمفتاح — `true` إن حُذف شيء.
pub fn remove(list: &mut Vec<Track>, key: &str) -> bool {
    let before = list.len();
    list.retain(|x| x.key != key);
    list.len() != before
}

/// تفريغ القائمة كاملة — يعيد ما حُذف.
pub fn clear(list: &mut Vec<Track>) -> usize {
    let n = list.len();
    list.clear();
    n
}

/// قراءة القائمة (ملف مفقود/تالف = فارغة، لا تعطُّل) — التكرارات المتشابهة
/// تُفلتر عند القراءة أيضاً (قائمة قديمة أُضيف فيها الرابط نفسه بصيغتين).
pub fn load(path: &Path) -> Vec<Track> {
    let Ok(text) = std::fs::read_to_string(path) else {
        return Vec::new();
    };
    match serde_json::from_str::<Vec<Track>>(&text) {
        Ok(list) => {
            let mut out: Vec<Track> = Vec::with_capacity(list.len());
            for t in list.into_iter().filter_map(normalize) {
                if !out.iter().any(|x| x.key == t.key) {
                    out.push(t);
                }
            }
            out
        }
        Err(_) => Vec::new(),
    }
}

/// كتابة القائمة كاملة (المجلد يُنشأ عند الحاجة).
pub fn save(path: &Path, list: &[Track]) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let text = serde_json::to_string_pretty(list).map_err(std::io::Error::other)?;
    std::fs::write(path, text)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn local(path: &str) -> Track {
        Track {
            key: String::new(),
            kind: "local".into(),
            path: Some(path.into()),
            url: None,
            name: "clip".into(),
            dur: None,
            thumb: None,
        }
    }

    fn online(url: &str) -> Track {
        Track {
            key: String::new(),
            kind: "online".into(),
            path: None,
            url: Some(url.into()),
            name: "video".into(),
            dur: Some(90.0),
            thumb: None,
        }
    }

    #[test]
    fn toggle_adds_then_removes_the_same_track() {
        let mut list = Vec::new();
        assert!(toggle(&mut list, online("https://youtu.be/abc")));
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].key, "online:https://youtu.be/abc");
        assert!(!toggle(&mut list, online("https://youtu.be/abc")));
        assert!(list.is_empty());
    }

    #[test]
    fn local_keys_are_case_insensitive_but_online_ids_are_not() {
        let mut list = Vec::new();
        toggle(&mut list, local("C:\\Videos\\A.mp4"));
        assert!(!toggle(&mut list, local("c:\\videos\\a.mp4")), "نفس الملف");
        assert!(list.is_empty());
        // مُعرِّف يوتيوب حسّاس لحالة الأحرف: رابطان مختلفان فعلاً
        toggle(&mut list, online("https://youtu.be/AbCdEf"));
        assert!(toggle(&mut list, online("https://youtu.be/abcdef")));
        assert_eq!(list.len(), 2);
    }

    #[test]
    fn add_all_skips_known_and_invalid_tracks() {
        let mut list = vec![normalize(online("https://youtu.be/one")).unwrap()];
        let mut bad = online("");
        bad.url = Some("   ".into());
        let added = add_all(
            &mut list,
            vec![
                online("https://youtu.be/one"),
                online("https://youtu.be/two"),
                bad,
            ],
        );
        assert_eq!(added, 1);
        assert_eq!(list.len(), 2);
    }

    #[test]
    fn similar_links_share_one_key() {
        let base = make_key("online", &canonical("https://youtu.be/AbCdEf12345"));
        for url in [
            "https://www.youtube.com/watch?v=AbCdEf12345&list=PL1&index=3",
            "https://music.youtube.com/watch?v=AbCdEf12345&si=x",
            "https://www.youtube.com/shorts/AbCdEf12345?feature=share",
            "  https://youtu.be/AbCdEf12345?t=42 ",
        ] {
            assert_eq!(make_key("online", &canonical(url)), base, "{url}");
        }
        assert_ne!(make_key("online", &canonical("https://youtu.be/AbCdEf12346")), base);
        // غير يوتيوب يبقى كما هو: المعرّف قد يكون في المعاملات
        assert_eq!(canonical("https://vimeo.com/123?x=1"), "https://vimeo.com/123?x=1");
    }

    #[test]
    fn add_all_skips_a_similar_link() {
        let mut list = Vec::new();
        assert_eq!(add_all(&mut list, vec![online("https://youtu.be/AbCdEf12345")]), 1);
        let same = online("https://www.youtube.com/watch?v=AbCdEf12345&list=PL2");
        assert_eq!(add_all(&mut list, vec![same]), 0, "نفس الفيديو بصيغة أخرى");
        assert_eq!(list.len(), 1);
        assert_eq!(clear(&mut list), 1);
        assert!(list.is_empty());
    }

    #[test]
    fn remove_reports_whether_anything_changed() {
        let mut list = vec![
            normalize(online("https://youtu.be/a")).unwrap(),
            normalize(local("D:\\m\\b.mp3")).unwrap(),
        ];
        assert!(remove(&mut list, &make_key("local", "d:\\m\\b.mp3")));
        assert_eq!(list.len(), 1);
        assert!(!remove(&mut list, "online:missing"));
    }

    #[test]
    fn store_roundtrips_and_survives_a_corrupt_file() {
        let dir = std::env::temp_dir().join(format!(
            "du-playlist-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let path = dir.join("playlist.json");
        assert!(load(&path).is_empty(), "ملف مفقود = فارغة");
        let list = vec![
            normalize(online("https://youtu.be/x")).unwrap(),
            normalize(local("E:\\m\\c.mp4")).unwrap(),
        ];
        save(&path, &list).unwrap();
        assert_eq!(load(&path), list);
        std::fs::write(&path, "{not json").unwrap();
        assert!(load(&path).is_empty(), "تالف = فارغة");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
