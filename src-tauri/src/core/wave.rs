//! شكل الموجة الصوتية الحقيقي + غلاف المقطع — عبر ffmpeg (طلب المالك 2026-11-11:
//! «تموّجات صوتية حقيقية على المشغّل» لا أعمدة وهمية).
//! الطريقة: فكّ الصوت mono ‎8kHz‎ إلى stdout، ثم قمة كل شريحة تُقاس من العيّنات
//! نفسها (قيمة 0..100 لكل عمود). الغلاف إطار واحد ‎200px‎ من الفيديو.
//! ⚠️ نقي من tauri — مسار ffmpeg يُحقن من طبقة الأوامر، والقواعد مُختبرة.

use std::io::Read;
use std::path::Path;
use std::process::Stdio;

/// عدد أعمدة الموجة. النظرة العامة تكفيها ‎≈100‎ عموداً، لكن «تركيز» الشريط
/// يكبّر ‎800×‎ (نافذة ‎≈0.3s‎ من مقطع 3 دقائق): بدونه تصير القيم سلالم
/// مكرّرة بدل نبضات. ‎88000 = 800 × 110‎ ⇒ قمة واحدة على الأقل لكل عمود
/// مرسوم في أقصى زوم، والتكلفة بايت واحد لكل عمود.
pub const BUCKETS: usize = 320;
/// تردّد التحليل: ‎8kHz‎ يكفي لشكل الموجة ويُسرّع فكّ الملفات الطويلة.
const RATE: &str = "8000";

