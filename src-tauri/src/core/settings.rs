//! إعدادات التطبيق: نموذج + تحميل/حفظ JSON على مسار يمرّره المستدعي.
//! ⚠️ نقي (بلا tauri) — المسارات تُحقن من طبقة الأوامر.

use serde::{Deserialize, Serialize};
use std::io;
use std::path::Path;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    /// مسار يدوي اختياري لـ yt-dlp (يتفوّق على النسخة التلقائية عند وجوده)
    pub ytdlp_path: Option<String>,
    /// مسار يدوي اختياري لـ ffmpeg
    pub ffmpeg_path: Option<String>,
    /// مجلد حفظ التنزيلات الافتراضي (يتخلى عنه المستخدم لاحقاً إن فُتح محرر الملفات)
    pub output_dir: Option<String>,
    /// هل يُفضَّل binary موجود على PATH قبل نسخة التطبيق التلقائية؟
    pub prefer_system_binaries: bool,
    /// تقطيعات متوازية لyt-dlp ‎(-N)‎: 1..=64 (أثرها على HLS/DASH فقط).
    pub concurrent_fragments: u32,
    /// سقف التحميلات المتزامنة في الطابور: 1..=16 (IDM الافتراضي = 8، نبدأ 4).
    pub max_active: u32,
    /// حدّ سرعة `--limit-rate` (‎64K‎ … ‎25M‎) أو بلا حدّ.
    pub limit_rate: Option<String>,
    /// ضغط تلقائي بـ x264 بعد كل تحميل فيديو (طلب المالك 2026-10-31).
    pub compress_x264: bool,
    /// جودة الضغط: max · high · balanced (طلب المالك 2026-11-06 — الجودة أولاً).
    pub compress_quality: String,
    /// محرّك الترميز: cpu · gpu · auto (auto = الأسرع المقاس).
    pub compress_engine: String,
    /// نتيجة آخر اختبار سرعة: "cpu" أو "gpu" — يستخدمها وضع auto.
    pub compress_engine_faster: Option<String>,
    /// إشعار اكتمال التحميل في زاوية الشاشة (طلب المالك 2026-11-06).
    pub notify_enabled: bool,
    /// نغمة الإشعار مع ظهوره — منفصلة كي يُسكت الصوت مع بقاء البطاقة.
    pub notify_sound: bool,
    /// نغمة الإشعار المختارة: chime · bell · pop · alert (طلب المالك 2026-11-06).
    pub notify_voice: String,
    /// قوة الصوت 0..=100 — القيمة القديمة (مستوى ثابت خافت) لم تكن كافية.
    pub notify_volume: u32,
}

impl Default for Settings {
    /// الافتراضيات المعلنة — لا صفر أبداً (صفر = «بلا تقطيع/بلا سقف» فساد).
    fn default() -> Self {
        Self {
            ytdlp_path: None,
            ffmpeg_path: None,
            output_dir: None,
            prefer_system_binaries: false,
            concurrent_fragments: crate::core::download::CONCURRENT_FRAGMENTS,
            // رقم واحد للسقف (‎core::queue::MAX_CONCURRENT‎) — لا تكرار صامت
            max_active: crate::core::queue::MAX_CONCURRENT as u32,
            limit_rate: None,
            compress_x264: false,
            compress_quality: "high".into(),
            compress_engine: "auto".into(),
            compress_engine_faster: None,
            notify_enabled: true,
            notify_sound: true,
            notify_voice: "chime".into(),
            notify_volume: 70,
        }
    }
}

impl Settings {
    /// ملف مفقود = الإعدادات الافتراضية؛ ملف تالف = خطأ صريح لا ابتلاع صامت.
    pub fn load(path: &Path) -> io::Result<Self> {
        match std::fs::read_to_string(path) {
            Ok(raw) => serde_json::from_str(&raw)
                .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e.to_string())),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Self::default()),
            Err(e) => Err(e),
        }
    }

    pub fn save(&self, path: &Path) -> io::Result<()> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let json = serde_json::to_string_pretty(self)
            .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e.to_string()))?;
        std::fs::write(path, json)
    }

    /// فحص المدخلات قبل القبول: مسارات يدوية إن وُجدت لا تكون فراغاً/مسافة فقط.
    pub fn validation_errors(&self) -> Vec<&'static str> {
        let mut errs = Vec::new();
        for (value, label) in [
            (self.ytdlp_path.as_deref(), "ytdlp_path"),
            (self.ffmpeg_path.as_deref(), "ffmpeg_path"),
            (self.output_dir.as_deref(), "output_dir"),
        ] {
            if let Some(v) = value {
                if v.trim().is_empty() {
                    errs.push(match label {
                        "ytdlp_path" => "ytdlp_path must not be blank",
                        "ffmpeg_path" => "ffmpeg_path must not be blank",
                        _ => "output_dir must not be blank",
                    });
                }
            }
        }
        if !(1..=64).contains(&self.concurrent_fragments) {
            errs.push("concurrent_fragments must be 1..=64");
        }
        if !(1..=16).contains(&self.max_active) {
            errs.push("max_active must be 1..=16");
        }
        if let Some(rate) = self.limit_rate.as_deref() {
            if !is_valid_rate(rate) {
                errs.push("limit_rate must look like 64K, 1.25M or 25M");
            }
        }
        if self.notify_volume > 100 {
            errs.push("notify_volume must be 0..=100");
        }
        if !matches!(self.notify_voice.as_str(), "chime" | "bell" | "pop" | "alert") {
            errs.push("notify_voice must be chime, bell, pop or alert");
        }
        errs
    }

    /// مسارات يدوية فارغة تُعامَل كغير مضبوطة، وغيرها يُقصّت حوافّه (تنظيف قبل الحفظ).
    pub fn normalized(mut self) -> Self {
        let clean = |v: &mut Option<String>| {
            match v.as_deref() {
                Some(s) if s.trim().is_empty() => *v = None,
                Some(s) => *v = Some(s.trim().to_string()),
                None => {}
            }
        };
        clean(&mut self.ytdlp_path);
        clean(&mut self.ffmpeg_path);
        clean(&mut self.output_dir);
        clean(&mut self.limit_rate);
        self
    }
}

