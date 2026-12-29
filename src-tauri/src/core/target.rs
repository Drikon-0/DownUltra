//! اختيار إعداد الترميز بقياس فعلي — طلب المالك 2026-11-11: «شيء دقيق وسريع
//! وأفضل من HandBrake». الفكرة: HandBrake يطلب منك رقم RF بنفسك؛ نحن نرمّز
//! **عيّنة 6 ثوانٍ من منتصف الملف** عند ثلاث درجات جودة، نقيس VMAF لكلٍّ منها،
//! ونأخذ **أصغر ملف** يبلغ الهدف (‎VMAF ≥ 96‎ افتراضياً) ثم نرمّز الملف كامل به.
//! التكلفة: ترميز عيّنة قصيرة (ثوانٍ) بدل تخمين قد يفسد نصف ساعة ترميز.
//! ⚠️ نقي من tauri: يشغّل ffmpeg فقط.

use crate::core::compress::{self, Engine, Format, Plan, Quality};
use crate::core::encoder::Encoder;
use crate::core::vmaf;
use std::path::{Path, PathBuf};
use std::process::Stdio;

/// طول العيّنة المقاسة (ثوانٍ) — طويلة بما يكفي لتمثيل المشهد، قصيرة للسرعة.
pub const SAMPLE_SECS: &str = "6";

/// النتيجة: الدرجة المختارة والجودة المقاسة لها.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Choice {
    pub enc: Encoder,
    /// رقم الجودة على مقياس المُرمِّز (يُمرَّر بعدها إلى `compress::args`).
    pub level: u8,
    /// متوسط VMAF المقاس على العيّنة.
    pub vmaf: f64,
}

/// اختيار الدرجة للملف: عيّنة ← ثلاث درجات ← VMAF ← الأصغر الذي يبلغ `target`.
/// إن لم تبلغ أي درجة الهدف فالنتيجة أعلى درجة مقاسة (لا فشل صامت).
pub fn pick(ffmpeg: &Path, input: &Path, enc: Encoder, target: f64) -> Result<Choice, String> {
    if !vmaf::supported(ffmpeg) {
        return Err("VMAF is not available in this ffmpeg build".into());
    }
    let dir = std::env::temp_dir().join(format!("du-probe-{}", std::process::id()));
    std::fs::create_dir_all(&dir).map_err(|e| format!("cannot create temp dir: {e}"))?;
    let res = pick_in(ffmpeg, input, enc, target, &dir);
    let _ = std::fs::remove_dir_all(&dir);
    res
}

fn pick_in(
    ffmpeg: &Path,
    input: &Path,
    enc: Encoder,
    target: f64,
    dir: &Path,
) -> Result<Choice, String> {
    let reference = reference(ffmpeg, input, dir)?;
    let plan = Plan::new(Engine::Cpu, None, Quality::High);
    let mut best: Option<Choice> = None;
    for q in [Quality::Balanced, Quality::High, Quality::Max] {
        let level = enc.level(q, None);
        let out = dir.join(format!("probe-{}.mkv", q.key()));
        let args = compress::args(&reference, &out, &plan, Format::Mkv, Some(enc), Some(level));
        let ok = crate::core::proc::hidden(ffmpeg)
            .args(&args)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        if !ok {
            continue; // درجة فشلت (مُرمِّز لا يقبل الرقم): نجرّب التالية
        }
        let measured = vmaf::mean(ffmpeg, &out, &reference);
        let _ = std::fs::remove_file(&out);
        let Some(vmaf) = measured else { continue };
        if vmaf >= target {
            return Ok(Choice { enc, level, vmaf });
        }
        if best.map_or(true, |b| vmaf > b.vmaf) {
            best = Some(Choice { enc, level, vmaf });
        }
    }
    best.ok_or_else(|| "quality probe could not encode the sample".into())
}

