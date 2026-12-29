//! منطق محرك yt-dlp/ffmpeg: المنصة، روابط التنزيل، أسماء الملفات، فحص الإصدار.
//! ⚠️ نقي (بلا tauri) — كل وظيفة لها اختبار على مدخلات محقونة.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Target {
    YtDlp,
    Ffmpeg,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Platform {
    Windows,
    Macos,
    Linux,
}

impl Platform {
    pub fn current() -> Self {
        match std::env::consts::OS {
            "windows" => Platform::Windows,
            "macos" => Platform::Macos,
            _ => Platform::Linux,
        }
    }

    pub fn path_sep(self) -> char {
        if self == Platform::Windows {
            ';'
        } else {
            ':'
        }
    }
}

/// شكل الأصل المُنزَّل: ملف مباشر أو أرشيف يُفكّ.
/// `entry_suffix` لاحقة مسار الملف داخل الأرشيف (يُبحث باللاحقة لأن المجلد يحمل إصداراً).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Asset {
    Binary,
    Zip { entry_suffix: &'static str },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Source {
    pub url: String,
    pub asset: Asset,
}

impl Target {
    pub fn from_arg(s: &str) -> Option<Self> {
        match s {
            "ytdlp" => Some(Target::YtDlp),
            "ffmpeg" => Some(Target::Ffmpeg),
            _ => None,
        }
    }

    /// اسم الأمر/الملف بدون امتداد المنصة.
    pub fn base_name(self) -> &'static str {
        match self {
            Target::YtDlp => "yt-dlp",
            Target::Ffmpeg => "ffmpeg",
        }
    }

    /// اسم الملف على القرص حسب المنصة (‎.exe‎ على ويندوز).
    pub fn file_name(self, platform: Platform) -> String {
        let base = self.base_name();
        match platform {
            Platform::Windows => format!("{base}.exe"),
            _ => base.to_string(),
        }
    }

    /// رابط التنزيل الرسمي الثابت («latest») حسب المنصة.
    /// Linux + ffmpeg غير مدعوم تلقائياً (أرشيف tar.xz) — يُضبط مسار يدوياً.
    pub fn source(self, platform: Platform) -> Result<Source, String> {
        const GH: &str = "https://github.com/yt-dlp/yt-dlp/releases/latest/download";
        match (self, platform) {
            (Target::YtDlp, Platform::Windows) => Ok(Source {
                url: format!("{GH}/yt-dlp.exe"),
                asset: Asset::Binary,
            }),
            (Target::YtDlp, Platform::Macos) => Ok(Source {
                url: format!("{GH}/yt-dlp_macos"),
                asset: Asset::Binary,
            }),
            (Target::YtDlp, Platform::Linux) => Ok(Source {
                url: format!("{GH}/yt-dlp_linux"),
                asset: Asset::Binary,
            }),
            (Target::Ffmpeg, Platform::Windows) => Ok(Source {
                url: "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip".into(),
                asset: Asset::Zip {
                    entry_suffix: "bin/ffmpeg.exe",
                },
            }),
            (Target::Ffmpeg, Platform::Macos) => Ok(Source {
                url: "https://evermeet.cx/ffmpeg/getrelease/zip".into(),
                asset: Asset::Zip { entry_suffix: "ffmpeg" },
            }),
            (Target::Ffmpeg, Platform::Linux) => {
                Err("auto-install for ffmpeg is not supported on Linux yet; set a manual path".into())
            }
        }
    }

    /// كل مصادر التنزيل بالترتيب: الرسمي أولاً ثم احتياطي عند فشله.
    ///
    /// سبب الوجود (2026-11-28): نسخة مثبَّتة بلا ffmpeg لا تضغط ولا ترسم طيفاً،
    /// وشبكات كثيرة تحجب gyan.dev. BtbN على GitHub هو نفس مضيف yt-dlp الذي
    /// ينجح عادة، فأصبح لـffmpeg مصدران يُجرَّبان واحداً بعد الآخر.
    pub fn sources(self, platform: Platform) -> Result<Vec<Source>, String> {
        let mut list = vec![self.source(platform)?];
        if self == Target::Ffmpeg && platform == Platform::Windows {
            list.push(Source {
                url: "https://github.com/BtbN/FFmpeg-Builds/releases/latest/download/ffmpeg-master-latest-win64-gpl.zip"
                    .into(),
                asset: Asset::Zip {
                    entry_suffix: "bin/ffmpeg.exe",
                },
            });
        }
        Ok(list)
    }
}

