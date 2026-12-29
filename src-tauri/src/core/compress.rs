//! ضغط الفيديو بـ x264 (H.264) بعد نجاح التحميل — طلب المالك 2026-10-31:
//! «نظام ضغط x264 يُفعَّل من الإعدادات، وشريط حالته أصفر تحت شريط التحميل».
//! ⚠️ نقي من tauri: ffmpeg عملية خارجية، والتقدّم يُمرَّر عبر callback —
//! نفس نمط `core::download`، فيُختبر المنطق بلا واجهة.
//!
//! قرارات مُقاسة:
//! - الترميز بـ libx264 (CRF 23 · preset medium) — التوازن المعتاد: حجم أقل بكثير
//!   بفرق بصري ضئيل، ويعمل على أي جهاز (بلا تفريع عتادي في هذه المرحلة).
//! - الناتج يُكتب في ملف مؤقت **بجانب الأصل** ثم يُستبدل به بعد نجاح الترميز.
//!   الحاوية الافتراضية **mp4** (طلب المالك 2026-11-07): مصدر mp4 لا يُستبدل إلا
//!   إن صغر فعلاً، وأي صيغة أخرى (webm/mkv/mov…) تصبح mp4 ولو لم تصغر. ومن
//!   2026-11-11 يمكن اختيار `Format` عند الإفلات (mp4 · mkv · webm · mp3)،
//!   والافتراضي mp4 كما كان. الفشل أو الملف الفارغ يُبقي الأصل بلا حذف.
//! - **وضع النسخة** (2026-11-11، طلب المالك): في تبويب الضاغط اليدوي لا يُحذف
//!   الأصل أبداً؛ تُكتب نسخة جديدة بجانبه باسم `الاسم.compressed.<صيغة>`
//!   (`run_copy`). تدفّق التحميل يبقى كما هو: يستبدل الأصل (`run`).

use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};

pub use crate::core::encode::{Engine, GpuKind, Plan, Quality};

pub use crate::core::formats::{file_info, is_video_path, FileInfo, Format};
use crate::core::encoder::{Codec, Encoder};
use crate::core::formats::{labelled_path, mp3_q, vp9_crf};

/// نتيجة جولة ضغط ناجحة.
#[derive(Debug, Clone, PartialEq)]
pub struct Outcome {
    /// الملف النهائي (الأصل نفسه إن لم يوفّر الضغط حجماً).
    pub path: PathBuf,
    /// الحجم قبل الضغط بالبايت.
    pub before: u64,
    /// الحجم بعد الضغط بالبايت.
    pub after: u64,
    /// بقي الأصل كما هو (لم نستبدله) — يُملأ فقط حين لا توفير ولا تحويل حاوية.
    pub kept: bool,
}

impl Outcome {
    /// البايتات الموفّرة (0 إن لم يكن هناك توفير).
    pub fn saved(&self) -> u64 {
        self.before.saturating_sub(self.after)
    }

    /// هل صارت النسخة المضغوطة هي الملف النهائي؟
    /// (أصغر حجماً، أو تحويل حاوية غير mp4 إلى mp4 — طلب المالك 2026-11-07).
    pub fn replaced(&self) -> bool {
        !self.kept
    }
}

/// ملف مؤقت مخفي بجانب الأصل: نفس المجلد = نفس القرص ⇒ الاستبدال فوري وذرّي.
pub fn temp_path(input: &Path, fmt: Format) -> PathBuf {
    let stem = input
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("video");
    input.with_file_name(format!(".{stem}.x264.part.{}", fmt.ext()))
}

/// المسار النهائي: نفس الاسم بامتداد الصيغة المختارة.
pub fn final_path(input: &Path, fmt: Format) -> PathBuf {
    input.with_extension(fmt.ext())
}

