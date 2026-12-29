//! DownUltra — نقطة بناء التطبيق (Tauri 2)
//! ⚠️ بقيت رفيعة: تسجيل الأوامر فقط. كل منطق الميزات في core/ و extractors/ و tools/.

mod commands;
mod core;
mod extractors;
mod media;
mod theme;
mod tray;
mod webview;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // هوية واحدة للنوافذ في شريط المهام (قبل بناء أي نافذة)
    theme::app_identity();
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        // اختيار مجلد الحفظ من حوار النظام (زر المجلد في نافذة الاختيار)
        .plugin(tauri_plugin_dialog::init())
        // بثّ ملفات البلاي ليست المحلية إلى المشغّل: بروتوكول خاص يدعم Range
        // كي يعمل البحث داخل المقطع (بدل asset protocol ذي نطاق مقيّد).
        .register_uri_scheme_protocol("media", |_app, request| media::respond(&request))
        // أيقونة السشبة (شعار البرنامج) وقائمتها المنظّمة — تُبنى من حالة الطابور
        .setup(|app| {
            // قوائم ويندوز الأصلية (السشبة والنقر الأيمن) داكنة دائماً —
            // قبل بناء القائمة، ثم تُعاد تلوينها بعد بنائها
            theme::dark_menus();
            tray::init(app.handle())?;
            theme::flush_menus();
            // جسر إضافة المتصفح (127.0.0.1 + رمز) — يعمل ما دام التطبيق حياً
            commands::extension::boot(app.handle());
            // تثبيت أولي صامت لـ yt-dlp/ffmpeg المفقودين: النسخة المثبَّتة تعمل
            // من أول تشغيل مثل نسخة التطوير، بلا خطوة يدوية في الإعدادات
            commands::engine::bootstrap(app.handle().clone());
            Ok(())
        })
        // إغلاق النافذة الرئيسية يخفيها في السشبة (لا يدمّرها)، فتعود بـ«إظهار التطبيق»
        .on_window_event(tray::on_window_event)
        .invoke_handler(tauri::generate_handler![
            commands::app::app_get_app_info,
            commands::settings::settings_get,
            commands::settings::settings_set,
            commands::settings::settings_reset,
            commands::extension::extension_browsers,
            commands::extension::extension_install,
            commands::extension::extension_open,
            commands::extension::extension_reveal,
            commands::engine::download_engine_status,
            commands::engine::download_engine_resolve,
            commands::engine::download_engine_check,
            commands::engine::download_engine_install,
            commands::engine::download_engine_cancel,
            commands::download::download_analyze,
            commands::download::download_page,
            commands::notify::notif_take,
            commands::notify::notif_close,
            commands::notify::notif_test,
            commands::download::download_start,
            commands::download::download_cancel,
            commands::download::download_window,
            commands::download::download_reveal,
            commands::download::download_preview,
            commands::download::download_thumbs,
            commands::download::download_clip_choices,
            commands::download::download_thumb,
            commands::download::download_output_dir,
            commands::pickerwin::download_picker,
            commands::pickerwin::download_picker_take,
            commands::pickerwin::download_picker_close,
            commands::queue::queue_list,
            commands::queue::queue_add,
            commands::queue::queue_pause,
            commands::queue::queue_resume,
            commands::queue::queue_cancel,
            commands::queue::queue_remove,
            commands::queue::queue_clear_finished,
            commands::queue::queue_set_compress,
            commands::compress::compress_bench,
            commands::compress::compress_probe,
            commands::compress::compress_local,
            commands::compress::compress_notify,
            commands::queue::queue_rename,
            commands::steam::steam_extract,
            commands::history::history_list,
            commands::history::history_clear,
            commands::history::history_export,
            commands::playlist::playlist_waveform,
            commands::playlist::playlist_waveform_url,
            commands::playlist::playlist_poster,
            commands::playlist::playlist_items,
            commands::playlist::playlist_toggle,
            commands::playlist::playlist_add,
            commands::playlist::playlist_remove,
            commands::playlist::playlist_clear,
            commands::playlist::playlist_remux,
            commands::playlist::playlist_audio_probe,
            commands::playlist::player_tray_set,
            commands::playlist::player_settings_open,
        ])
        .run(tauri::generate_context!())
        .expect("error while running DownUltra");
}
