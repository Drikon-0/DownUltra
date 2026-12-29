//! أوامر نطاق `settings` — قراءة/كتابة إعدادات المستخدم (المرحلة 2).
//! ⚠️ ترجمة رقيقة فقط: كل المنطق في core::settings؛ هنا مسار الملف + دمج الـ patch.

use crate::core::settings::Settings;
use serde_json::Value;
use std::path::PathBuf;

/// ملف الإعدادات: مجلد تهيئة النظام/DownUltra/settings.json.
pub(crate) fn settings_path() -> PathBuf {
    dirs::config_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("DownUltra")
        .join("settings.json")
}

/// مجلد كاش بيانات المستخدم (قابل للحذف بأمان): <إعدادات>/DownUltra/state/<name>.
/// ⚠️ لا يُسمَّى `cache`: مجلد WebView2 في `%APPDATA%\DownUltra` يحمل اسم `Cache`
/// (ويندوز لا يفرّق حالة الحروف) — فكان الكاش يسكن داخل ملف تعريف المتصفح ويُمسح معه.
pub(crate) fn cache_dir(name: &str) -> PathBuf {
    dirs::config_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("DownUltra")
        .join("state")
        .join(name)
}

fn to_value(s: &Settings) -> Value {
    serde_json::to_value(s).unwrap_or(Value::Null)
}

/// قراءة الإعدادات (ملف مفقود = افتراضيات؛ ملف تالف = افتراضيات مع null صريح).
#[tauri::command]
pub fn settings_get() -> Value {
    Settings::load(&settings_path())
        .map(|s| to_value(&s))
        .unwrap_or(Value::Null)
}

/// دمج طبقة سطحية (JSON Merge Patch) على الإعدادات الحالية ثم حفظ وإرجاع النتيجة.
#[tauri::command]
pub fn settings_set(patch: Value) -> Result<Value, String> {
    let current = Settings::load(&settings_path()).unwrap_or_default();
    let mut merged = serde_json::to_value(&current).map_err(|e| e.to_string())?;
    if let (Some(dst), Some(obj)) = (merged.as_object_mut(), patch.as_object()) {
        for (k, v) in obj {
            dst.insert(k.clone(), v.clone());
        }
    }
    let settings: Settings = serde_json::from_value(merged)
        .map_err(|e| format!("invalid settings patch: {e}"))?;
    let errors = settings.validation_errors();
    if !errors.is_empty() {
        return Err(errors.join("; "));
    }
    let settings = settings.normalized();
    settings
        .save(&settings_path())
        .map_err(|e| format!("save failed: {e}"))?;
    Ok(to_value(&settings))
}

/// حذف الملف والعودة للافتراضيات.
#[tauri::command]
pub fn settings_reset() -> Value {
    let _ = std::fs::remove_file(settings_path());
    to_value(&Settings::default())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merge_patch_overwrites_only_given_keys() {
        let current = Settings {
            ytdlp_path: Some("C:/a/yt-dlp.exe".into()),
            ..Settings::default()
        };
        let mut merged = serde_json::to_value(&current).unwrap();
        let patch: Value = serde_json::json!({ "ffmpeg_path": "C:/b/ffmpeg.exe" });
        if let (Some(dst), Some(obj)) = (merged.as_object_mut(), patch.as_object()) {
            for (k, v) in obj {
                dst.insert(k.clone(), v.clone());
            }
        }
        let s: Settings = serde_json::from_value(merged).unwrap();
        assert_eq!(s.ytdlp_path.as_deref(), Some("C:/a/yt-dlp.exe"));
        assert_eq!(s.ffmpeg_path.as_deref(), Some("C:/b/ffmpeg.exe"));
    }

    #[test]
    fn settings_path_is_inside_downultra_folder() {
        let p = settings_path();
        assert!(p.to_string_lossy().contains("DownUltra"));
        assert!(p.ends_with("settings.json"));
    }
}