/// مجلد تثبيت الأدوات: **بجانب ملف البرنامج نفسه** `<dir>/engine` —
/// (طلب المالك 2026-10-25: لا مناطق خارجية خارج مجلد البرنامج).
/// المسار يُحقن من المستدعي فتُختبر الوظيفة بلا اعتماد على البيئة.
pub fn engine_dir_beside(exe: &Path) -> PathBuf {
    exe.parent().unwrap_or(Path::new(".")).join("engine")
}

/// مجلد الأدوات الفعلي: بجانب البرنامج حين يكون مجلده قابلاً للكتابة
/// (تطوير/نسخة محمولة)، وإلا مجلد بيانات المستخدم.
///
/// السبب (قياس 2026-11-28): التثبيت `perMachine` يضع البرنامج في
/// `C:\Program Files\DownUltra` وهو غير قابل للكتابة لمستخدم عادي، فكان تنزيل
/// yt-dlp/ffmpeg يفشل بـ`Access denied` على أي جهاز آخر — أي أن النسخة
/// المثبَّتة لا تشبه نسخة التطوير. النتيجة هنا أن الأدوات تذهب حيث يمكن الكتابة.
pub fn engine_dir_for(exe: &Path, local_app: &Path, beside_writable: bool) -> PathBuf {
    if beside_writable {
        engine_dir_beside(exe)
    } else {
        local_app.join("DownUltra").join("engine")
    }
}

/// قراءة إصدار yt-dlp من سطره الأول — يقبل الشكلين:
/// `yt-dlp 2025.11.10 …` (قديم) و`2026.10.21` (الإصدارات الحديثة وحدها).
pub fn parse_ytdlp_version(stdout: &str) -> Option<String> {
    let mut toks = stdout.lines().next()?.split_whitespace();
    let first = toks.next()?;
    let version = if first.chars().next()?.is_ascii_digit() {
        first
    } else {
        toks.next()?
    };
    if version.chars().next()?.is_ascii_digit() {
        Some(version.to_string())
    } else {
        None
    }
}

/// قراءة إصدار ffmpeg: `ffmpeg version 7.1-essentials_build-… Copyright …`.
pub fn parse_ffmpeg_version(stdout: &str) -> Option<String> {
    let rest = &stdout[stdout.find("version ")? + "version ".len()..];
    let version = rest.split_whitespace().next()?;
    if version.chars().next()?.is_ascii_variable_digit() {
        Some(version.to_string())
    } else {
        None
    }
}

/// بحث عن binary على PATH — القيمة والفصل يُحقنان فتُختبر بلا اعتماد على البيئة.
pub fn find_in_paths(name: &str, path_value: &str, sep: char) -> Option<PathBuf> {
    path_value
        .split(sep)
        .filter(|dir| !dir.is_empty())
        .map(|dir| Path::new(dir).join(name))
        .find(|candidate| candidate.is_file())
}

/// تشغيل `--version` على binary موثوق وقراءة إصداره (‎None‎ لو تعذّر التشغيل).
/// ⚠️ مكلفة (‎≈3 ث): لا تُستدعى إلا من شاشة الإعدادات عبر كاش 10 دقائق.
/// كيف وُجدت الأداة — نفس قيم واجهة `resolve`: manual / auto / system / missing.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    Manual,
    Auto,
    System,
    Missing,
}

impl Mode {
    pub fn as_str(self) -> &'static str {
        match self {
            Mode::Manual => "manual",
            Mode::Auto => "auto",
            Mode::System => "system",
            Mode::Missing => "missing",
        }
    }
}

/// حلّ مسار الأداة **بلا تشغيل أي عملية خارجية** (يدوي ثم تلقائي ثم PATH ثم مفقود).
///
/// كانت هذه الخطوة داخل `resolve_target` مقرونةً بـ`check_version`، فكان كل أمر
/// يدفع ثمن `--version` (نحو 3 ثوانٍ على ويندوز: PyInstaller أحادي يفكّ ~18 م.ب)
/// ثم يرمي الناتج. الآن الفصل صريح: هنا مسار فقط، والإصدار مسؤولية شاشة الإعدادات.
pub fn resolve_path(
    manual: Option<&str>,
    auto: PathBuf,
    name: &str,
    path_value: &str,
    sep: char,
) -> (Mode, Option<PathBuf>) {
    // مسار يدوي فارغ أو مسافات = غير مضبوط (لا يُبلَّغ عنه «مفقود» بمسار فارغ)
    if let Some(m) = manual.map(str::trim).filter(|m| !m.is_empty()) {
        return (Mode::Manual, Some(PathBuf::from(m)));
    }
    if auto.is_file() {
        return (Mode::Auto, Some(auto));
    }
    match find_in_paths(name, path_value, sep) {
        Some(p) => (Mode::System, Some(p)),
        None => (Mode::Missing, None),
    }
}

