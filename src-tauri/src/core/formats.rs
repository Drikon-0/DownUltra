//! صيغ الخروج في الضاغط (طلب المالك 2026-11-11: اختيار الصيغة عند الإفلات).
//! فُصلت عن `compress.rs` بحدود الأسطر (PLAN §9) — قيم ثابتة بلا حالة:
//! أي كود يريد «صيغة الخروج» يقرأها من هنا، والوسائط تُبنى في `compress::args`.
//! ⚠️ نقي من tauri: لا عمليات ولا واجهة.

use crate::core::encode::Quality;
use std::path::{Path, PathBuf};

/// صيغة الملف الناتج — الافتراضي `Mp4` كما كان قبل إضافة الاختيار.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
    Mp4,
    Mkv,
    WebM,
    Mp3,
}

impl Format {
    /// مفتاح الواجهة ("mp4" الافتراضي لأي قيمة غير معروفة).
    pub fn from_key(key: &str) -> Self {
        match key.trim().to_ascii_lowercase().as_str() {
            "mkv" => Self::Mkv,
            "webm" | "web" => Self::WebM,
            "mp3" | "audio" => Self::Mp3,
            _ => Self::Mp4,
        }
    }

    pub fn key(self) -> &'static str {
        match self {
            Self::Mp4 => "mp4",
            Self::Mkv => "mkv",
            Self::WebM => "webm",
            Self::Mp3 => "mp3",
        }
    }

    /// امتداد الملف النهائي (والمؤقّت).
    pub fn ext(self) -> &'static str {
        self.key()
    }

    /// هل يُحذف الأصل بعد نجاح الضغط؟ استخراج الصوت (mp3) يُبقي الفيديو دائماً —
    /// حذف فيديو مقابل صوتٍ مستخرج خسارة بيانات لا تُقبل تلقائياً.
    pub fn removes_source(self) -> bool {
        self != Self::Mp3
    }
}

/// وصف ملف يعرضه الضاغط قبل بدء العمل (اسم·حجم·هل يُضغط).
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct FileInfo {
    pub path: String,
    pub name: String,
    pub size: u64,
    /// فيديو قابل للضغط — الصوت/الأرشيف يُعرض لكن لا يُضغط.
    pub video: bool,
}

/// وصف ملف واحد للعرض. لا يفشل أبداً: مسار مفقود يعود بحجم صفر و`video: false`.
pub fn file_info(path: &Path) -> FileInfo {
    let size = std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    FileInfo {
        path: path.to_string_lossy().to_string(),
        name: path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or_default()
            .to_string(),
        size,
        video: path.is_file() && is_video_path(path),
    }
}

/// الامتدادات التي يقبلها الضاغط ومنتقي ملفاته (بلا نقطة) — مصدر واحد للحقيقة.
pub const VIDEO_EXTS: [&str; 9] = [
    "mp4", "mkv", "webm", "mov", "avi", "flv", "ts", "m4v", "wmv",
];

/// هل الملف فيديو يستحق الضغط؟ (الصوت فقط يُترك بلا إعادة ترميز)
pub fn is_video_path(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .is_some_and(|ext| VIDEO_EXTS.contains(&ext.as_str()))
}

/// مسار نسخة جديدة بجانب الأصل: `clip.compressed.mp4`، ولو كان الاسم مشغولاً
/// فـ`clip.compressed (2).mp4` — فلا يُستبدل أي ملف قديم في وضع «أبقِ الأصل»
/// (الضاغط اليدوي وحده؛ التحميل التلقائي يستبدل الأصل كما هو عبر `final_path`).
pub fn labelled_path(input: &Path, fmt: Format) -> PathBuf {
    let stem = input.file_stem().and_then(|s| s.to_str()).unwrap_or("video");
    let dir = input.parent().unwrap_or_else(|| Path::new("."));
    let mut path = dir.join(format!("{stem}.compressed.{}", fmt.ext()));
    let mut n = 2;
    while path.exists() && n <= 500 {
        path = dir.join(format!("{stem}.compressed ({n}).{}", fmt.ext()));
        n += 1;
    }
    path
}

