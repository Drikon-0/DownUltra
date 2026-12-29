//! أوامر نطاق `extension` — تثبيت إضافة المتصفح + تشغيل جسرها المحلي.
//! ⚠️ رقيقة: التوجيه والاكتشاف في `core::{bridge,extbrowsers}`، والتحليل في
//! `core::analyze`؛ هنا فقط ربط AppHandle وتشغيل المتصفح المختار.

use crate::core::{analyze, bridge, extbrowsers};
use crate::extractors::steam;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

/// منفذ الجسر المفضّل (والتاليات عند الانشغال).
const BRIDGE_PORT: u16 = 47831;

/// حدّ الحداثة: نبضة أقدم من 90 ثانية = «غير مربوط» (الإضافة تنبض كل دقيقة).
const FRESH: Duration = Duration::from_secs(90);

/// آخر نبضة من كل متصفح: معرّف الإضافة يطابق صفوف بطاقة الإعدادات، فيظهر
/// «مربوط» أمام المتصفح الذي تعمل فيه الإضافة فعلاً.
#[derive(Clone)]
struct Beat {
    browser: String,
    ua: String,
    at: Instant,
}

static SEEN: LazyLock<Mutex<Vec<Beat>>> = LazyLock::new(|| Mutex::new(Vec::new()));

/// تحليل قصير العمر: قائمة الجودات ثم «بدء التحميل» لا يشغّلان yt-dlp مرتين.
static CACHE: LazyLock<Mutex<Option<(String, crate::core::video::VideoMeta, Instant)>>> =
    LazyLock::new(|| Mutex::new(None));

struct BridgeState {
    port: u16,
    token: String,
}

static STATE: LazyLock<Mutex<Option<BridgeState>>> = LazyLock::new(|| Mutex::new(None));

fn dir() -> PathBuf {
    extbrowsers::extension_dir()
}

/// (المنفذ، الرمز) — بعد `boot` دائماً، وقبله القيمة المفضّلة برمز فارغ.
fn link() -> (u16, String) {
    if let Ok(guard) = STATE.lock() {
        if let Some(state) = guard.as_ref() {
            return (state.port, state.token.clone());
        }
    }
    (BRIDGE_PORT, String::new())
}

/// تشغيل الجسر مرة واحدة عند إقلاع التطبيق + مزامنة إعداد الإضافة المثبّتة.
pub fn boot(app: &tauri::AppHandle) {
    let folder = dir();
    if let Err(e) = std::fs::create_dir_all(&folder) {
        eprintln!("[downultra] extension dir: {e}");
        return;
    }
    let token = match extbrowsers::token(&folder) {
        Ok(t) => t,
        Err(e) => {
            eprintln!("[downultra] extension token: {e}");
            return;
        }
    };
    let handle = app.clone();
    let port = match bridge::start(BRIDGE_PORT, token.clone(), move |req| {
        handle_bridge(&handle, req)
    }) {
        Ok(p) => p,
        Err(e) => {
            eprintln!("[downultra] bridge: {e}");
            return;
        }
    };
    if let Ok(mut guard) = STATE.lock() {
        *guard = Some(BridgeState { port, token: token.clone() });
    }
    // مثبّتة مسبقاً: تُحدَّث ملفاتها من النسخة المضمّنة في هذا البناء عند كل
    // إقلاع، فلا يبقى على القرص `content.js`/`background.js` قديم بعد تحديث
    // البرنامج — بلا حاجة لإعادة الربط أو حذف الإضافة من المتصفح.
    if folder.join("manifest.json").is_file() {
        if let Err(e) = extbrowsers::write_files(&folder, port, &token) {
            eprintln!("[downultra] extension refresh: {e}");
        }
    }
}

/// توجيه نداءات الإضافة (المسارات ثابتة، والرفض صريح).
fn handle_bridge(app: &tauri::AppHandle, req: bridge::Request) -> bridge::Reply {
    match req.path.as_str() {
        "/downultra/ping" => {
            let body = req.json().unwrap_or(Value::Null);
            let text = |key: &str| {
                body.get(key).and_then(Value::as_str).unwrap_or_default().to_string()
            };
            let beat = Beat { browser: text("browser"), ua: text("ua"), at: Instant::now() };
            if let Ok(mut guard) = SEEN.lock() {
                // نبضة واحدة لكل متصفح: الأحدث تغلب، والقديمة تُنظَّف
                guard.retain(|b| b.at.elapsed() < FRESH && b.browser != beat.browser);
                guard.push(beat);
            }
            bridge::Reply::json(json!({
                "ok": true,
                "app": "DownUltra",
                "version": env!("CARGO_PKG_VERSION"),
            }))
        }
        "/downultra/qualities" if req.method == "POST" => qualities(&req),
        "/downultra/add" if req.method == "POST" => add(app, &req),
        _ => bridge::Reply::error(404, "unknown route"),
    }
}