/// وسائط ffmpeg للضغط: mp4/mkv ‎x264+AAC‎ (أو مُرمِّز العتاد من الخطة) · webm
/// ‎VP9+Opus‎ · mp3 صوت مستخرج. التقدّم يُقرأ من `pipe:1` في كل الحالات.
/// وسائط الترميز: `enc = None` ⇒ الخطة القديمة (x264/عتاد h264) كما هو تدفّق التحميل،
/// وإلّا وسائط المُرمِّز المختار (HEVC/AV1 عتاداً أو برمجة) برقم جودة صريح.
pub fn args(
    input: &Path,
    out: &Path,
    plan: &Plan,
    fmt: Format,
    enc: Option<Encoder>,
    crf: Option<u8>,
) -> Vec<String> {
    let mut a: Vec<String> = vec![
        "-hide_banner".into(),
        "-nostdin".into(),
        "-y".into(),
        "-i".into(),
        input.display().to_string(),
    ];
    match fmt {
        Format::Mp3 => {
            a.extend(strs(&["-vn", "-c:a", "libmp3lame", "-q:a", mp3_q(plan.quality)]));
        }
        Format::WebM => a.extend(strs(&[
            "-c:v",
            "libvpx-vp9",
            "-crf",
            vp9_crf(plan.quality),
            "-b:v",
            "0",
            "-row-mt",
            "1",
            "-cpu-used",
            "4",
            "-c:a",
            "libopus",
            "-b:a",
            "128k",
        ])),
        _ => {
            match enc {
                Some(e) => a.extend(e.args(plan.quality, crf)),
                None => a.extend(plan.video_args()),
            }
            a.extend(strs(&["-c:a", "aac", "-b:a", "192k"]));
            // faststart = تشغيل فوري في mp4 وحده، وhvc1 ضروري لتعريف HEVC في mp4
            if fmt == Format::Mp4 {
                a.extend(strs(&["-movflags", "+faststart"]));
                if enc.is_some_and(|e| e.codec == Codec::Hevc) {
                    a.extend(strs(&["-tag:v", "hvc1"]));
                }
            }
        }
    }
    a.extend(strs(&["-progress", "pipe:1", "-nostats"]));
    a.push(out.display().to_string());
    a
}

/// اختصار: قائمة نصوص ← `Vec<String>`.
fn strs(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| (*s).to_string()).collect()
}

/// اختبار سرعة صغير (4 ثوانٍ 720p) لنفس الخطة — يُعيد المللي ثانية.
/// يُستخدم لوضع **auto**: يُقاس CPU وGPU مرة واحدة ويُختار الأسرع.
pub fn bench_ms(ffmpeg: &Path, plan: &Plan) -> Option<u128> {
    let started = std::time::Instant::now();
    let mut cmd = crate::core::proc::hidden(ffmpeg);
    cmd.args([
        "-hide_banner",
        "-nostdin",
        "-y",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=size=1280x720:rate=30",
        "-t",
        "4",
    ]);
    cmd.args(plan.video_args());
    cmd.args(["-an", "-f", "null", "-"])
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    let ok = cmd.status().map(|s| s.success()).unwrap_or(false);
    ok.then(|| started.elapsed().as_millis())
}

/// `Duration: 00:00:15.02` من stderr ffmpeg → ثوانٍ (مقام النسبة).
pub fn parse_duration(line: &str) -> Option<f64> {
    let idx = line.find("Duration:")?;
    let rest = line[idx + "Duration:".len()..].trim_start();
    let token = rest.split(|c: char| c == ',' || c.is_whitespace()).next()?;
    parse_timestamp(token)
}

/// `HH:MM:SS.mmm` أو `MM:SS.mmm` → ثوانٍ.
pub fn parse_timestamp(raw: &str) -> Option<f64> {
    let mut secs = 0.0_f64;
    let mut parts = 0;
    for piece in raw.split(':') {
        let v: f64 = piece.trim().parse().ok()?;
        if !v.is_finite() || v < 0.0 {
            return None;
        }
        secs = secs * 60.0 + v;
        parts += 1;
        if parts > 3 {
            return None;
        }
    }
    (parts >= 2).then_some(secs)
}

/// سطر تقدّم ffmpeg: `out_time_us=` (ميكروثانية) أو `out_time=` (طابع زمني).
pub fn parse_out_time(line: &str) -> Option<f64> {
    let line = line.trim();
    if let Some(v) = line.strip_prefix("out_time_us=") {
        return v.trim().parse::<f64>().ok().map(|us| us / 1_000_000.0);
    }
    if let Some(v) = line.strip_prefix("out_time_ms=") {
        // اسم تاريخي: القيمة ميكروثانية فعلياً (سلوك ffmpeg الموثّق)
        return v.trim().parse::<f64>().ok().map(|us| us / 1_000_000.0);
    }
    line.strip_prefix("out_time=")
        .and_then(|v| parse_timestamp(v.trim()))
}

/// نسبة التقدّم 0..=100 (بلا قسمة على صفر).
pub fn percent(done: f64, total: f64) -> f64 {
    if !(total > 0.0) || !done.is_finite() {
        return 0.0;
    }
    (done / total * 100.0).clamp(0.0, 100.0)
}