pub fn check_version(target: Target, path: &Path) -> Option<String> {
    let output = crate::core::proc::hidden(path).arg("--version").output().ok()?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    match target {
        Target::YtDlp => parse_ytdlp_version(&stdout),
        Target::Ffmpeg => parse_ffmpeg_version(&stdout),
    }
}

trait IsAsciiVariableDigit {
    fn is_ascii_variable_digit(self) -> bool;
}
impl IsAsciiVariableDigit for char {
    fn is_ascii_variable_digit(self) -> bool {
        self.is_ascii_digit()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ytdlp_urls_and_assets_per_platform() {
        let win = Target::YtDlp.source(Platform::Windows).unwrap();
        assert!(win.url.ends_with("/yt-dlp.exe"));
        assert_eq!(win.asset, Asset::Binary);

        let mac = Target::YtDlp.source(Platform::Macos).unwrap();
        assert!(mac.url.ends_with("/yt-dlp_macos"));

        let linux = Target::YtDlp.source(Platform::Linux).unwrap();
        assert!(linux.url.ends_with("/yt-dlp_linux"));
    }

    #[test]
    fn ffmpeg_windows_is_a_zip_resolved_by_suffix() {
        let src = Target::Ffmpeg.source(Platform::Windows).unwrap();
        assert!(src.url.contains("gyan.dev"));
        assert_eq!(
            src.asset,
            Asset::Zip {
                entry_suffix: "bin/ffmpeg.exe"
            }
        );
    }

    #[test]
    fn ffmpeg_on_linux_falls_back_to_manual_path() {
        let err = Target::Ffmpeg.source(Platform::Linux).unwrap_err();
        assert!(err.contains("manual path"));
    }

    #[test]
    fn file_names_follow_platform() {
        assert_eq!(
            Target::YtDlp.file_name(Platform::Windows),
            "yt-dlp.exe".to_string()
        );
        assert_eq!(Target::Ffmpeg.file_name(Platform::Macos), "ffmpeg".to_string());
    }

    #[test]
    fn parses_real_ytdlp_output() {
        assert_eq!(
            parse_ytdlp_version("yt-dlp 2025.11.10+gitdeadbeef\nExtractors…\n"),
            Some("2025.11.10+gitdeadbeef".to_string())
        );
        // الإصدارات الحديثة تطبع رقم الإصدار وحده (حقيقة من النسخة المُنزَّلة 2026.10.21)
        assert_eq!(
            parse_ytdlp_version("2026.10.21\r\n"),
            Some("2026.10.21".to_string())
        );
        assert_eq!(parse_ytdlp_version(""), None);
        assert_eq!(parse_ytdlp_version("usage: yt-dlp [OPTIONS] URL"), None);
    }

    #[test]
    fn parses_real_ffmpeg_output() {
        let sample = "ffmpeg version 7.1-essentials_build-www.gyan.dev Copyright (c) 2000-2024 the FFmpeg developers\n";
        assert_eq!(
            parse_ffmpeg_version(sample),
            Some("7.1-essentials_build-www.gyan.dev".to_string())
        );
        assert_eq!(parse_ffmpeg_version("garbage"), None);
    }

    #[test]
    fn finds_binary_on_an_injected_path() {
        // ملف حقيقي موجود فعلاً: نستخدم ملف هذا الاختبار عبر مجلده المعروف نسبياً
        let dir = std::env::temp_dir();
        let name = format!("du-engine-test-{}", std::process::id());
        let file = dir.join(&name);
        std::fs::write(&file, b"x").unwrap();

        // فاصل PATH يجب ألا يظهر داخل المسارات نفسها (':' داخل حرف قرص ويندوز)
        let sep = Platform::current().path_sep();
        let path_value = format!("/nonexistent{sep}{}", dir.display());
        let found = find_in_paths(&name, &path_value, sep);
        assert_eq!(found.as_deref(), Some(file.as_path()));

        assert!(find_in_paths("definitely-missing-binary", &path_value, sep).is_none());
        let _ = std::fs::remove_file(&file);
    }

    #[test]
    fn engine_dir_falls_back_to_user_data_when_program_dir_is_read_only() {
        let exe = Path::new("C:/Program Files/DownUltra/downultra.exe");
        let local = Path::new("C:/Users/u/AppData/Local");
        assert_eq!(
            engine_dir_for(exe, local, true),
            Path::new("C:/Program Files/DownUltra/engine")
        );
        assert_eq!(
            engine_dir_for(exe, local, false),
            Path::new("C:/Users/u/AppData/Local/DownUltra/engine")
        );
    }

    #[test]
    fn engine_dir_is_beside_the_program_folder() {
        assert_eq!(
            engine_dir_beside(Path::new("C:/Apps/DownUltra/downultra.exe")),
            Path::new("C:/Apps/DownUltra/engine")
        );
        // بلا دليل: مجلد نسبي اسمه engine (لا يهرب إلى مكان خارجي)
        assert_eq!(engine_dir_beside(Path::new("downultra.exe")), Path::new("engine"));
    }

    #[test]
    fn mode_names_match_the_ui_contract() {
        assert_eq!(Mode::Manual.as_str(), "manual");
        assert_eq!(Mode::Auto.as_str(), "auto");
        assert_eq!(Mode::System.as_str(), "system");
        assert_eq!(Mode::Missing.as_str(), "missing");
    }

    #[test]
    fn resolve_path_prefers_manual_then_auto_then_path() {
        let dir = std::env::temp_dir();
        let name = format!("du-resolve-{}", std::process::id());
        let auto = dir.join(&name);
        let sep = Platform::current().path_sep();

        // 1) اليدوي يفوز دائماً — بلا لمس القرص
        let (mode, path) = resolve_path(Some("C:/manual/yt-dlp.exe"), auto.clone(), &name, "", sep);
        assert_eq!(mode, Mode::Manual);
        assert_eq!(path.as_deref(), Some(Path::new("C:/manual/yt-dlp.exe")));

        // 2) اليدوي الفارغ ليس مساراً
        let (mode, path) = resolve_path(Some("   "), auto.clone(), &name, "", sep);
        assert_eq!(mode, Mode::Missing);
        assert!(path.is_none());

        // 3) التلقائي بجانب البرنامج إن وُجد الملف
        std::fs::write(&auto, b"x").unwrap();
        let (mode, path) = resolve_path(None, auto.clone(), &name, "/nonexistent", sep);
        assert_eq!(mode, Mode::Auto);
        assert_eq!(path.as_deref(), Some(auto.as_path()));

        // 4) PATH آخر الخيارات (ملف آخر في مجلد غير مجلد المحرك)
        let on_path = dir.join(format!("du-path-{}", std::process::id()));
        std::fs::write(&on_path, b"x").unwrap();
        let path_value = format!("/nonexistent{sep}{}", dir.display());
        std::fs::remove_file(&auto).unwrap();
        let (mode, path) = resolve_path(
            None,
            auto.clone(),
            on_path.file_name().unwrap().to_str().unwrap(),
            &path_value,
            sep,
        );
        assert_eq!(mode, Mode::System);
        assert_eq!(path.as_deref(), Some(on_path.as_path()));

        let _ = std::fs::remove_file(&on_path);
        let _ = std::fs::remove_file(&auto);
    }

    #[test]
    fn resolve_path_runs_no_external_process() {
        // مسار يدوي غير موجود: يُعاد كما هو فوراً — لا فحص إصدار ولا عملية خارجية
        let start = std::time::Instant::now();
        let (mode, path) = resolve_path(
            Some("C:/definitely/not/here.exe"),
            PathBuf::from("C:/also/not/here.exe"),
            "yt-dlp.exe",
            "",
            ';',
        );
        assert_eq!(mode, Mode::Manual);
        assert_eq!(path.as_deref(), Some(Path::new("C:/definitely/not/here.exe")));
        assert!(start.elapsed() < std::time::Duration::from_millis(200));
    }

    #[test]
    fn target_from_arg_is_strict() {
        assert_eq!(Target::from_arg("ytdlp"), Some(Target::YtDlp));
        assert_eq!(Target::from_arg("ffmpeg"), Some(Target::Ffmpeg));
        assert_eq!(Target::from_arg("evil"), None);
    }
}