/// الجودات المتاحة فعلاً لمحتوى الصفحة (الشكل نفسه الذي تعرضه نافذة الاختيار).
fn qualities(req: &bridge::Request) -> bridge::Reply {
    let Some(url) = req
        .json()
        .and_then(|v| v.get("url").and_then(|u| u.as_str()).map(str::to_string))
    else {
        return bridge::Reply::error(400, "url required");
    };
    match meta_for(&url) {
        Ok(meta) => {
            let choices: Vec<Value> = meta
                .choices
                .iter()
                .filter(|c| c.available || c.height.is_none())
                .map(|c| {
                    json!({
                        "id": c.id,
                        "kind": c.kind,
                        "height": c.height,
                        "selector": c.selector,
                        "available": c.available,
                    })
                })
                .collect();
            bridge::Reply::json(json!({
                "ok": true,
                "title": meta.title,
                "kind": meta.kind,
                "duration": meta.duration_secs,
                "choices": choices,
            }))
        }
        Err(e) => bridge::Reply::error(422, &e),
    }
}

/// «بدء التحميل» من الإضافة: نافذة الاختيار نفسها تظهر بالاسم والمسار والجودة.
fn add(app: &tauri::AppHandle, req: &bridge::Request) -> bridge::Reply {
    let Some(body) = req.json() else {
        return bridge::Reply::error(400, "bad json");
    };
    let Some(url) = body.get("url").and_then(|u| u.as_str()).map(str::to_string) else {
        return bridge::Reply::error(400, "url required");
    };
    let selector = body
        .get("selector")
        .and_then(|s| s.as_str())
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    match meta_for(&url) {
        Ok(meta) => {
            let title = meta.title.clone();
            crate::commands::download::deliver_pick(
                app,
                json!({ "url": url, "meta": meta, "game": Value::Null, "preselect": selector }),
            );
            bridge::Reply::json(json!({ "ok": true, "title": title }))
        }
        Err(e) => bridge::Reply::error(422, &e),
    }
}

/// تحليل رابط بذاكرة قصيرة (120 ث): `yt-dlp -J` في خيط منفصل + مصغّر مضمّن.
fn meta_for(url: &str) -> Result<crate::core::video::VideoMeta, String> {
    let url = analyze::validate_url(url)?.to_string();
    if let Ok(guard) = CACHE.lock() {
        if let Some((key, meta, at)) = guard.as_ref() {
            if key == &url && at.elapsed() < Duration::from_secs(120) {
                return Ok(meta.clone());
            }
        }
    }
    // صفحات ستيم تُقرأ بمستخرجه لا بـ yt-dlp: yt-dlp يعيدها قائمةً من 9 عناصر
    // **كلها بنفس رابط الصفحة**، فتظهر كل المقاطع محدّدة (الاختيار مفتاحه
    // الرابط) ويحمّل التطبيق القائمة كاملة، وجوداتها سلّم مصطنع (4320p…) بينما
    // المتاح 1080p. مستخرجنا يقرأ المانيفست فيعطي ارتفاعات حقيقية وروابط مميّزة.
    let store = url.to_ascii_lowercase().contains("store.steampowered.com");
    let meta = if store && steam::extract_app_id(&url).is_some() {
        tauri::async_runtime::block_on(steam::extract(&url))?.meta
    } else {
        let ytdlp = crate::commands::download::ytdlp_or_err()?;
        let target = url.clone();
        tauri::async_runtime::block_on(async move {
            let mut meta = tauri::async_runtime::spawn_blocking(move || analyze::run(&ytdlp, &target))
                .await
                .map_err(|e| format!("analyze task failed: {e}"))??;
            analyze::inline_thumbnail(&mut meta).await;
            Ok::<_, String>(meta)
        })?
    };
    if let Ok(mut guard) = CACHE.lock() {
        *guard = Some((url, meta.clone(), Instant::now()));
    }
    Ok(meta)
}

