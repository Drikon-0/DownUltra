//! نسخة MP4 مؤقتة لمقطع محلي لا يشغّله WebView2 (MKV/AVI وحاويات مشابهة):
//! النسخ المباشر (`-c copy`) يصلح الحاوية بسرعة بلا إعادة ترميز، وإن رفض
//! ffmpeg النسخَ المباشر يُعاد الترميز إلى H.264/AAC (أبطأ لكنه يعمل دائماً).
//! ⚠️ نقي من tauri — بناء الوسائط وتشغيل ffmpeg قابلان للاختبار هنا.

use std::path::{Path, PathBuf};

/// اسم ملف النسخة: اسم الملف الأصلي + بصمة حجمه وتاريخ تعديله (لا تصادم).
pub fn file_name(input: &Path) -> String {
    let stem = input
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("clip");
    let safe: String = stem
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '-' || c == '_' || c == ' ' {
                c
            } else {
                '_'
            }
        })
        .take(48)
        .collect();
    format!("{}-{:016x}.mp4", safe.trim(), stamp(input))
}

/// بصمة FNV-1a على المسار + الحجم + زمن التعديل.
fn stamp(path: &Path) -> u64 {
    let meta = std::fs::metadata(path).ok();
    let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
    let secs = meta
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    let mut feed = |b: u8| {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x100_0000_01b3);
    };
    for b in path.to_string_lossy().bytes() {
        feed(b);
    }
    for b in size.to_le_bytes().iter().chain(secs.to_le_bytes().iter()) {
        feed(*b);
    }
    hash
}

/// وسائط النسخ المباشر: حاوية mp4 قابلة للبحث من أول بايت.
pub fn args(input: &Path, out: &Path) -> Vec<String> {
    let mut v: Vec<String> = [
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    v.push(input.display().to_string());
    v.extend(
        [
            "-map",
            "0:v:0?",
            "-map",
            "0:a:0?",
            "-sn",
            "-dn",
            "-c:v",
            "copy",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-movflags",
            "+faststart",
        ]
        .iter()
        .map(|s| s.to_string()),
    );
    v.push(out.display().to_string());
    v
}

/// وسائط إعادة الترميز الاحتياطية (مقطع بترميز لا يفهمه WebView2).
pub fn transcode_args(input: &Path, out: &Path) -> Vec<String> {
    let mut v: Vec<String> = ["-y", "-hide_banner", "-loglevel", "error", "-i"]
        .iter()
        .map(|s| s.to_string())
        .collect();
    v.push(input.display().to_string());
    v.extend(
        [
            "-map",
            "0:v:0?",
            "-map",
            "0:a:0?",
            "-sn",
            "-dn",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "22",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-b:a",
            "160k",
            "-movflags",
            "+faststart",
        ]
        .iter()
        .map(|s| s.to_string()),
    );
    v.push(out.display().to_string());
    v
}

/// إنتاج النسخة: نسخ مباشر أولاً ثم إعادة ترميز عند الفشل. يعيد مسار النسخة.
pub fn to_mp4(ffmpeg: &Path, input: &Path, out: &Path) -> Result<PathBuf, String> {
    if let Some(dir) = out.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("remux cache: {e}"))?;
    }
    let run = |a: Vec<String>| -> bool {
        crate::core::proc::hidden(ffmpeg)
            .args(a)
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
    };
    let ok = run(args(input, out));
    let done = ok && out.is_file() && std::fs::metadata(out).map(|m| m.len() > 0).unwrap_or(false);
    if done {
        return Ok(out.to_path_buf());
    }
    if !run(transcode_args(input, out)) {
        return Err("remux failed".to_string());
    }
    Ok(out.to_path_buf())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_safe_stable_and_mp4() {
        let a = file_name(Path::new("C:/videos/My Clip (2026).mkv"));
        assert!(a.ends_with(".mp4"));
        assert!(!a.contains('(') && !a.contains(')'));
        assert_eq!(a, file_name(Path::new("C:/videos/My Clip (2026).mkv")));
    }

    #[test]
    fn both_passes_map_only_first_video_and_audio() {
        let input = Path::new("in.mkv");
        let out = Path::new("out.mp4");
        let copy = args(input, out);
        assert!(copy.contains(&"copy".to_string()));
        assert!(copy.contains(&"+faststart".to_string()));
        assert!(copy.contains(&"0:v:0?".to_string()));
        let trans = transcode_args(input, out);
        assert!(trans.contains(&"libx264".to_string()));
        assert!(trans.contains(&"aac".to_string()));
        assert!(trans.last().is_some_and(|s| s.ends_with("out.mp4")));
    }
}
