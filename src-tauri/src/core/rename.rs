//! إعادة تسمية ملف مكتمل من نافذة التحميل: تحقّق نقي من الاسم الجديد
//! (بلا مسارات ولا محارف محظورة في ويندوز) مع الحفاظ على امتداد الملف.
//! ⚠️ نقي من tauri: لا يلمس القرص — النقل نفسه في طبقة الأوامر.

use std::path::Path;

/// أقصى طول اسم مقبول (أقلّ من حدّ ويندوز 255 مع هامش للمجلد).
const MAX_LEN: usize = 120;

/// المحارف التي يمنعها ويندوز في أسماء الملفات.
fn forbidden(c: char) -> bool {
    matches!(c, '/' | '\\' | '<' | '>' | ':' | '"' | '|' | '?' | '*') || c.is_control()
}

/// اسم الملف الجديد انطلاقاً من المسار الحالي والاسم المطلوب:
/// - فارغ/محارف محظورة/`.` أو `..` → خطأ صريح؛
/// - بلا امتداد → يُضاف امتداد الملف الحالي (تغيير الامتداد يكسر المشغّل)؛
/// - أطول من 120 محرفاً → خطأ.
pub fn file_name_for(current: &str, wanted: &str) -> Result<String, String> {
    let name = wanted.trim();
    if name.is_empty() {
        return Err("file name is empty".into());
    }
    if name.chars().any(forbidden) {
        return Err("file name has characters Windows does not allow".into());
    }
    if name == "." || name == ".." || name.ends_with('.') {
        return Err("invalid file name".into());
    }
    let current_ext = Path::new(current)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("");
    let out = if Path::new(name).extension().is_some() || current_ext.is_empty() {
        name.to_string()
    } else {
        format!("{name}.{current_ext}")
    };
    if out.chars().count() > MAX_LEN {
        return Err("file name is too long".into());
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_extension_and_accepts_spaces_and_arabic() {
        assert_eq!(
            file_name_for("C:/D/old [id].mp4", "مقطع القتال"),
            Ok("مقطع القتال.mp4".to_string())
        );
        assert_eq!(
            file_name_for("C:/D/old.mp4", "  final cut .mp4 "),
            Ok("final cut .mp4".to_string()),
            "الامتداد المذكور يُحترم"
        );
        assert_eq!(
            file_name_for("C:/D/song.mp3", "اسم"),
            Ok("اسم.mp3".to_string())
        );
    }

    #[test]
    fn rejects_empty_paths_and_forbidden_characters() {
        assert!(file_name_for("a.mp4", "   ").is_err(), "فارغ");
        assert!(file_name_for("a.mp4", "../escape").is_err(), "مسار خارجي");
        assert!(file_name_for("a.mp4", "a/b.mp4").is_err(), "شرطة مسار");
        assert!(file_name_for("a.mp4", "a:b.mp4").is_err(), "محرف محظور");
        assert!(file_name_for("a.mp4", "..").is_err());
        assert!(file_name_for("a.mp4", "name.").is_err(), "نقطة أخيرة");
    }

    #[test]
    fn rejects_overlong_names() {
        let long = "x".repeat(200);
        assert!(file_name_for("a.mp4", &long).is_err());
    }
}
