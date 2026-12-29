//! طبقة الأوامر (Tauri commands) — ترجمة رقيقة بين core/ والواجهة.
//! ⚠️ لا منطق تجاري هنا إطلاقاً؛ كل وظيفة تستدعي core أو extractors أو tools.
//! النطاقات المسجلة: app_* (المرحلة 1)، settings_* و download_engine_* (المرحلة 2)،
//! download_analyze/start/cancel (المرحلة 3)، queue_* و history_* (المرحلة 4)

pub mod app;
pub mod compress;
pub mod download;
pub mod engine;
pub mod extension;
pub mod history;
pub mod notify;
pub mod pickerwin;
pub mod playlist;
pub mod queue;
pub mod settings;
pub mod steam;