/// عيّنة مرجعية **بلا فقد** من منتصف الملف (x264 lossless: رقم VMAF صادق،
/// لأن المرجع يجب ألّا يحمل ضغطاً يخفّف الفرق).
fn reference(ffmpeg: &Path, input: &Path, dir: &Path) -> Result<PathBuf, String> {
    let ref_path = dir.join("reference.mkv");
    let mid = mid_seconds(ffmpeg, input).unwrap_or(0.0);
    let ok = crate::core::proc::hidden(ffmpeg)
        .args([
            "-hide_banner",
            "-nostdin",
            "-y",
            "-ss",
            &format!("{mid:.3}"),
            "-t",
            SAMPLE_SECS,
            "-i",
        ])
        .arg(input)
        .args([
            "-an",
            "-sn",
            "-c:v",
            "libx264",
            "-qp",
            "0",
            "-preset",
            "ultrafast",
            "-pix_fmt",
            "yuv420p",
        ])
        .arg(&ref_path)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    if !ok || !ref_path.is_file() {
        return Err("cannot sample this video".into());
    }
    Ok(ref_path)
}

/// نصف مدة الملف بالثواني (منتصفه غالباً ممثِّل، وبعيد عن المقدمة السوداء).
fn mid_seconds(ffmpeg: &Path, input: &Path) -> Option<f64> {
    let out = crate::core::proc::hidden(ffmpeg)
        .args(["-hide_banner", "-i"])
        .arg(input)
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&out.stderr);
    text.lines().find_map(compress::parse_duration).map(|d| d / 2.0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::encoder::{Api, Codec};

    #[test]
    fn levels_run_from_smallest_file_to_best_quality() {
        let hevc = Encoder { codec: Codec::Hevc, api: Api::Nvenc };
        let small = hevc.level(Quality::Balanced, None);
        let mid = hevc.level(Quality::High, None);
        let best = hevc.level(Quality::Max, None);
        assert!(small > mid && mid > best, "أعلى رقماً = أصغر ملفاً: {small},{mid},{best}");
    }

    /// اختبار حيّ (شبكة/عتاد): `cargo test live_probe -- --ignored`
    /// يتحقق من: أفضل مُرمِّز فعلي ← قياس الهدف ← نسخة جديدة تبقى معها الأصل.
    #[test]
    #[ignore]
    fn live_probe_and_copy_with_best_encoder() {
        let dir = std::env::temp_dir().join("du-target-live");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let src = dir.join("clip.mp4");
        let ok = crate::core::proc::hidden("ffmpeg")
            .args([
                "-hide_banner", "-nostdin", "-y", "-f", "lavfi", "-i",
                "testsrc2=size=1280x720:rate=30", "-t", "4", "-c:v", "libx264",
                "-crf", "20", "-pix_fmt", "yuv420p",
            ])
            .arg(&src)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        assert!(ok, "ffmpeg must be on PATH");
        let ffmpeg = Path::new("ffmpeg");
        let enc = crate::core::caps::resolve(ffmpeg, None).expect("an encoder");
        eprintln!("chosen encoder: {}", enc.name());
        let choice = pick(ffmpeg, &src, enc, 90.0).expect("quality probe");
        assert!(choice.vmaf >= 90.0, "vmaf={}", choice.vmaf);
        let plan = Plan::new(Engine::Cpu, None, Quality::High);
        let opts = compress::Opts { enc: Some(enc), crf: Some(choice.level) };
        let out = compress::run_copy_opts(ffmpeg, &src, &plan, Format::Mp4, opts, |_| {}).unwrap();
        assert!(src.is_file(), "الأصل يبقى في الضاغط اليدوي");
        assert!(out.path.is_file(), "النسخة الجديدة موجودة");
        eprintln!(
            "out={} level={} vmaf={:.2}",
            out.path.file_name().unwrap().to_string_lossy(),
            choice.level,
            choice.vmaf
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn sample_window_is_short_and_from_the_middle() {
        assert_eq!(SAMPLE_SECS, "6");
        let dir = std::env::temp_dir().join("du-mid-seconds");
        let _ = std::fs::remove_dir_all(&dir);
        // بلا ffmpeg لا مدة ⇒ البداية (لا فشل)
        assert_eq!(mid_seconds(Path::new("no-ffmpeg-here"), &dir), None);
    }
}