/// أمر قراءة الصوت خاماً (‎s16le‎) على stdout.
pub fn args(path: &str) -> Vec<String> {
    [
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        path,
        "-map",
        "a:0",
        "-vn",
        "-ac",
        "1",
        "-ar",
        RATE,
        "-f",
        "s16le",
        "-",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect()
}

/// أرتفاع كل عمود 0..100 من عيّنات PCM: قمة كل نطاق مع جذر تربيعي
/// (يُبقي المقاطع الهادئة مرئية بدل أن تسحقها القمم العالية).
pub fn peaks_from_pcm(pcm: &[u8], buckets: usize) -> Vec<u8> {
    let n = buckets.max(1);
    let frames = pcm.len() / 2;
    let mut out = vec![0u8; n];
    if frames == 0 {
        return out;
    }
    for (b, slot) in out.iter_mut().enumerate() {
        let start = (b as f64 * frames as f64 / n as f64).floor() as usize;
        let end = (((b + 1) as f64 * frames as f64 / n as f64).ceil() as usize).min(frames);
        let mut peak = 0i32;
        for f in start..end {
            let s = i16::from_le_bytes([pcm[f * 2], pcm[f * 2 + 1]]);
            peak = peak.max((s as i32).abs());
        }
        let norm = (peak as f64 / i16::MAX as f64).sqrt().clamp(0.0, 1.0);
        *slot = (norm * 100.0).round() as u8;
    }
    out
}

/// أخطاء ffmpeg تُقصّر لآخر سطر مفيد (رسالة واجهة نظيفة).
fn tail(stderr: &[u8]) -> String {
    String::from_utf8_lossy(stderr)
        .lines()
        .rev()
        .find(|l| !l.trim().is_empty())
        .unwrap_or("")
        .trim()
        .to_string()
}

/// استخراج الموجة من ملف محلي.
pub fn extract(ffmpeg: &Path, path: &str, buckets: usize) -> Result<Vec<u8>, String> {
    let out = crate::core::proc::hidden(ffmpeg)
        .args(args(path))
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .map_err(|e| format!("failed to spawn ffmpeg: {e}"))?;
    if out.stdout.is_empty() {
        let msg = tail(&out.stderr);
        return Err(if msg.is_empty() {
            "ffmpeg produced no audio".to_string()
        } else {
            msg
        });
    }
    Ok(peaks_from_pcm(&out.stdout, buckets))
}

/// أمر إطار الغلاف (‎-sseof‎ لا: إطار واحد من بداية الفيديو عند ‎1s‎).
pub fn poster_args(path: &str, at: f64) -> Vec<String> {
    [
        "-hide_banner".to_string(),
        "-loglevel".into(),
        "error".into(),
        "-ss".into(),
        format!("{at:.2}"),
        "-i".into(),
        path.into(),
        "-frames:v".into(),
        "1".into(),
        "-vf".into(),
        "scale=200:-2".into(),
        "-an".into(),
        "-sn".into(),
        "-dn".into(),
        "-f".into(),
        "mjpeg".into(),
        "-".into(),
    ]
    .to_vec()
}

/// إطار غلاف → data-URL (JPEG صالح فقط؛ الملفات الصوتية تفشل بلا فيديو).
pub fn poster(ffmpeg: &Path, path: &str, at: f64) -> Result<String, String> {
    let mut child = crate::core::proc::hidden(ffmpeg)
        .args(poster_args(path, at))
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("failed to spawn ffmpeg: {e}"))?;
    let mut out = Vec::new();
    if let Some(mut so) = child.stdout.take() {
        let _ = so.read_to_end(&mut out);
    }
    let mut err = Vec::new();
    if let Some(se) = child.stderr.take() {
        let _ = se.take(2048).read_to_end(&mut err);
    }
    let _ = child.wait();
    if out.len() > 4 && out.starts_with(&[0xFF, 0xD8]) && out.ends_with(&[0xFF, 0xD9]) {
        Ok(format!(
            "data:image/jpeg;base64,{}",
            crate::core::analyze::base64_encode(&out)
        ))
    } else {
        let msg = tail(&err);
        Err(if msg.is_empty() {
            "no video frame".to_string()
        } else {
            msg
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pcm(samples: &[i16]) -> Vec<u8> {
        samples.iter().flat_map(|s| s.to_le_bytes()).collect()
    }

    #[test]
    fn peaks_have_one_value_per_bucket_inside_range() {
        let pcm = pcm(&[0, 1000, -2000, 3000, -4000, 5000]);
        let peaks = peaks_from_pcm(&pcm, 4);
        assert_eq!(peaks.len(), 4);
        assert!(peaks.iter().all(|p| *p <= 100));
        assert_eq!(peaks_from_pcm(&[], 5), vec![0u8; 5], "ملف بلا صوت");
    }

    #[test]
    fn silence_is_zero_and_full_scale_is_hundred() {
        assert_eq!(peaks_from_pcm(&pcm(&[0, 0, 0, 0]), 8), vec![0u8; 8]);
        let loud = peaks_from_pcm(&pcm(&[i16::MAX, i16::MIN, i16::MAX]), 3);
        assert_eq!(loud, vec![100, 100, 100]);
    }

    #[test]
    fn quiet_tails_stay_visible_after_square_root() {
        // 1000/32767 ≈ 3% خطّي، وبالجذر التربيعي ≈ 17% — عمود مرئي لا صفر
        let peaks = peaks_from_pcm(&pcm(&[1000; 40]), 4);
        assert!(peaks.iter().all(|p| *p >= 15), "{peaks:?}");
        assert!(peaks.iter().all(|p| *p <= 20), "{peaks:?}");
    }

    #[test]
    fn extraction_args_are_video_free_and_piped() {
        let args = args("C:\\media\\clip.mp4");
        let joined = args.join(" ");
        assert!(joined.contains("-vn"), "بلا مسار فيديو: {joined}");
        assert!(joined.contains("-ac 1"), "قناة واحدة: {joined}");
        assert!(joined.contains("-ar 8000"), "تردّد ثابت: {joined}");
        assert!(joined.contains("-f s16le"), "PCM خام: {joined}");
        assert_eq!(args.last().map(String::as_str), Some("-"), "stdout");
    }

    #[test]
    fn poster_args_take_a_single_scaled_frame() {
        let args = poster_args("C:\\media\\clip.mp4", 3.0);
        let joined = args.join(" ");
        assert!(joined.contains("-ss 3.00"), "{joined}");
        assert!(joined.contains("-frames:v 1"), "{joined}");
        assert!(joined.contains("scale=200:-2"), "{joined}");
        assert!(joined.contains("-an"), "{joined}");
        assert_eq!(args.last().map(String::as_str), Some("-"));
    }
}
