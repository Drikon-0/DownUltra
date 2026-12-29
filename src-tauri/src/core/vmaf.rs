//! قياس الجودة محلياً بمقياس VMAF (‎libvmaf‎ في ffmpeg) — طلب المالك 2026-11-11:
//! «نريد شيئاً دقيقاً» بدل تخمين رقم CRF. المقياس من 0 إلى 100، و≥95 يعني فروقاً
//! تحت عتبة الملاحظة في المشاهدة العادية (قياساتنا: hevc_nvenc cq30 = 95.6).
//! ⚠️ نقي من tauri: يشغّل ffmpeg فقط، بلا واجهة ولا حالة عامة.
//!
//! ### درس مُقاس (مهم)
//! مقارنة VMAF بين ملفين بلا محاذاة إطارات تعطي أرقاماً كاذبة (خرجت 78 لـx264
//! بدل 96) لأن حاويات mp4 تحمل إزاحة زمنية. لذلك نطبّع الزمن في الفلتر:
//! `setpts=N/FRAME_RATE/TB` على الطرفين ⇒ المقارنة إطار-بإطار.

use std::path::Path;
use std::process::Stdio;
use std::sync::OnceLock;

/// هل توجد ‎libvmaf‎ في هذه النسخة من ffmpeg؟ (النسخ الخفيفة قد تخلو منها)
pub fn supported(ffmpeg: &Path) -> bool {
    static OK: OnceLock<bool> = OnceLock::new();
    *OK.get_or_init(|| {
        crate::core::proc::hidden(ffmpeg)
            .args(["-hide_banner", "-filters"])
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .output()
            .map(|o| String::from_utf8_lossy(&o.stdout).contains("libvmaf"))
            .unwrap_or(false)
    })
}

/// سلسلة الفلتر: خفض لما فوق 1080p (سرعة القياس) + تطبيع الزمن للطرفين.
pub fn filter(log_name: &str) -> String {
    format!(
        "[0:v]scale='min(1920,iw)':-2,setpts=N/FRAME_RATE/TB[a];\
[1:v]scale='min(1920,iw)':-2,setpts=N/FRAME_RATE/TB[b];\
[a][b]libvmaf=n_threads=4:log_fmt=json:log_path={log_name}"
    )
}

/// متوسط VMAF بين ملف مُرمَّز ومرجعه (نفس المحتوى وعدد الإطارات).
/// `None` إن فشل التشغيل أو خلا السجل من الرقم.
pub fn mean(ffmpeg: &Path, encoded: &Path, reference: &Path) -> Option<f64> {
    let dir = std::env::temp_dir();
    let log_name = format!("du-vmaf-{}.json", std::process::id());
    let log = dir.join(&log_name);
    let _ = std::fs::remove_file(&log);
    let ok = crate::core::proc::hidden(ffmpeg)
        .current_dir(&dir) // اسم السجل نسبي ⇒ لا مشكلة `:` في مسار ويندوز
        .args(["-hide_banner", "-nostdin", "-i"])
        .arg(encoded)
        .arg("-i")
        .arg(reference)
        .args(["-lavfi", &filter(&log_name), "-f", "null", "-"])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    let text = std::fs::read_to_string(&log).ok();
    let _ = std::fs::remove_file(&log);
    if !ok {
        return None;
    }
    parse_mean(text.as_deref()?)
}

/// متوسط VMAF من سجل libvmaf: داخل `pooled_metrics` ← `vmaf` ← `mean`.
/// `pooled_metrics` يرتب الميزات أبجدياً (‎integer_motion2‎ أولاً)، فأول `mean`
/// في الملف رقم ميزة أخرى لا VMAF — وهذا خطأ قاسه المشروع فعلاً (2.13 بدل 94.76).
pub fn parse_mean(json: &str) -> Option<f64> {
    let pooled = json.find("\"pooled_metrics\"")?;
    let rest = &json[pooled..];
    let vmaf = rest.find("\"vmaf\"")?;
    let after = &rest[vmaf..];
    let mean = after.find("\"mean\"")?;
    let tail = &after[mean + "\"mean\"".len()..];
    let start = tail.find(|c: char| c.is_ascii_digit() || c == '-')?;
    let num: String = tail[start..]
        .chars()
        .take_while(|c| c.is_ascii_digit() || *c == '.' || *c == '-' || *c == 'e')
        .collect();
    num.parse().ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filter_aligns_frames_and_caps_scale() {
        let f = filter("log.json");
        assert!(f.contains("setpts=N/FRAME_RATE/TB[a]"));
        assert!(f.contains("setpts=N/FRAME_RATE/TB[b]"));
        assert!(f.contains("min(1920,iw)"));
        assert!(f.ends_with("log_path=log.json"));
    }

    #[test]
    fn mean_is_read_from_the_vmaf_block_not_the_first_feature() {
        // ترتيب حقيقي: ميزة أخرى قبل vmaf، ولكل منهما "mean"
        let json = r#"{"version":"3","fps":14.97,"frames":[{"metrics":{"vmaf":91.0}}],
"pooled_metrics":{"integer_motion2":{"min":0.0,"max":3.06,"mean":2.134358,"harmonic_mean":2.03},
"vmaf":{"min":80.1,"max":99.0,"mean":96.36,"harmonic_mean":96.1}}}"#;
        assert_eq!(parse_mean(json), Some(96.36), "يجب تجاهل mean الأخرى");
        assert_eq!(parse_mean("{}"), None);
        assert_eq!(parse_mean(""), None);
    }
}
