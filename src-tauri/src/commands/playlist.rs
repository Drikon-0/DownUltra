//! أوامر البلاي ليست: القائمة المشتركة بين النوافذ · الموجة الصوتية · الغلاف.
//! ⚠️ ترجمة رقيقة: المنطق في `core::playlist` و`core::wave`.

use crate::commands::engine::tool_binary;
use crate::core::engine::Target;
use crate::core::playlist::{self, Track};
use crate::core::wave;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use tauri::Manager;

/// كتابة واحدة في الوقت الواحد: نافذة الاختيار والرئيسية قد تتصادمان.
static STORE: LazyLock<Mutex<()>> = LazyLock::new(|| Mutex::new(()));

/// ملف القائمة في مجلد حالة البرنامج.
fn store_path() -> PathBuf {
    dirs::config_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("DownUltra")
        .join("state")
        .join("playlist.json")
}

fn with_store<T>(f: impl FnOnce(&mut Vec<Track>) -> T) -> (T, Vec<Track>) {
    let _guard = STORE.lock().unwrap_or_else(|e| e.into_inner());
    let path = store_path();
    let mut list = playlist::load(&path);
    let out = f(&mut list);
    let _ = playlist::save(&path, &list);
    (out, list)
}

/// القائمة كاملة — تقرأها نافذة الاختيار لتعرف حالة كل زر إضافة.
#[tauri::command]
pub fn playlist_items() -> Vec<Track> {
    // قراءة فقط: لا نعيد كتابة الملف عند كل فتح/رسم (نافذة الاختيار تسأل كثيراً)
    let _guard = STORE.lock().unwrap_or_else(|e| e.into_inner());
    playlist::load(&store_path())
}

/// أيقونة المشغّل جنب الساعة: تظهر أثناء التصغير وتُخفى عند الإغلاق،
/// ونقرها يعيد البطاقة (`player://show`).
#[tauri::command]
pub fn player_tray_set(app: tauri::AppHandle, show: bool, title: Option<String>) {
    let _ = crate::tray::set_player_tray(&app, show, title.as_deref());
}

/// مسمّى نافذة إعدادات المشغّل — الواجهة تبحث به (لا رابط توجيه).
const SETTINGS_LABEL: &str = "psettings";

/// بناء نافذة الإعدادات بوسائط WebView2 المشتركة نفسها.
fn build_settings(app: &tauri::AppHandle) -> tauri::Result<()> {
    tauri::WebviewWindowBuilder::new(
        app,
        SETTINGS_LABEL,
        tauri::WebviewUrl::App("index.html".into()),
    )
    .title("DownUltra")
    .inner_size(372.0, 640.0)
    .min_inner_size(320.0, 420.0)
    .resizable(true)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .visible(false)
    .focused(false)
    .additional_browser_args(crate::webview::BROWSER_ARGS)
    .build()?;
    Ok(())
}

/// ضمان وجود نافذة إعدادات المشغّل — تُبنى هنا لا من JS لأن
/// `additionalBrowserArgs` لا تُمرَّر من واجهة JS إطلاقاً، ونافذة بوسائط
/// WebView2 مختلفة عن بقية النوافذ في مجلد البيانات نفسه يفشل بناؤها (توثيق
/// tauri نفسه) — فكان زر الترس في المشغّل لا يفتح شيئاً (شكوى المالك 2026-11-28).
/// التموضع والإظهار من الواجهة وحدها: تعرف موضع البطاقة على الشاشة.
#[tauri::command]
pub async fn player_settings_open(app: tauri::AppHandle) -> bool {
    if app.get_webview_window(SETTINGS_LABEL).is_some() {
        return true;
    }
    let handle = app.clone();
    // خيط حاجب: البناء داخل خيط الأحداث/الأمر المتزامن يتعطّل على ويندوز
    let _ = tauri::async_runtime::spawn_blocking(move || build_settings(&handle)).await;
    app.get_webview_window(SETTINGS_LABEL).is_some()
}

/// زر واحد يضيف/يُلغي: يعيد القائمة الجديدة والواجهة تعيد الرسم منها.
#[tauri::command]
pub fn playlist_toggle(track: Track) -> Vec<Track> {
    with_store(|list| playlist::toggle(list, track)).1
}

/// إضافة دفعة (ملفات محلية) بلا تبديل — الموجود يُترك.
#[tauri::command]
pub fn playlist_add(tracks: Vec<Track>) -> Vec<Track> {
    with_store(|list| playlist::add_all(list, tracks)).1
}

/// تفريغ القائمة كاملة (زرّ «تفريغ القائمة» بعد تأكيد الواجهة).
#[tauri::command]
pub fn playlist_clear() -> Vec<Track> {
    with_store(playlist::clear).1
}

/// حذف مقطع بمفتاحه.
#[tauri::command]
pub fn playlist_remove(key: String) -> Vec<Track> {
    with_store(|list| playlist::remove(list, &key)).1
}

