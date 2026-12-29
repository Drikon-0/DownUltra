//! اكتشاف متصفحات كروميوم المثبّتة + تجهيز مجلد الإضافة على القرص.
//! ⚠️ نقي من Tauri — المسارات من بيئة النظام، والملفات من `extension/` المضمومة.

use std::io;
use std::path::{Path, PathBuf};

/// متصفح مكتشف على هذا الجهاز.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Browser {
    pub id: &'static str,
    pub name: &'static str,
    pub exe: PathBuf,
}

/// (المعرّف، الاسم، المسار النسبي) تحت ProgramFiles / ProgramFiles(x86) / LocalAppData.
const CANDIDATES: [(&str, &str, &str); 7] = [
    ("chrome", "Google Chrome", "Google\\Chrome\\Application\\chrome.exe"),
    ("edge", "Microsoft Edge", "Microsoft\\Edge\\Application\\msedge.exe"),
    ("brave", "Brave", "BraveSoftware\\Brave-Browser\\Application\\brave.exe"),
    ("vivaldi", "Vivaldi", "Vivaldi\\Application\\vivaldi.exe"),
    ("opera", "Opera", "Programs\\Opera\\opera.exe"),
    ("chromium", "Chromium", "Chromium\\Application\\chrome.exe"),
    ("yandex", "Yandex Browser", "Yandex\\YandexBrowser\\Application\\browser.exe"),
];

/// جذور التثبيت الشائعة (المتغيّر الغائب يُتجاهل بلا خطأ).
fn roots() -> Vec<PathBuf> {
    ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"]
        .iter()
        .filter_map(|key| std::env::var_os(key).map(PathBuf::from))
        .collect()
}

/// المتصفحات المدعومة الموجودة فعلاً (بلا تكرار، بترتيب الشعبية).
pub fn detect() -> Vec<Browser> {
    let roots = roots();
    let mut found: Vec<Browser> = Vec::new();
    for (id, name, rel) in CANDIDATES {
        if found.iter().any(|b| b.id == id) {
            continue;
        }
        if let Some(exe) = roots.iter().map(|root| root.join(rel)).find(|p| p.is_file()) {
            found.push(Browser { id, name, exe });
        }
    }
    found
}

/// متصفح واحد بمعرّفه (None = غير مثبّت هنا).
pub fn find(id: &str) -> Option<Browser> {
    detect().into_iter().find(|b| b.id == id)
}

/// الإصدار من مجلد التثبيت ذي الاسم الرقمي (`Application\<version>\`).
pub fn version(exe: &Path) -> Option<String> {
    let dir = exe.parent()?;
    let mut best: Option<(Vec<u64>, String)> = None;
    for entry in std::fs::read_dir(dir).ok()?.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let nums: Vec<u64> = name.split('.').filter_map(|p| p.parse().ok()).collect();
        // اسم إصدار فقط: 4 مقاطع رقمية على الأقل
        if nums.len() < 2 || !name.chars().all(|c| c.is_ascii_digit() || c == '.') {
            continue;
        }
        if best.as_ref().map(|(b, _)| &nums > b).unwrap_or(true) {
            best = Some((nums, name));
        }
    }
    best.map(|(_, name)| name)
}

/// هل يقبل هذا المتصفح تحميل الإضافة بعلم `--load-extension`؟
/// كروم وإيدج الرسميّان أزالاه من الإصدار 137 (إعلان كروم، أبريل 2025).
pub fn flag_supported(id: &str, version: Option<&str>) -> bool {
    match id {
        "chrome" | "edge" => major(version).map(|m| m < 137).unwrap_or(false),
        _ => true,
    }
}

fn major(version: Option<&str>) -> Option<u64> {
    version?.split('.').next()?.parse().ok()
}

/// صفحة إدارة الإضافات في هذا المتصفح (تُفتح للتثبيت الدائم بنقرتين).
pub fn extensions_page(id: &str) -> &'static str {
    match id {
        "opera" => "opera://extensions/",
        _ => "chrome://extensions/",
    }
}

/// مجلد الإضافة المشترك: %APPDATA%/DownUltra/extension (يقرأه كل متصفح).
pub fn extension_dir() -> PathBuf {
    dirs::config_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("DownUltra")
        .join("extension")
}

const MANIFEST: &str = include_str!("../../extension/manifest.json");
const BACKGROUND: &str = include_str!("../../extension/background.js");
const CONTENT: &str = include_str!("../../extension/content.js");
// أيقونة البرنامج داخل الإضافة (نفس هوية التطبيق — تُرسم مرّة أعلى شريط المتصفح)
const ICON16: &[u8] = include_bytes!("../../extension/icons/16.png");
const ICON32: &[u8] = include_bytes!("../../extension/icons/32.png");
const ICON48: &[u8] = include_bytes!("../../extension/icons/48.png");
const ICON128: &[u8] = include_bytes!("../../extension/icons/128.png");
const VERSION: &str = env!("CARGO_PKG_VERSION");

