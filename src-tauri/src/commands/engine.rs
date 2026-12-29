//! أوامر نطاق `download_engine_*` — حالة المحرك وتنزيله وتقدّمه (المرحلة 2).
//! ⚠️ كل منطق في core::engine و core::install؛ هنا تمرير IPC + بثّ الأحداث فقط.

use crate::core::engine::{self, Mode, Platform, Target};
use crate::core::install;
use crate::core::settings::Settings;
use crate::commands::settings::settings_path;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::Emitter;

/// هل يمكن الكتابة في هذا المجلد فعلاً؟ (اختبار كتابة ملف صغير ثم حذفه)
/// `C:\Program Files\DownUltra\engine` يفشل هنا لمستخدم عادي — وهو الفرق الذي
/// جعل النسخة المثبَّتة تفشل في تنزيل yt-dlp/ffmpeg بينما نسخة التطوير تنجح.
fn writable_dir(dir: &Path) -> bool {
    if std::fs::create_dir_all(dir).is_err() {
        return false;
    }
    let probe = dir.join(".du-write-probe");
    let ok = std::fs::write(&probe, b"ok").is_ok();
    let _ = std::fs::remove_file(&probe);
    ok
}

/// مجلد الأدوات: `<dir الملف التنفيذي>/engine` حين يكون قابلاً للكتابة
/// (تطوير/محمول)، وإلا `%LOCALAPPDATA%\DownUltra\engine` — فالتثبيت في
/// Program Files للقراءة فقط ولا يمكن تنزيل الأدوات داخله.
fn engine_dir() -> PathBuf {
    static DIR: OnceLock<PathBuf> = OnceLock::new();
    DIR.get_or_init(|| {
        let exe = std::env::current_exe().unwrap_or_else(|_| PathBuf::from("downultra.exe"));
        let beside = engine::engine_dir_beside(&exe);
        let local = dirs::data_local_dir().unwrap_or_else(std::env::temp_dir);
        engine::engine_dir_for(&exe, &local, writable_dir(&beside))
    })
    .clone()
}

/// مفتاح الكاش: المسارات اليدوية + مجلد المحرك — يتغيّر بتغيّر الإعدادات أو نقل البرنامج.
fn cache_key(s: &Settings) -> String {
    format!(
        "{}|{}|{}",
        s.ytdlp_path.as_deref().unwrap_or(""),
        s.ffmpeg_path.as_deref().unwrap_or(""),
        engine_dir().display()
    )
}

struct PathHit {
    key: String,
    mode: Mode,
    path: PathBuf,
}

/// حلول الأدوات في الذاكرة: كان `tool_binary` يشغّل `--version` في كل استدعاء
/// ويرمي الناتج (نحو 3 ثوانٍ هدراً لكل أمر). الآن الحل مرة واحدة ويُخزَّن.
static PATHS: LazyLock<Mutex<HashMap<&'static str, PathHit>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

struct VerHit {
    key: String,
    path: PathBuf,
    version: Option<String>,
    at: Instant,
}

/// صلاحية ذاكرة الإصدار: بطاقة الإعدادات لا تدفع `--version` إلا مرة كل 10 دقائق.
const VERSION_TTL: Duration = Duration::from_secs(600);
static VERSIONS: LazyLock<Mutex<HashMap<&'static str, VerHit>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