/// ‎crf‎ لـ VP9: مقياسه ‎0..63‎ (أعلى = أصغر حجماً) — ما يعادل ‎x264 20/22/24‎.
pub fn vp9_crf(q: Quality) -> &'static str {
    match q {
        Quality::Max => "30",
        Quality::High => "33",
        Quality::Balanced => "36",
    }
}

/// جودة MP3 متغيّرة (‎-q:a 0‎ أفضل … ‎4‎ أصغر).
pub fn mp3_q(q: Quality) -> &'static str {
    match q {
        Quality::Max => "0",
        Quality::High => "2",
        Quality::Balanced => "4",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_map_to_formats_and_default_to_mp4() {
        assert_eq!(Format::from_key("MKV"), Format::Mkv);
        assert_eq!(Format::from_key(" webm "), Format::WebM);
        assert_eq!(Format::from_key("mp3"), Format::Mp3);
        assert_eq!(Format::from_key("anything"), Format::Mp4, "الافتراضي mp4");
        assert_eq!(Format::Mp3.ext(), "mp3");
        assert_eq!(Format::WebM.key(), "webm");
    }

    #[test]
    fn audio_extraction_keeps_the_source_but_video_formats_replace_it() {
        assert!(!Format::Mp3.removes_source());
        assert!(Format::Mp4.removes_source());
        assert!(Format::Mkv.removes_source() && Format::WebM.removes_source());
    }

    #[test]
    fn temp_and_final_paths_stay_beside_the_source() {
        use crate::core::compress::{final_path, temp_path};
        let t = temp_path(Path::new("C:/v/My Clip [id].webm"), Format::Mp4);
        assert_eq!(t, PathBuf::from("C:/v/.My Clip [id].x264.part.mp4"));
        assert_eq!(
            final_path(Path::new("C:/v/My Clip [id].webm"), Format::Mp4),
            PathBuf::from("C:/v/My Clip [id].mp4")
        );
        assert_eq!(
            final_path(Path::new("C:/v/My Clip [id].mp4"), Format::Mp4),
            PathBuf::from("C:/v/My Clip [id].mp4"),
            "mp4 يبقى مكانه (الاستبدال داخلي)"
        );
        // صيغة مختارة تغيّر الامتدادين معاً (مؤقّت ونهائي)
        assert_eq!(
            temp_path(Path::new("C:/v/a.mp4"), Format::WebM),
            PathBuf::from("C:/v/.a.x264.part.webm")
        );
        assert_eq!(
            final_path(Path::new("C:/v/a.mp4"), Format::Mp3),
            PathBuf::from("C:/v/a.mp3")
        );
    }

    #[test]
    fn copy_path_gets_a_label_and_never_collides() {
        let dir = std::env::temp_dir().join("du-labelled-path");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let src = dir.join("clip.mp4");
        std::fs::write(&src, b"x").unwrap();
        let first = labelled_path(&src, Format::Mp4);
        assert_eq!(first, dir.join("clip.compressed.mp4"));
        std::fs::write(&first, b"y").unwrap();
        assert_eq!(
            labelled_path(&src, Format::Mp4),
            dir.join("clip.compressed (2).mp4"),
            "الاسم المشغول لا يُستبدل"
        );
        assert_eq!(
            labelled_path(&src, Format::WebM),
            dir.join("clip.compressed.webm")
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn quality_maps_to_encoder_scale() {
        assert_eq!(vp9_crf(Quality::Max), "30");
        assert_eq!(vp9_crf(Quality::Balanced), "36");
        assert_eq!(mp3_q(Quality::High), "2");
        assert_eq!(mp3_q(Quality::Max), "0");
    }
}
