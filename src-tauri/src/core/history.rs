//! سجل التحميلات (المرحلة 4): تخزين JSON بسيط + تصدير JSON/CSV.
//! ⚠️ نقي من tauri — مسار الملف تحدده طبقة الأوامر.

use serde::{Deserialize, Serialize};
use std::fs;
use std::io;
use std::path::Path;

/// قيد واحد في السجل.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HistoryEntry {
    /// معرّف ثابت داخل القيد (ليس تسلسلاً مشتركاً).
    pub id: u64,
    pub url: String,
    pub title: Option<String>,
    /// مصغّر الفيديو من الميتاداتا (data-URL أو رابط) — يُعرض في السجل بلا استخراج.
    #[serde(default)]
    pub thumb: Option<String>,
    /// ملف الوجهة عند النجاح.
    pub path: Option<String>,
    pub ok: bool,
    pub message: String,
    /// زمن الاكتمال (ثواني unix).
    pub at: u64,
}

/// قراءة السجل — ملف مفقود = سجل فارغ (أول تشغيل).
pub fn load(path: &Path) -> io::Result<Vec<HistoryEntry>> {
    match fs::read_to_string(path) {
        Ok(text) if text.trim().is_empty() => Ok(Vec::new()),
        Ok(text) => serde_json::from_str(&text)
            .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(e),
    }
}

/// إضافة قيد في رأس السجل (الأحدث أولاً) مع الحفاظ على البقية.
pub fn append(path: &Path, entry: HistoryEntry) -> io::Result<Vec<HistoryEntry>> {
    let mut entries = load(path)?;
    entries.insert(0, entry);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    write_all(path, &entries)?;
    Ok(entries)
}

/// كتابة كل القيود (يُستدعى أيضاً بعد المسح).
pub fn write_all(path: &Path, entries: &[HistoryEntry]) -> io::Result<()> {
    let json = serde_json::to_string_pretty(entries)
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
    fs::write(path, json)
}

/// تحديث مسار أحدث قيد لوظيفة تغيّر ملفها (ضغط webm ⇒ mp4 يُبدّل الامتداد).
/// لا شيء يُفعل إن لم يوجد القيد — السجل اختياري ولا يُفشل الضغط.
pub fn relink(path: &Path, id: u64, new_path: &str) -> io::Result<()> {
    let mut entries = load(path)?;
    let Some(entry) = entries.iter_mut().find(|e| e.id == id) else {
        return Ok(());
    };
    entry.path = Some(new_path.to_string());
    write_all(path, &entries)
}

/// مسح السجل كاملاً.
pub fn clear(path: &Path) -> io::Result<()> {
    write_all(path, &[])
}

/// تصدير JSON (مصفوفة مضغوطة).
pub fn export_json(entries: &[HistoryEntry]) -> String {
    serde_json::to_string(entries).unwrap_or_else(|_| "[]".to_string())
}

/// اقتباس حقل CSV وفق RFC 4180 (عبارات محاطة عند الحاجة وتضاعف علامات الاقتباس).
fn csv_field(raw: &str) -> String {
    if raw.contains(',') || raw.contains('"') || raw.contains('\n') || raw.contains('\r') {
        format!("\"{}\"", raw.replace('"', "\"\""))
    } else {
        raw.to_string()
    }
}

/// تصدير CSV بعناوين ثابتة — الصفوف بترتيب السجل (الأحدث أولاً).
pub fn export_csv(entries: &[HistoryEntry]) -> String {
    let mut out = String::from("id,at,url,title,path,ok,message\n");
    for e in entries {
        out.push_str(&csv_field(&e.id.to_string()));
        out.push(',');
        out.push_str(&csv_field(&e.at.to_string()));
        out.push(',');
        out.push_str(&csv_field(&e.url));
        out.push(',');
        out.push_str(&csv_field(e.title.as_deref().unwrap_or("")));
        out.push(',');
        out.push_str(&csv_field(e.path.as_deref().unwrap_or("")));
        out.push(',');
        out.push_str(if e.ok { "true" } else { "false" });
        out.push(',');
        out.push_str(&csv_field(&e.message));
        out.push('\n');
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn tmp_file(name: &str) -> std::path::PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!("du-hist-{name}-{nanos}.json"))
    }

    fn entry(id: u64, title: Option<&str>, ok: bool) -> HistoryEntry {
        HistoryEntry {
            id,
            url: format!("https://e.com/{id}"),
            title: title.map(str::to_string),
            thumb: None,
            path: if ok { Some(format!("/dl/f{id}.mp4")) } else { None },
            ok,
            message: if ok { "done".into() } else { "failed, \"x\"".into() },
            at: 1_700_000_000 + id,
        }
    }

    #[test]
    fn load_missing_file_is_empty_not_error() {
        let p = tmp_file("miss");
        assert!(load(&p).unwrap().is_empty());
    }

    #[test]
    fn append_keeps_newest_first_and_roundtrips() {
        let p = tmp_file("round");
        append(&p, entry(1, Some("a"), true)).unwrap();
        append(&p, entry(2, None, false)).unwrap();
        let got = load(&p).unwrap();
        assert_eq!(got.len(), 2);
        assert_eq!(got[0].id, 2, "الأحدث في الرأس");
        assert_eq!(got[1].id, 1);
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn relink_updates_only_the_newest_entry_of_that_job() {
        let p = tmp_file("relink");
        append(&p, entry(7, Some("old"), true)).unwrap();
        append(&p, entry(7, Some("new"), true)).unwrap();
        relink(&p, 7, "/dl/نفس الملف.mp4").unwrap();
        let got = load(&p).unwrap();
        assert_eq!(got[0].path.as_deref(), Some("/dl/نفس الملف.mp4"));
        assert_eq!(
            got[1].path.as_deref(),
            Some("/dl/f7.mp4"),
            "القيود الأقدم لا تُمسّ"
        );
        // معرّف غير موجود: لا خطأ ولا تغيير
        relink(&p, 99, "/dl/x.mp4").unwrap();
        assert_eq!(load(&p).unwrap().len(), 2);
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn clear_empties_store() {
        let p = tmp_file("clear");
        append(&p, entry(1, None, true)).unwrap();
        clear(&p).unwrap();
        assert!(load(&p).unwrap().is_empty());
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn export_json_is_valid_array() {
        let entries = vec![entry(1, Some("a"), true), entry(2, None, false)];
        let json = export_json(&entries);
        let parsed: Vec<HistoryEntry> = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed, entries);
    }

    #[test]
    fn export_csv_escapes_quotes_commas_and_newlines() {
        let mut e = entry(7, Some("Title, \"quoted\"\nline2"), true);
        e.url = "https://e.com/a,b".into();
        let csv = export_csv(&[e]);
        assert!(
            csv.starts_with(
                "id,at,url,title,path,ok,message\n7,1700000007,\"https://e.com/a,b\","
            ),
            "العناوين + الحقل المحاط لاحتوائه فاصلة"
        );
        // السطر المتعدد داخل اقتباس محكوم: يُفحص على النص الكامل لا سطراً سطراً
        assert!(
            csv.contains("\"Title, \"\"quoted\"\"\nline2\""),
            "اقتباس مضمّد + سطر متعدد"
        );
        assert!(csv.contains(",true,"), "الحقل المنطقي بلا اقتباس");
    }
}