/// قفل لا يسمّم الحالة عند ذعر سابق — الكاش تحسين لا صحة، فلا داعي للفشل.
fn lock<T>(m: &'static Mutex<T>) -> std::sync::MutexGuard<'static, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// هل تصلح إصابة الكاش؟ مفتاح مطابق **و**الملف لا يزال على القرص.
/// (stat بميكروثانية — يحمي من حذف/نقل الأداة بعد تخزين مسارها)
fn hit_is_live(key: &str, hit_key: &str, path: &Path) -> bool {
    key == hit_key && path.is_file()
}

/// حل الأداة: يدوي → تلقائي → PATH → مفقود — بلا تشغيل أي عملية خارجية.
fn resolve_tool(target: Target, s: &Settings) -> (Mode, Option<PathBuf>) {
    let key = cache_key(s);
    {
        let map = lock(&PATHS);
        if let Some(hit) = map.get(target.base_name()) {
            if hit_is_live(&key, &hit.key, &hit.path) {
                return (hit.mode, Some(hit.path.clone()));
            }
        }
    }

    let platform = Platform::current();
    let name = target.file_name(platform);
    let manual = match target {
        Target::YtDlp => s.ytdlp_path.clone(),
        Target::Ffmpeg => s.ffmpeg_path.clone(),
    };
    let (mode, path) = engine::resolve_path(
        manual.as_deref(),
        engine_dir().join(&name),
        &name,
        &std::env::var("PATH").unwrap_or_default(),
        platform.path_sep(),
    );

    // «مفقود» لا يُخزَّن: تثبيت الأداة لاحقاً يُلتقط من أول استدعاء
    if let Some(p) = &path {
        lock(&PATHS).insert(
            target.base_name(),
            PathHit {
                key,
                mode,
                path: p.clone(),
            },
        );
    }
    (mode, path)
}

/// إصدار الأداة مع كاش TTL — `fresh` يُجبر القراءة من القرص (زر «فحص»).
fn version_of(target: Target, path: &Path, key: &str, fresh: bool) -> Option<String> {
    if !fresh {
        let map = lock(&VERSIONS);
        if let Some(hit) = map.get(target.base_name()) {
            if hit.key == key && hit.path == path && hit.at.elapsed() < VERSION_TTL {
                return hit.version.clone();
            }
        }
    }
    let version = engine::check_version(target, path);
    lock(&VERSIONS).insert(
        target.base_name(),
        VerHit {
            key: key.to_string(),
            path: path.to_path_buf(),
            version: version.clone(),
            at: Instant::now(),
        },
    );
    version
}

/// وصف أداة واحد كما تراه الواجهة (`download_engine_*`).
fn resolve_target(target: Target, s: &Settings, fresh: bool) -> Value {
    let platform = Platform::current();
    let (mode, path) = resolve_tool(target, s);
    let installed = path.as_ref().is_some_and(|p| p.is_file());
    let version = match (&path, installed) {
        (Some(p), true) => version_of(target, p, &cache_key(s), fresh),
        _ => None,
    };
    let source = target
        .source(platform)
        .map(|src| src.url)
        .unwrap_or_default();

    json!({
        "mode": mode.as_str(),
        "path": path.map(|p| p.display().to_string()),
        "installed": installed,
        "version": version,
        "source": if source.is_empty() { Value::Null } else { json!(source) },
    })
}

/// المسار المُحلّ لأداة (يدوي→تلقائي→PATH→None) — يستورده نطاق download_*
/// دون تكرار منطق الحل.
pub(crate) fn tool_binary(target: Target) -> Option<PathBuf> {
    let s = crate::core::settings::Settings::load(&settings_path()).unwrap_or_default();
    resolve_tool(target, &s).1
}

fn status_value(fresh: bool) -> Value {
    let s = Settings::load(&settings_path()).unwrap_or_default();
    json!({
        "ytdlp": resolve_target(Target::YtDlp, &s, fresh),
        "ffmpeg": resolve_target(Target::Ffmpeg, &s, fresh),
    })
}

/// حالة الأدوات معاً — `async` كي لا يُشغّل `--version` على خيط الواجهة.
/// (كانت متزامنة فتجمّد الإعدادات نحو ثلاث ثوانٍ قبل تعبئة البطاقات)
#[tauri::command]
pub async fn download_engine_status() -> Value {
    tauri::async_runtime::spawn_blocking(|| status_value(false))
        .await
        .unwrap_or(Value::Null)
}

/// كيف ستُحلّ الأداة لو ثُبّتت الآن (يدوي/تلقائي/نظام/مفقود).
#[tauri::command]
pub async fn download_engine_resolve(target: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || resolve_json(&target, false))
        .await
        .unwrap_or_else(|e| Err(e.to_string()))
}

/// حل أداة بالاسم كما تراه الواجهة — `fresh` يُجبر فحص الإصدار من القرص.
fn resolve_json(target: &str, fresh: bool) -> Result<Value, String> {
    let target = Target::from_arg(target).ok_or("unknown target")?;
    let s = Settings::load(&settings_path()).unwrap_or_default();
    Ok(resolve_target(target, &s, fresh))
}

/// فحص مباشر: المسار + الإصدار (‎--version‎).
#[tauri::command]
pub async fn download_engine_check(target: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || resolve_json(&target, true))
        .await
        .unwrap_or_else(|e| Err(e.to_string()))
}