/// آخر سطر خطأ مفيد من مخرجات ffmpeg (رسالة المستخدم النهائية).
pub fn last_error(tail: &str) -> String {
    tail.lines()
        .rev()
        .find(|l| !l.trim().is_empty())
        .map(|l| l.trim().to_string())
        .unwrap_or_else(|| "compression failed".into())
}

/// تشغيل الضغط فعلياً: يبثّ النسبة عبر `on_progress`، ويستبدل الأصل عند النجاح فقط.
/// (مسارات التحميل: الأصل يُحذف بعد ضغطه كما يطلب تدفّق التحميل.)
pub fn run(
    ffmpeg: &Path,
    input: &Path,
    plan: &Plan,
    fmt: Format,
    on_progress: impl FnMut(f64) + Send,
) -> Result<Outcome, String> {
    run_mode(ffmpeg, input, plan, fmt, false, Opts::default(), on_progress)
}

/// خيارات جولة ضغط: مُرمِّز مختار (عتاد/برمجي) ورقم جودة صريح جاء من القياس.
#[derive(Debug, Clone, Copy, Default)]
pub struct Opts {
    pub enc: Option<Encoder>,
    pub crf: Option<u8>,
}

/// ضغط بنسخة جديدة مع خيارات المُرمِّز — مسار تبويب الضاغط اليدوي وحده.
pub fn run_copy_opts(
    ffmpeg: &Path,
    input: &Path,
    plan: &Plan,
    fmt: Format,
    opts: Opts,
    on_progress: impl FnMut(f64) + Send,
) -> Result<Outcome, String> {
    run_mode(ffmpeg, input, plan, fmt, true, opts, on_progress)
}

