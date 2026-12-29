//! أوامر نطاق `history_*` (المرحلة 4): قراءة السجل، مسحه، وتصديره JSON/CSV.
//! ⚠️ ترجمة رقيقة: كل منطق التخزين والتصدير في core::history.

use crate::commands::download::output_dir;
use crate::commands::settings::settings_path;
use crate::core::history;
use crate::core::settings::Settings;
use serde_json::Value;
use std::path::PathBuf;

/// ملف السجل: بجانب ملف الإعدادات (مجلد تهيئة النظام/DownUltra/download-history.json).
/// ⚠️ اسم مستقل عن `history.json` الخاص بتطبيق Electron القديم (بنية مختلفة لا تُقرأ هنا).
pub(crate) fn history_path() -> PathBuf {
    dirs::config_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("DownUltra")
        .join("download-history.json")
}

/// كل القيود (الأحدث أولاً).
#[tauri::command]
pub fn history_list() -> Value {
    history::load(&history_path())
        .map(|entries| serde_json::to_value(entries).unwrap_or(Value::Null))
        .unwrap_or(Value::Null)
}

/// مسح السجل كاملاً.
#[tauri::command]
pub fn history_clear() -> Result<(), String> {
    history::clear(&history_path()).map_err(|e| e.to_string())
}

/// تصدير السجل إلى ملف في مجلد التنزيلات — يُرجع المسار المكتوب.
/// `fmt`: "json" أو "csv".
#[tauri::command]
pub fn history_export(fmt: String) -> Result<String, String> {
    // التحقق من الصيغة أولاً — قبل لمس أي ملف
    if fmt != "json" && fmt != "csv" {
        return Err(format!("unknown export format: {fmt}"));
    }
    let entries = history::load(&history_path()).map_err(|e| e.to_string())?;
    let content = match fmt.as_str() {
        "json" => history::export_json(&entries),
        _ => history::export_csv(&entries),
    };
    let s = Settings::load(&settings_path()).unwrap_or_default();
    let dir = output_dir(&s);
    std::fs::create_dir_all(&dir).map_err(|e| format!("cannot create output dir: {e}"))?;
    let path = dir.join(format!("downultra-history.{fmt}"));
    std::fs::write(&path, content).map_err(|e| e.to_string())?;
    Ok(path.display().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn history_path_is_inside_downultra_config_dir() {
        let p = history_path();
        assert!(
            p.ends_with("DownUltra/download-history.json")
                || p.ends_with("DownUltra\\download-history.json")
        );
        // ليس في مجلد البرنامج (خارج مصدر الأدوات الممنوع)
        assert!(!p.starts_with(std::env::current_exe().unwrap_or_default()));
    }

    #[test]
    fn export_rejects_unknown_format_before_touching_disk() {
        // سجل فارغ/مفقود: الخطأ يجب أن يكون بصيغة غير معروفة لا بفشل ملف
        let err = history_export("xml".into()).unwrap_err();
        assert!(err.contains("unknown export format"), "got: {err}");
    }
}