/// تنزيل الأداة من أول مصدر **يعمل فعلاً**: الأرشيف قد يُنزَّل تالفاً أو يخرج
/// ملف لا يشغّل `--version` — عندها يُجرَّب المصدر التالي قبل إعلان الفشل.
async fn install_first_working(
    target: Target,
    sources: &[engine::Source],
    dir: &Path,
    file_name: &str,
    on_progress: &mut impl FnMut(install::Progress),
) -> Result<PathBuf, String> {
    let mut last = "no download source".to_string();
    for source in sources {
        match install::install(source, dir, file_name, &mut *on_progress).await {
            Ok(path) => {
                if engine::check_version(target, &path).is_some() {
                    return Ok(path);
                }
                last = "installed tool does not run".to_string();
            }
            Err(e) => last = e.to_string(),
        }
    }
    Err(last)
}

/// تنزيل وتثبيت أداة تلقائياً — غير محجوب (يحتاج tauri async runtime).
/// يبثّ `download_engine://progress` أثناء الشظايا و`download_engine://done` عند الانتهاء.
#[tauri::command]
pub async fn download_engine_install(target: String, window: tauri::Window) -> Result<Value, String> {
    let parsed = Target::from_arg(&target).ok_or("unknown target")?;
    let platform = Platform::current();
    let sources = parsed.sources(platform)?;
    // كِلا الأداتين (yt-dlp و ffmpeg) تُثبَّتان في مجلد البرنامج نفسه:
    // <dir الملف التنفيذي>/engine/ — لا وجهة خارجية لأيٍّ منهما (طلب المالك).
    let dir = engine_dir();
    let file_name = parsed.file_name(platform);
    install::cancel::reset();

    let emitter = window.clone();
    let key = target.clone();
    let mut progress = |p: install::Progress| {
        let _ = emitter.emit(
            "download_engine://progress",
            json!({ "target": key, "received": p.received, "total": p.total }),
        );
    };
    let path = install_first_working(parsed, &sources, &dir, &file_name, &mut progress)
    .await
    .map_err(|e| {
        let _ = window.emit(
            "download_engine://done",
            json!({ "target": key, "ok": false, "message": e.to_string() }),
        );
        e.to_string()
    })?;

    // الأداة صارت على القرص: يُحدَّث كاش الإصدار ويُنسى كاش المسار
    let settings_key = cache_key(&Settings::load(&settings_path()).unwrap_or_default());
    let version = version_of(parsed, &path, &settings_key, true);
    lock(&PATHS).remove(parsed.base_name());
    let _ = window.emit(
        "download_engine://done",
        json!({ "target": key, "ok": true, "path": path.display().to_string() }),
    );
    Ok(json!({ "path": path.display().to_string(), "version": version }))
}

/// تثبيت أولي تلقائي: كل أداة مفقودة تُنزَّل مرة واحدة عند أول تشغيل.
///
/// النسخة المثبَّتة حديثاً لا تحتوي yt-dlp/ffmpeg، وفي السابق كانت تبقى
/// بلا أدوات حتى يفتح المستخدم الإعدادات ويضغط «تثبيت» — أي أن النسخة
/// المثبَّتة لا تشبه نسخة التطوير التي تعمل. الآن التشغيل الأول يكمل وحده.
/// يُبثّ نفس حدثي `download_engine://progress` و`://done` فتتحدّث الإعدادات تلقائياً.
pub fn bootstrap(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        let platform = Platform::current();
        for target in [Target::YtDlp, Target::Ffmpeg] {
            if tool_binary(target).is_some() {
                continue;
            }
            // منصة بلا مصدر تلقائي (ffmpeg على لينكس) تُضبط يدوياً — بلا خطأ
            let Ok(sources) = target.sources(platform) else {
                continue;
            };
            let dir = engine_dir();
            let name = target.file_name(platform);
            let key = target.base_name().to_string();
            install::cancel::reset();
            let emitter = app.clone();
            let progress_key = key.clone();
            let mut progress = |p: install::Progress| {
                let _ = emitter.emit(
                    "download_engine://progress",
                    json!({ "target": progress_key, "received": p.received, "total": p.total }),
                );
            };
            let result = install_first_working(target, &sources, &dir, &name, &mut progress).await;
            match result {
                Ok(path) => {
                    lock(&PATHS).remove(target.base_name());
                    let settings_key =
                        cache_key(&Settings::load(&settings_path()).unwrap_or_default());
                    let _ = version_of(target, &path, &settings_key, true);
                    let _ = app.emit(
                        "download_engine://done",
                        json!({ "target": key, "ok": true, "path": path.display().to_string() }),
                    );
                }
                Err(e) => {
                    let _ = app.emit(
                        "download_engine://done",
                        json!({ "target": key, "ok": false, "message": e.to_string() }),
                    );
                }
            }
        }
    });
}

