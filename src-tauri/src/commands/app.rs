//! أوامر نطاق `app` — معلومات التطبيق الأساسية (المرحلة 1)

use serde::Serialize;

#[derive(Serialize)]
pub struct AppInfo {
    pub name: String,
    pub version: String,
    pub phase: u32,
}

/// يُستدعى من الواجهة عند الإقلاع للتأكد من أن جسر IPC يعمل.
#[tauri::command]
pub fn app_get_app_info() -> AppInfo {
    AppInfo {
        name: env!("CARGO_PKG_NAME").to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        phase: 1,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_info_reports_phase_1() {
        let info = app_get_app_info();
        assert_eq!(info.name, "downultra");
        assert_eq!(info.phase, 1);
        assert!(!info.version.is_empty());
    }
}