/// حدّ سرعة صالح كما يقبله yt-dlp: رقم (مع عشرية اختيارية) + وحدة K/M/G اختيارية.
fn is_valid_rate(raw: &str) -> bool {
    let s = raw.trim();
    if s.is_empty() {
        return false;
    }
    let s = s.strip_suffix(['K', 'M', 'G']).unwrap_or(s);
    let digits = |t: &str| !t.is_empty() && t.bytes().all(|b| b.is_ascii_digit());
    match s.split_once('.') {
        Some((a, b)) => digits(a) && digits(b),
        None => digits(s),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn tmp_file(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!("downultra-test-{name}-{}.json", std::process::id()))
    }

    #[test]
    fn missing_file_yields_defaults() {
        let path = tmp_file("missing");
        let _ = std::fs::remove_file(&path);
        let s = Settings::load(&path).expect("missing file must not error");
        assert_eq!(s, Settings::default());
        assert!(!s.prefer_system_binaries);
    }

    #[test]
    fn save_then_load_roundtrip() {
        let path = tmp_file("roundtrip");
        let original = Settings {
            ytdlp_path: Some("C:\\tools\\yt-dlp.exe".into()),
            ffmpeg_path: Some("C:\\tools\\ffmpeg.exe".into()),
            output_dir: Some("D:\\Downloads".into()),
            prefer_system_binaries: true,
            concurrent_fragments: 8,
            max_active: 6,
            limit_rate: Some("1.25M".into()),
            compress_x264: true,
            compress_quality: "max".into(),
            compress_engine: "gpu".into(),
            compress_engine_faster: Some("gpu".into()),
            notify_enabled: false,
            notify_sound: false,
            notify_voice: "bell".into(),
            notify_volume: 42,
        };
        original.save(&path).expect("save");
        let loaded = Settings::load(&path).expect("load");
        assert_eq!(loaded, original);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn invalid_json_is_an_explicit_error() {
        let path = tmp_file("invalid");
        std::fs::write(&path, "{ not json").expect("write");
        let err = Settings::load(&path).expect_err("must fail loudly");
        assert_eq!(err.kind(), io::ErrorKind::InvalidData);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn blank_manual_paths_fail_validation_and_normalize_to_none() {
        let s = Settings {
            ytdlp_path: Some("   ".into()),
            ffmpeg_path: None,
            output_dir: Some(" D:\\out ".into()),
            prefer_system_binaries: false,
            ..Settings::default()
        };
        assert_eq!(s.validation_errors(), vec!["ytdlp_path must not be blank"]);
        let n = s.normalized();
        assert_eq!(n.ytdlp_path, None);
        assert_eq!(n.output_dir.as_deref(), Some("D:\\out"));
    }

    #[test]
    fn connection_defaults_are_usable_not_zero() {
        let s = Settings::default();
        assert_eq!(s.concurrent_fragments, 5);
        assert_eq!(s.max_active, 4);
        assert_eq!(s.limit_rate, None);
        assert!(!s.compress_x264, "الضغط مطفأ افتراضياً — قرار المستخدم");
    }

    #[test]
    fn connection_settings_validate_ranges_and_rate_shape() {
        let bad = Settings {
            concurrent_fragments: 0,
            max_active: 99,
            limit_rate: Some("fast".into()),
            ..Settings::default()
        };
        let errs = bad.validation_errors();
        assert!(errs.iter().any(|e| e.contains("concurrent")), "{errs:?}");
        assert!(errs.iter().any(|e| e.contains("max_active")), "{errs:?}");
        assert!(errs.iter().any(|e| e.contains("limit_rate")), "{errs:?}");
        let good = Settings {
            limit_rate: Some("1.25M".into()),
            ..Settings::default()
        };
        assert!(good.validation_errors().is_empty());
        let empty = Settings { limit_rate: Some("  ".into()), ..Settings::default() };
        assert_eq!(empty.normalized().limit_rate, None, "حدّ فارغ → بلا حدّ");
    }

    #[test]
    fn unknown_fields_do_not_break_loading() {
        let path = tmp_file("extra");
        std::fs::write(&path, r#"{"future_flag": true}"#).expect("write");
        let s = Settings::load(&path).expect("tolerant load");
        assert_eq!(s, Settings::default());
        let _ = std::fs::remove_file(&path);
    }
}