/// طلب إلغاء تنزيل جارٍ (يُفحص بين الشظايا).
#[tauri::command]
pub fn download_engine_cancel() -> bool {
    install::cancel::request();
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    /// الكاش لا يخدم مساراً بائتاً: الملف المحذوف يُعيد الحل من جديد.
    /// الكاش لا يخدم مساراً بائتاً: الملف المحذوف يُعيد الحل من جديد.
    #[test]
    fn cached_hit_is_dropped_when_the_binary_disappears() {
        let dir = std::env::temp_dir();
        let file = dir.join(format!("du-hit-{}.bin", std::process::id()));
        std::fs::write(&file, b"x").unwrap();
        assert!(hit_is_live("k", "k", &file));
        assert!(!hit_is_live("other", "k", &file), "مفتاح مختلف ⇒ لا إصابة");
        std::fs::remove_file(&file).unwrap();
        assert!(!hit_is_live("k", "k", &file), "محذوف ⇒ لا إصابة");
    }

    /// التثبيت في Program Files (قراءة فقط) ينقل الأدوات إلى بيانات المستخدم.
    #[test]
    fn engine_dir_follows_writability_in_the_real_environment() {
        let dir = engine_dir();
        assert!(dir.ends_with("engine"));
        // المجلد الذي اخترناه يجب أن يقبل الكتابة فعلاً — هذا هو الشرط الذي
        // كان مكسوراً في النسخة المثبَّتة (Access denied على yt-dlp/ffmpeg).
        assert!(writable_dir(&dir), "engine dir must be writable: {}", dir.display());
    }

    /// نفس الأداة تُحلّ إلى نفس النتيجة في كل استدعاء (الكاش لا يُغيّر السلوك).
    #[test]
    fn resolve_tool_is_stable_across_calls() {
        let s = Settings::default();
        assert_eq!(
            resolve_tool(Target::YtDlp, &s),
            resolve_tool(Target::YtDlp, &s)
        );
    }

    #[test]
    fn unknown_target_is_rejected_by_resolvers() {
        assert!(resolve_json("evil", false).is_err());
        assert!(resolve_json("evil", true).is_err());
        assert!(resolve_json("", false).is_err());
    }

    #[test]
    fn status_shape_has_both_tools() {
        let v = status_value(false);
        for key in ["ytdlp", "ffmpeg"] {
            let tool = &v[key];
            assert!(tool["mode"].is_string(), "{key} must report a mode");
            assert!(tool["installed"].is_boolean());
            assert!(tool["version"].is_null() || tool["version"].is_string());
        }
    }

    #[test]
    fn status_shows_ytdlp_download_source_on_windows() {
        let v = status_value(false);
        if Platform::current() == Platform::Windows {
            let src = v["ytdlp"]["source"].as_str().unwrap_or("");
            assert!(src.contains("yt-dlp"), "expected official source, got {src}");
        }
    }

    #[test]
    fn engine_dir_is_either_beside_the_program_or_in_user_data() {
        let exe = std::env::current_exe().expect("current exe");
        let beside = engine::engine_dir_beside(&exe);
        let dir = engine_dir();
        if dir != beside {
            let local = dirs::data_local_dir().unwrap_or_else(std::env::temp_dir);
            assert_eq!(dir, local.join("DownUltra").join("engine"));
        }
        assert!(dir.ends_with("engine"));
    }

    /// الادعاء المُقدَّم من المالك: **ffmpeg** أيضاً يُثبَّت في مجلد البرنامج
    /// لا في أي مكان خارجي — يُحاكى ملف وهمي في مجلد البرنامج ويُفحص الحل.
    #[test]
    fn ffmpeg_also_resolves_inside_program_engine_dir() {
        let dir = engine_dir();
        std::fs::create_dir_all(&dir).expect("create program engine dir");
        let name = Target::Ffmpeg.file_name(Platform::current());
        let fake = dir.join(&name);
        std::fs::write(&fake, b"fake").expect("drop fake binary");

        let s = crate::core::settings::Settings::default(); // بلا مسار يدوي
        let v = resolve_target(Target::Ffmpeg, &s, false);
        assert_eq!(v["mode"], "auto", "ffmpeg must resolve from program dir");
        assert_eq!(v["installed"], true);
        let path = v["path"].as_str().expect("path present");
        assert!(path.contains("engine"), "expected engine dir, got {path}");
        assert!(
            std::path::Path::new(path).ends_with(&name),
            "expected ffmpeg file name, got {path}"
        );

        let _ = std::fs::remove_file(&fake);
    }
}