/// حالة الإضافة: مجلدها، المتصفحات المدعومة، وهل نبضت الآن من متصفح.
#[tauri::command]
pub fn extension_browsers() -> Value {
    let (port, _) = link();
    let folder = dir();
    let installed = folder.join("manifest.json").is_file();
    let beats = SEEN.lock().map(|g| g.clone()).unwrap_or_default();
    let live: Vec<&Beat> = beats.iter().filter(|b| b.at.elapsed() < FRESH).collect();
    let connected = !live.is_empty();
    let ua = live.first().map(|b| b.ua.clone()).unwrap_or_default();
    let found = extbrowsers::detect();
    // صفحة الإدارة: للمتصفح المربوط الآن، وإلا أولاً مكتشفاً — زر «فتح صفحة الإضافة»
    let page = live
        .first()
        .map(|b| extbrowsers::extensions_page(&b.browser).to_string())
        .or_else(|| found.first().map(|b| extbrowsers::extensions_page(b.id).to_string()))
        .unwrap_or_default();
    let browsers: Vec<Value> = found
        .into_iter()
        .map(|b| {
            let version = extbrowsers::version(&b.exe);
            json!({
                "id": b.id,
                "name": b.name,
                "path": b.exe.display().to_string(),
                "version": version,
                "flag_ok": extbrowsers::flag_supported(b.id, version.as_deref()),
                "connected": live.iter().any(|beat| beat.browser == b.id),
                "page": extbrowsers::extensions_page(b.id),
            })
        })
        .collect();
    json!({
        "dir": folder.display().to_string(),
        "installed": installed,
        "port": port,
        "connected": connected,
        "connected_ua": ua,
        "page": page,
        "browsers": browsers,
    })
}

/// فتح صفحة إضافة المتصفح — بجانب «نسخ المسار»: بعض الأجهزة لا تنسخ المسار
/// تلقائياً بعد «ربط الإضافة»، فتفتح الصفحة وحدها ليكمل المالك بنقرتين.
#[tauri::command]
pub fn extension_open(browser: Option<String>) -> Result<String, String> {
    // يُفتح بعنصر المتصفح نفسه مع الرابط: `chrome://` ليس بروتوكولاً مسجّلاً
    // في ويندوز، ففتح الرابط وحده كان يفشل على بعض الأجهزة.
    let found = match browser.as_deref() {
        Some(id) if !id.is_empty() => {
            extbrowsers::find(id).ok_or_else(|| format!("unsupported browser: {id}"))?
        }
        _ => extbrowsers::detect()
            .into_iter()
            .next()
            .ok_or_else(|| "no supported browser".to_string())?,
    };
    let page = extbrowsers::extensions_page(found.id).to_string();
    let mut cmd = crate::core::proc::hidden(&found.exe);
    cmd.arg(&page);
    cmd.spawn().map_err(|e| format!("launch failed: {e}"))?;
    Ok(page)
}

/// التثبيت: كتابة ملفات الإضافة ثم تشغيل المتصفح المختار بها + صفحة إضافاته.
/// المتصفح المفتوح مسبقاً يسلّم الطلب لنسخته القائمة (فلا يُطبَّق العلم) —
/// لذلك تُفتح صفحة الإدارة دائماً كي يكمل التثبيت الدائم بنقرتين.
#[tauri::command]
pub fn extension_install(browser: String) -> Result<Value, String> {
    let Some(target) = extbrowsers::find(&browser) else {
        return Err(format!("unsupported browser: {browser}"));
    };
    let (port, token) = link();
    if token.is_empty() {
        return Err("bridge is not running".into());
    }
    let folder = dir();
    extbrowsers::write_files(&folder, port, &token)
        .map_err(|e| format!("write extension: {e}"))?;

    let version = extbrowsers::version(&target.exe);
    let flag_ok = extbrowsers::flag_supported(target.id, version.as_deref());
    let page = extbrowsers::extensions_page(target.id);
    let launched = {
        let mut cmd = crate::core::proc::hidden(&target.exe);
        cmd.arg(format!("--load-extension={}", folder.display()))
            // إعادة تفعيل العلم في النسخ الرسمية الحديثة (يُتجاهل حيث أُزيل نهائياً)
            .arg("--disable-features=DisableLoadExtensionCommandLineSwitch")
            .arg("--no-first-run")
            .arg("--no-default-browser-check")
            .arg(page);
        let mut child = cmd.spawn().map_err(|e| format!("launch failed: {e}"))?;
        std::thread::sleep(Duration::from_millis(700));
        // خروج سريع = نسخة تعمل مسبقاً استلمت الطلب، فالعلم لم يُطبَّق
        child.try_wait().map(|status| status.is_none()).unwrap_or(false)
    };

    Ok(json!({
        "ok": true,
        "browser": target.id,
        "name": target.name,
        "dir": folder.display().to_string(),
        "page": page,
        "launched": launched,
        "flag_ok": flag_ok,
    }))
}

/// فتح مجلد الإضافة في المستكشف (نسخ المسار اليدوي يبقى متاحاً في الواجهة).
#[tauri::command]
pub fn extension_reveal() -> Result<(), String> {
    let folder = dir();
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    tauri_plugin_opener::reveal_item_in_dir(&folder).map_err(|e| e.to_string())
}