/// رمز الجسر: يُقرأ من `token.txt` أو يُولَّد مرة واحدة ويُحفظ.
pub fn token(dir: &Path) -> io::Result<String> {
    let path = dir.join("token.txt");
    if let Ok(raw) = std::fs::read_to_string(&path) {
        let saved = raw.trim().to_string();
        if saved.len() >= 32 {
            return Ok(saved);
        }
    }
    std::fs::create_dir_all(dir)?;
    let seed = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0)
        ^ ((std::process::id() as u64) << 32);
    let generated = hex32(seed);
    std::fs::write(&path, format!("{generated}\n"))?;
    Ok(generated)
}

/// 32 خانة ست عشرية من مولّد خطّي (بلا اعتمادية عشوائية جديدة).
fn hex32(mut state: u64) -> String {
    if state == 0 {
        state = 0x1234_5678_9abc_def0;
    }
    let mut out = String::with_capacity(32);
    for round in 0..4u64 {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        let value = (state ^ round.wrapping_mul(0x9E37_79B9_7F4A_7C15)) as u32;
        out.push_str(&format!("{value:08x}"));
    }
    out
}

/// كتابة ملفات الإضافة + أيقوناتها + إعداد الجسر (لا تُلمس الملفات المطابقة).
pub fn write_files(dir: &Path, port: u16, token: &str) -> io::Result<()> {
    std::fs::create_dir_all(dir)?;
    write_if_changed(&dir.join("manifest.json"), MANIFEST)?;
    write_if_changed(&dir.join("background.js"), BACKGROUND)?;
    write_if_changed(&dir.join("content.js"), CONTENT)?;
    write_if_changed(&dir.join("version.txt"), &format!("{VERSION}\n"))?;
    let icons = dir.join("icons");
    std::fs::create_dir_all(&icons)?;
    write_if_changed_bytes(&icons.join("16.png"), ICON16)?;
    write_if_changed_bytes(&icons.join("32.png"), ICON32)?;
    write_if_changed_bytes(&icons.join("48.png"), ICON48)?;
    write_if_changed_bytes(&icons.join("128.png"), ICON128)?;
    sync_config(dir, port, token)
}

/// إعداد الجسر الذي تقرأه الإضافة عند كل نداء (يُحدَّث عند تغيّر المنفذ).
pub fn sync_config(dir: &Path, port: u16, token: &str) -> io::Result<()> {
    std::fs::create_dir_all(dir)?;
    let config = format!("{{\n  \"port\": {port},\n  \"token\": \"{token}\"\n}}\n");
    write_if_changed(&dir.join("config.json"), &config)
}

fn write_if_changed(path: &Path, content: &str) -> io::Result<()> {
    if let Ok(current) = std::fs::read_to_string(path) {
        if current == content {
            return Ok(());
        }
    }
    std::fs::write(path, content)
}

fn write_if_changed_bytes(path: &Path, content: &[u8]) -> io::Result<()> {
    if let Ok(current) = std::fs::read(path) {
        if current == content {
            return Ok(());
        }
    }
    std::fs::write(path, content)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp_dir(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!("downultra-ext-{name}-{}", std::process::id()))
    }

    #[test]
    fn only_chrome_below_137_keeps_the_flag() {
        assert!(flag_supported("chrome", Some("136.0.7100.0")));
        assert!(!flag_supported("chrome", Some("137.0.7151.120")));
        assert!(!flag_supported("edge", Some("140.0.1")));
        assert!(flag_supported("brave", Some("140.0.1")), "غير الرسمييّن ما زالوا يقبلونه");
        assert!(!flag_supported("chrome", None), "بلا إصدار = لا وعد");
    }

    #[test]
    fn version_reading_is_lenient_about_missing_dirs() {
        let missing = std::env::temp_dir().join("downultra-no-such-application");
        assert_eq!(version(&missing.join("chrome.exe")), None);
    }

    #[test]
    fn write_files_produces_a_working_extension_folder() {
        let dir = tmp_dir("files");
        let _ = std::fs::remove_dir_all(&dir);
        write_files(&dir, 47831, "abc123").expect("write");
        let manifest = std::fs::read_to_string(dir.join("manifest.json")).expect("manifest");
        assert!(manifest.contains("\"manifest_version\": 3"));
        assert!(manifest.contains("content.js"));
        let config = std::fs::read_to_string(dir.join("config.json")).expect("config");
        assert!(config.contains("\"port\": 47831"), "{config}");
        assert!(config.contains("\"token\": \"abc123\""), "{config}");
        assert!(dir.join("background.js").is_file());
        // MANIFEST يشير إلى الأيقونات: لا بدّ أن تكون مكتوبة فعلاً وإلا رفض المتصفح
        assert!(manifest.contains("icons/128.png"), "{manifest}");
        let icon = std::fs::read(dir.join("icons").join("128.png")).expect("icon");
        assert!(icon.starts_with(b"\x89PNG"), "أيقونة PNG حقيقية");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn token_is_generated_once_and_reused() {
        let dir = tmp_dir("token");
        let _ = std::fs::remove_dir_all(&dir);
        let first = token(&dir).expect("first");
        let second = token(&dir).expect("second");
        assert_eq!(first.len(), 32);
        assert_eq!(first, second, "الرمز يبقى بين تشغيلات التطبيق");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn detect_never_returns_the_same_browser_twice() {
        let list = detect();
        let mut ids: Vec<&str> = list.iter().map(|b| b.id).collect();
        let before = ids.len();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), before);
    }
}