/// المنطق المشترك: `keep` = أبقِ الأصل واكتب نسخة مسمّاة بجانبه، وإلّا استبدل الأصل.
fn run_mode(
    ffmpeg: &Path,
    input: &Path,
    plan: &Plan,
    fmt: Format,
    keep: bool,
    opts: Opts,
    mut on_progress: impl FnMut(f64) + Send,
) -> Result<Outcome, String> {
    if !input.is_file() {
        return Err(format!("file not found: {}", input.display()));
    }
    // في وضع النسخة الوجهة اسم جديد، فالمؤقت يُشتق منها فلا يتنازع مؤقتان
    let dest = if keep { labelled_path(input, fmt) } else { final_path(input, fmt) };
    let out = temp_path(&dest, fmt);
    let mut child = crate::core::proc::hidden(ffmpeg)
        .args(args(input, &out, plan, fmt, opts.enc, opts.crf))
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("failed to spawn ffmpeg: {e}"))?;

    let stdout = child.stdout.take().ok_or("ffmpeg stdout unavailable")?;
    let stderr = child.stderr.take();

    // المدة تُقرأ من stderr بالتوازي؛ النسبة تحتاجها مقاماً
    let total: Arc<Mutex<Option<f64>>> = Arc::new(Mutex::new(None));
    let total_for_stderr = total.clone();
    let stderr_handle = std::thread::spawn(move || {
        let mut tail = String::new();
        if let Some(s) = stderr {
            for line in BufReader::new(s).lines().map_while(Result::ok) {
                if total_for_stderr.lock().ok().is_some_and(|g| g.is_none()) {
                    if let Some(d) = parse_duration(&line) {
                        if let Ok(mut g) = total_for_stderr.lock() {
                            *g = Some(d);
                        }
                    }
                }
                tail.push_str(&line);
                tail.push('\n');
                if tail.len() > 16_384 {
                    tail = tail.split_off(tail.len() - 8192);
                }
            }
        }
        tail
    });

    for line in BufReader::new(stdout).lines().map_while(Result::ok) {
        if let Some(done) = parse_out_time(&line) {
            if let Some(total) = total.lock().ok().and_then(|g| *g) {
                // ‎99.9‎ سقفاً حتى «الاكتمال» الحقيقي يصل بعد الاستبدال
                on_progress(percent(done, total).min(99.9));
            }
        }
    }

    let ok = child.wait().map(|s| s.success()).unwrap_or(false);
    let tail = stderr_handle.join().unwrap_or_default();
    if !ok {
        let _ = std::fs::remove_file(&out);
        return Err(last_error(&tail));
    }

    let before = std::fs::metadata(input).map(|m| m.len()).unwrap_or(0);
    let after = std::fs::metadata(&out).map(|m| m.len()).unwrap_or(0);
    // الحاوية النهائية mp4 دائماً (طلب المالك 2026-11-07: «يجب أن ينتج mp4»).
    // مصدر mp4 لا يُستبدل إلا إذا صغر فعلاً (لا خسارة في الحجم)؛ أما مصدر
    // webm/mkv/… فيُستبدل ولو لم يصغر، لأن الهدف هو توحيد الصيغة على mp4.
    // وفي وضع النسخة (الضاغط اليدوي) تُكتب النسخة الجديدة دائماً والأصل يبقى.
    if after == 0 || (!keep && dest == input && after >= before) {
        // لا توفير (أو ملف فارغ): يُحذف المؤقت ويبقى الأصل — لا خسارة أبداً
        let _ = std::fs::remove_file(&out);
        return Ok(Outcome {
            path: input.to_path_buf(),
            before,
            after: before,
            kept: true,
        });
    }

    // النقل أولاً (ذرّي ويستبدل الموجود)، ثم حذف الأصل إن اختلف الامتداد —
    // بهذا الترتيب لا يضيع الأصل إن فشل النقل.
    std::fs::rename(&out, &dest).map_err(|e| format!("cannot replace original: {e}"))?;
    if !keep && dest != input && fmt.removes_source() {
        let _ = std::fs::remove_file(input);
    }
    on_progress(100.0);
    Ok(Outcome {
        path: dest,
        before,
        after,
        kept: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn args_pin_x264_settings_and_output_last() {
        let plan = Plan::new(Engine::Cpu, None, Quality::High);
        let a = args(
            Path::new("C:/v/in.webm"),
            Path::new("C:/v/.in.x264.part.mp4"),
            &plan,
            Format::Mp4,
            None,
            None,
        );
        let joined = a.join(" ");
        assert!(joined.contains("-c:v libx264"));
        assert!(joined.contains(&format!("-preset {}", Quality::High.x264_preset())));
        assert!(joined.contains(&format!("-crf {}", Quality::High.crf())));
        assert!(joined.contains("-pix_fmt yuv420p"), "توافق كل المشغّلات");
        assert!(joined.contains("-movflags +faststart"));
        assert!(joined.contains("-progress pipe:1"));
        assert_eq!(a.last().unwrap(), "C:/v/.in.x264.part.mp4");
        assert!(joined.contains("C:/v/in.webm"));
    }

    #[test]
    fn format_keys_and_encoders_follow_the_choice() {
        assert_eq!(Format::from_key("MKV"), Format::Mkv);
        assert_eq!(Format::from_key("webm"), Format::WebM);
        assert_eq!(Format::from_key("mp3"), Format::Mp3);
        assert_eq!(Format::from_key("anything"), Format::Mp4, "الافتراضي mp4");
        assert_eq!(Format::Mp3.ext(), "mp3");
        // استخراج الصوت لا يحذف الفيديو الأصلي
        assert!(!Format::Mp3.removes_source());
        assert!(Format::WebM.removes_source() && Format::Mkv.removes_source());

        let plan = Plan::new(Engine::Cpu, None, Quality::High);
        let webm = args(
            Path::new("C:/v/in.mp4"),
            Path::new("C:/v/.in.x264.part.webm"),
            &plan,
            Format::WebM,
            None,
            None,
        )
        .join(" ");
        assert!(webm.contains("-c:v libvpx-vp9") && webm.contains("-c:a libopus"), "{webm}");
        assert!(!webm.contains("libx264") && !webm.contains("+faststart"));

        let mp3 = args(
            Path::new("C:/v/in.mp4"),
            Path::new("C:/v/.in.x264.part.mp3"),
            &plan,
            Format::Mp3,
            None,
            None,
        )
        .join(" ");
        assert!(mp3.contains("-vn") && mp3.contains("-c:a libmp3lame"), "{mp3}");
        assert!(mp3.contains("-progress pipe:1"));
    }

    #[test]
    fn hevc_in_mp4_gets_an_hvc1_tag_for_players() {
        use crate::core::encoder::{Api, Encoder};
        let plan = Plan::new(Engine::Cpu, None, Quality::High);
        let enc = Encoder { codec: Codec::Hevc, api: Api::Nvenc };
        let a = args(
            Path::new("C:/v/in.mp4"),
            Path::new("C:/v/out.mp4"),
            &plan,
            Format::Mp4,
            Some(enc),
            Some(28),
        )
        .join(" ");
        assert!(a.contains("hevc_nvenc") && a.contains("-tag:v hvc1"), "{a}");
        assert!(a.contains("+faststart"));
    }

    #[test]
    fn gpu_plan_uses_hardware_encoder_and_falls_back_safely() {
        let nv = Plan::resolved(Engine::Gpu, Some(GpuKind::Nvenc), Quality::Max);
        assert_eq!(nv.engine, Engine::Gpu);
        assert!(nv.video_args().join(" ").contains("h264_nvenc"));
        // طلب GPU بلا مُرمِّز مكتشف ⇒ معالج (لا فشل ترميز)
        let fallback = Plan::resolved(Engine::Gpu, None, Quality::High);
        assert_eq!(fallback.engine, Engine::Cpu);
        assert!(fallback.video_args().join(" ").contains("libx264"));
        assert_eq!(fallback.quality.key(), "high");
        assert_eq!(Engine::from_key("GPU").key(), "gpu");
    }

    #[test]
    fn gpu_detection_picks_first_available_encoder() {
        let listing = " V....D h264_amf   AMD AMF H.264 Encoder";
        assert_eq!(GpuKind::detect(listing), Some(GpuKind::Amf));
        assert_eq!(GpuKind::detect("libx264 only"), None);
    }

    #[test]
    fn video_extensions_are_recognized() {
        for name in ["a.mp4", "b.MKV", "c.webm", "d.mov", "e.ts"] {
            assert!(is_video_path(Path::new(name)), "{name}");
        }
        for name in ["a.mp3", "b.m4a", "c.opus", "d.srt", "e"] {
            assert!(!is_video_path(Path::new(name)), "{name}");
        }
    }

    #[test]
    fn duration_is_read_from_ffmpeg_stderr() {
        let line = "  Duration: 00:03:29.48, start: 0.000000, bitrate: 4024 kb/s";
        assert_eq!(parse_duration(line), Some(209.48));
        assert_eq!(parse_duration("Duration: N/A, bitrate: N/A"), None);
        assert_eq!(parse_duration("frame= 10"), None);
        assert_eq!(parse_timestamp("01:02:03.50"), Some(3723.5));
        assert_eq!(parse_timestamp("00:15"), Some(15.0));
        assert_eq!(parse_timestamp("abc"), None);
    }

    #[test]
    fn progress_lines_are_parsed_in_microseconds() {
        assert_eq!(parse_out_time("out_time_us=2500000"), Some(2.5));
        assert_eq!(parse_out_time("out_time_ms=1500000"), Some(1.5));
        assert_eq!(parse_out_time("out_time=00:00:07.25"), Some(7.25));
        assert_eq!(parse_out_time("progress=continue"), None);
    }

    #[test]
    fn percent_is_clamped_and_safe() {
        assert_eq!(percent(5.0, 10.0), 50.0);
        assert_eq!(percent(20.0, 10.0), 100.0);
        assert_eq!(percent(1.0, 0.0), 0.0, "بلا مدة معروفة لا قسمة على صفر");
        assert_eq!(percent(f64::NAN, 10.0), 0.0);
    }

    #[test]
    fn outcome_reports_savings_and_replacement() {
        let o = Outcome {
            path: PathBuf::from("a.mp4"),
            before: 1000,
            after: 400,
            kept: false,
        };
        assert_eq!(o.saved(), 600);
        assert!(o.replaced());
        // تحويل حاوية: الملف صار mp4 ولو لم يصغر ⇒ يُعدّ استبدالاً (saved = 0)
        let converted = Outcome {
            path: PathBuf::from("a.mp4"),
            before: 800,
            after: 900,
            kept: false,
        };
        assert_eq!(converted.saved(), 0);
        assert!(converted.replaced());
        let kept = Outcome {
            path: PathBuf::from("a.mp4"),
            before: 1000,
            after: 1000,
            kept: true,
        };
        assert_eq!(kept.saved(), 0);
        assert!(!kept.replaced());
    }

    #[test]
    fn file_info_reads_name_size_and_video_flag() {
        let dir = std::env::temp_dir().join("du-compress-info");
        let _ = std::fs::create_dir_all(&dir);
        let video = dir.join("clip.MKV");
        std::fs::write(&video, vec![0u8; 32]).unwrap();
        let info = file_info(&video);
        assert_eq!(info.name, "clip.MKV");
        assert_eq!(info.size, 32);
        assert!(info.video, "الامتداد بحروف كبيرة يُقبل");

        let missing = file_info(&dir.join("ghost.mp4"));
        assert_eq!(missing.size, 0);
        assert!(!missing.video, "ملف مفقود لا يُعدّ فيديو قابلاً للضغط");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn last_error_picks_the_final_useful_line() {
        let tail = "x264 [error]: broken\n\n[size=...]\nConversion failed!";
        assert_eq!(last_error(tail), "Conversion failed!");
        assert_eq!(last_error("  \n "), "compression failed");
    }
}