/// مسار ملف موجود فعلاً (اختفى/نُقل ⇒ رسالة صريحة لا موجة صامتة).
fn checked(path: &str) -> Result<String, String> {
    let p = Path::new(path);
    if !p.is_file() {
        return Err("media file not found".to_string());
    }
    Ok(p.display().to_string())
}

fn ffmpeg_or_err() -> Result<PathBuf, String> {
    tool_binary(Target::Ffmpeg)
        .ok_or_else(|| "ffmpeg is not installed — install it in Settings".to_string())
}

/// أعمدة الموجة 0..100 لكل مقطع — تُحسب مرة في النواة وتُرسَم في المشغّل.
#[tauri::command]
pub async fn playlist_waveform(path: String) -> Result<Vec<u8>, String> {
    let path = checked(&path)?;
    let ffmpeg = ffmpeg_or_err()?;
    tauri::async_runtime::spawn_blocking(move || wave::extract(&ffmpeg, &path, wave::BUCKETS))
        .await
        .map_err(|e| format!("waveform task failed: {e}"))?
}

/// موجة مقطع أونلاين من رابط البثّ (بعد `download_preview`) — بلا تنزيل الملف.
#[tauri::command]
pub async fn playlist_waveform_url(url: String) -> Result<Vec<u8>, String> {
    crate::core::analyze::validate_url(&url)?;
    let ffmpeg = ffmpeg_or_err()?;
    tauri::async_runtime::spawn_blocking(move || wave::extract(&ffmpeg, &url, wave::BUCKETS))
        .await
        .map_err(|e| format!("waveform task failed: {e}"))?
}

/// نسخة صوتية محلية **للتحليل الحقيقي** (طيف القرص): تُنزَّل مرة لكل رابط
/// بجودة منخفضة وتبقى مخزّنة، فيُحلَّل صوت يوتيوب محلياً رغم منع CORS.
#[tauri::command]
pub async fn playlist_audio_probe(url: String) -> Result<Option<String>, String> {
    crate::core::analyze::validate_url(&url)?;
    let dir = dirs::config_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("DownUltra")
        .join("cache")
        .join("probe");
    std::fs::create_dir_all(&dir).map_err(|e| format!("probe dir: {e}"))?;
    let out = dir.join(crate::core::probe::file_name(&url));
    if crate::core::probe::ready(&out) {
        return Ok(Some(out.display().to_string()));
    }
    let ytdlp = tool_binary(Target::YtDlp)
        .ok_or_else(|| "yt-dlp is not installed — install it in Settings".to_string())?;
    // ffmpeg المحلي (مجلده) كي ينجح تحويل m4a حتى لو لم يكن في PATH
    let ffmpeg_dir = tool_binary(Target::Ffmpeg).and_then(|p| p.parent().map(|d| d.to_path_buf()));
    let args = crate::core::probe::args(&url, &out, ffmpeg_dir.as_deref());
    tauri::async_runtime::spawn_blocking(move || {
        let output = crate::core::proc::hidden(&ytdlp)
            .args(&args)
            .output()
            .map_err(|e| format!("failed to spawn yt-dlp: {e}"))?;
        if !output.status.success() {
            let _ = std::fs::remove_file(&out);
            let err = String::from_utf8_lossy(&output.stderr);
            let last = err
                .lines()
                .rev()
                .find(|l| !l.trim().is_empty())
                .unwrap_or("probe download failed")
                .trim()
                .to_string();
            return Err(last);
        }
        if crate::core::probe::ready(&out) {
            Ok(Some(out.display().to_string()))
        } else {
            Ok(None)
        }
    })
    .await
    .map_err(|e| format!("probe task failed: {e}"))?
}

/// نسخة MP4 مؤقتة لمقطع لا يشغّله WebView2 (حاوية MKV/AVI أو ترميز قديم):
/// تُبنى مرة واحدة في ذاكرة مؤقتة، والمشغّل يعيد المحاولة بها بدل رسالة خطأ.
#[tauri::command]
pub async fn playlist_remux(path: String) -> Result<String, String> {
    let path = checked(&path)?;
    let ffmpeg = ffmpeg_or_err()?;
    let out = dirs::config_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("DownUltra")
        .join("cache")
        .join("remux")
        .join(crate::core::remux::file_name(Path::new(&path)));
    tauri::async_runtime::spawn_blocking(move || {
        crate::core::remux::to_mp4(&ffmpeg, Path::new(&path), &out)
            .map(|p| p.display().to_string())
    })
    .await
    .map_err(|e| format!("remux task failed: {e}"))?
}

/// إطار غلاف المقطع (قرص المشغّل الدوّار) — فشل الملفات الصوتية متوقّع وطبيعي.
#[tauri::command]
pub async fn playlist_poster(path: String) -> Result<String, String> {
    let path = checked(&path)?;
    let ffmpeg = ffmpeg_or_err()?;
    tauri::async_runtime::spawn_blocking(move || wave::poster(&ffmpeg, &path, 1.0))
        .await
        .map_err(|e| format!("poster task failed: {e}"))?
}
