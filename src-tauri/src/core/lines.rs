//! تفسير مخرجات yt-dlp: سطور التقدّم/الوجهة/المسار النهائي (افُصِلت عن
//! `core::download` — تفكيك PLAN §9: حركة بلا سلوك، المنطق كما كان حرفياً).
//! ⚠️ نقي من tauri: دوال نقية تُختبر بـ `cargo test`.

use serde::Serialize;
use std::io::BufRead;

/// سطر تقدّم مُفسَّر: النسبة إجبارية، السرعة/الوقت كما أرسلها yt-dlp (غير مفهرسة).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct DlProgress {
    pub percent: f64,
    pub speed: Option<String>,
    pub eta: Option<String>,
    /// (جزء/إجمالي التقطيعات) من سطر `(frag 71/574)` — بلا قصّ (تدفّق مجزّأ).
    pub frag: Option<(u64, u64)>,
    /// مرحلة السطر الوصفية (resolve · download · process) — None عند البنيان.
    pub stage: Option<String>,
}

/// `HH:MM:SS` بساعتين مبسوطتين (الكسور تُهمل، والسالب يُعامل كصفر).
/// صيغة الأزمنة التي يفهمها `--download-sections` (سلوك البرنامج القديم).
pub fn fmt_timestamp(secs: f64) -> String {
    let total = if secs.is_finite() && secs > 0.0 {
        secs.floor() as i64
    } else {
        0
    };
    format!(
        "{:02}:{:02}:{:02}",
        total / 3600,
        (total % 3600) / 60,
        total % 60
    )
}

/// بادئة سطر المسار النهائي المطبوع عبر `--print after_move:FINAL::%(filepath)s`.
pub const FINAL_PREFIX: &str = "FINAL::";

/// سطر المسار النهائي للملف بعد كل المعالجات (أصدق من Destination المؤقت).
pub fn parse_final_path(line: &str) -> Option<String> {
    let rest = line.trim().strip_prefix(FINAL_PREFIX)?;
    let path = rest.trim();
    if path.is_empty() { None } else { Some(path.to_string()) }
}

/// سطر الملف الوجهة: `[download] Destination: /path/file.mp4`.
pub fn parse_destination(line: &str) -> Option<String> {
    let rest = line.strip_prefix("[download] Destination: ")?;
    let path = rest.trim();
    if path.is_empty() {
        None
    } else {
        Some(path.to_string())
    }
}

/// تفسير سطر تقدّم yt-dlp: `[download]  42.1% of 17.80MiB at 12.34MiB/s ETA 00:07`
/// (يقبل أيضاً `of ~ 50MiB` و`ETA Unknown` وسطر الإكمال بلا سرعة).
pub fn parse_progress_line(line: &str) -> Option<DlProgress> {
    let rest = line.strip_prefix("[download]")?;
    let pct_end = rest.find('%')?;
    let percent: f64 = rest[..pct_end].trim().parse().ok()?;
    if !(0.0..=100.0).contains(&percent) {
        return None;
    }

    let tokens: Vec<&str> = rest.split_whitespace().collect();
    let after_value = |key: &str| {
        tokens
            .iter()
            .position(|t| *t == key)
            .and_then(|i| tokens.get(i + 1))
            .copied()
    };
    let speed = match after_value("at") {
        Some(s) if s != "Unknown" => Some(s.to_string()),
        _ => None,
    };
    let eta = match after_value("ETA") {
        Some(e) if e != "Unknown" => Some(e.to_string()),
        _ => None,
    };
    // عدّاد التقطيعات في التدفّقات المجزّأة: ‎... (frag 71/574)‎
    let frag = tokens
        .iter()
        .position(|t| *t == "(frag")
        .and_then(|i| tokens.get(i + 1))
        .and_then(|t| {
            let t = t.trim_end_matches(')');
            let (a, b) = t.split_once('/')?;
            Some((a.parse().ok()?, b.parse().ok()?))
        });
    Some(DlProgress {
        percent,
        speed,
        eta,
        frag,
        stage: None,
    })
}

/// مرحلة سطر yt-dlp الوصفي. سطور [youtube]/[info] كانت مكتومة خلف --print
/// (يكتّم الـ logger كله) حتى أُضيف --no-quiet؛ بها تظهر مراحل القصّ في نافذة
/// التحميل بدل جمود الصفر حتى النهاية.
pub fn parse_stage(line: &str) -> Option<&'static str> {
    let tag = line.trim_start().strip_prefix('[')?.split(']').next()?;
    match tag {
        "download" => Some("download"),
        "info" => Some("resolve"),
        t if t.starts_with("Fixup") || t.starts_with("ffmpeg") => Some("process"),
        "Merger" | "ExtractAudio" | "VideoConvertor" | "EmbedSubtitle" | "Metadata" => {
            Some("process")
        }
        _ if line.contains("] Extracting URL") => Some("resolve"),
        _ => None,
    }
}

/// متتبّع مرحلة واحدة لجولة: يُرجع المرحلة الجديدة عند تبدّلها فقط (تُبثّ في
/// الحالة الوصفية حتى بلا نسبة — القصّ لا يطبع نسبة أصلاً حتى اكتماله).
#[derive(Debug, Default)]
pub struct Stage(Option<&'static str>);

impl Stage {
    /// يُسجّل السطر ويعيد المرحلة إذا تبدّلت؛ None = لا تغيّر يستحق البثّ.
    pub fn observe(&mut self, line: &str) -> Option<&'static str> {
        let next = parse_stage(line)?;
        if self.0 == Some(next) {
            return None;
        }
        self.0 = Some(next);
        Some(next)
    }

    /// المرحلة الحالية بصيغة حمولة حدث التقدّم.
    pub fn current(&self) -> Option<String> {
        self.0.map(str::to_string)
    }
}

/// قراءة مخرجات yt-dlp سطراً سطراً: تُبثّ الوجهة والتقدّم (مع مرحلته) فور
/// وصولها، وتعيد المسار النهائي والوجهة الأخيرة لطبقة الأوامر.
/// ⚠️ نقي بلا tauri — يُختبر بسطور واقعية أدناه.
pub fn drain<R: BufRead>(
    mut reader: R,
    mut on_progress: impl FnMut(DlProgress),
    mut on_destination: impl FnMut(String),
) -> (Option<String>, Option<String>) {
    let mut last_dest: Option<String> = None;
    let mut final_path: Option<String> = None;
    let mut stage = Stage::default();
    let mut last_percent = 0.0;
    // قراءة بايتية (لا `lines()`): سطر بترميز غير UTF-8 كان يُرجع خطأً فيقطع
    // الحلقة ويُغلق أنبوب الإخراج، فيسقط yt-dlp بـ ‎OSError: [Errno 22]‎
    // (شكوى المالك 2026-11-04: فيديو عنوانه فيه ‎–‎ يفشل بينما معاينته تعمل).
    let mut buf: Vec<u8> = Vec::new();
    while matches!(reader.read_until(b'\n', &mut buf), Ok(n) if n > 0) {
        let text = String::from_utf8_lossy(&buf).to_string();
        buf.clear();
        let line = text.trim_end_matches(['\r', '\n']).to_string();
        if let Some(p) = parse_final_path(&line) {
            final_path = Some(p);
            continue;
        }
        if let Some(dest) = parse_destination(&line) {
            last_dest = Some(dest.clone());
            on_destination(dest);
        }
        if let Some(mut p) = parse_progress_line(&line) {
            last_percent = p.percent;
            stage.observe(&line);
            p.stage = stage.current();
            on_progress(p);
        } else if stage.observe(&line).is_some() {
            on_progress(DlProgress {
                percent: last_percent,
                speed: None,
                eta: None,
                frag: None,
                stage: stage.current(),
            });
        }
    }
    (final_path, last_dest)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drain_survives_invalid_utf8_and_keeps_reading() {
        // عنوان بترميز ويندوز القديم (0xD6 ليس UTF-8 صالحاً) ثم تقدّم عادي:
        // القراءة القديمة كانت تتوقّف عند السطر الأول فيُغلق الأنبوب ويسقط yt-dlp.
        let raw: Vec<u8> = b"[youtube] \xd6 title\n[download]  50.0% of 10MiB at 1MiB/s ETA 00:05\n"
            .to_vec();
        let mut percents = Vec::new();
        drain(raw.as_slice(), |p| percents.push(p.percent), |_| {});
        assert_eq!(percents, [50.0], "التدفّق يستمر بعد سطر غير صالح");
    }
    #[test]
    fn final_path_line_is_parsed_and_destination_beats_nothing() {
        assert_eq!(parse_final_path("FINAL::C:/D/v.mp4").as_deref(), Some("C:/D/v.mp4"));
        assert_eq!(parse_final_path("  FINAL:: /x/y.mp4 ").as_deref(), Some("/x/y.mp4"));
        assert!(parse_final_path("[download] Destination: x").is_none());
        assert!(parse_final_path("FINAL::  ").is_none(), "سطر فارغ مرفوض");
    }

    #[test]
    fn stage_lines_are_classified() {
        assert_eq!(parse_stage("[youtube] Extracting URL: https://x/y"), Some("resolve"));
        assert_eq!(parse_stage("[info] v: Downloading 1 format(s): 401+251"), Some("resolve"));
        assert_eq!(parse_stage("[download] Destination: a.mp4"), Some("download"));
        assert_eq!(
            parse_stage("[download]  42.1% of 17.80MiB at 1.00MiB/s ETA 00:07"),
            Some("download")
        );
        assert_eq!(parse_stage("[Merger] Merging formats into a.mp4"), Some("process"));
        assert_eq!(parse_stage("[FixupM3u8] Fixing m3u8"), Some("process"));
        assert_eq!(parse_stage("[debug] nothing"), None);
        assert_eq!(parse_stage("plain line"), None);
    }

    #[test]
    fn stage_tracker_reports_changes_once() {
        let mut s = Stage::default();
        assert_eq!(s.current(), None, "بلا مراحل قبل أي سطر");
        assert_eq!(s.observe("[youtube] Extracting URL: x"), Some("resolve"));
        assert_eq!(s.observe("[info] x"), None, "المرحلة نفسها لا تُبثّ ثانية");
        assert_eq!(s.observe("[download] Destination: a"), Some("download"));
        assert_eq!(s.current().as_deref(), Some("download"));
        assert_eq!(s.observe("[Merger] m"), Some("process"));
        assert_eq!(s.observe("[download] 100% of 1MiB"), Some("download"));
    }

    #[test]
    fn drain_reports_stages_progress_and_paths() {
        let feed = [
            "[youtube] Extracting URL: https://x/y",
            "[info] v: Downloading 1 format(s): 18",
            "[download] Destination: C:/o/a.mp4",
            "[download]  42.0% of 10.00MiB at 1.00MiB/s ETA 00:07",
            "[Merger] Merging formats into b.mp4",
            "FINAL::C:/o/b.mp4",
        ]
        .join("\n");
        let mut events: Vec<DlProgress> = Vec::new();
        let mut dests: Vec<String> = Vec::new();
        let (final_path, last_dest) = drain(feed.as_bytes(), |p| events.push(p), |d| dests.push(d));
        let stages: Vec<Option<&str>> = events.iter().map(|e| e.stage.as_deref()).collect();
        assert_eq!(
            stages,
            [
                Some("resolve"),
                Some("download"),
                Some("download"),
                Some("process"),
            ],
            "مراحل متتابعة بلا تكرار"
        );
        assert_eq!(events[1].percent, 0.0, "القصّ بلا نسبة قبل اكتماله");
        assert!((events[2].percent - 42.0).abs() < f64::EPSILON, "النسبة الفعلية تُبثّ");
        assert_eq!(dests.len(), 1);
        assert_eq!(dests[0], "C:/o/a.mp4");
        assert_eq!(final_path.as_deref(), Some("C:/o/b.mp4"));
        assert_eq!(last_dest.as_deref(), Some("C:/o/a.mp4"));
    }

    #[test]
    fn parses_real_progress_shapes() {
        let p = parse_progress_line(
            "[download]  42.1% of 17.80MiB at  12.34MiB/s ETA 00:07",
        )
        .expect("full line");
        assert!((p.percent - 42.1).abs() < f64::EPSILON);
        assert_eq!(p.speed.as_deref(), Some("12.34MiB/s"));
        assert_eq!(p.eta.as_deref(), Some("00:07"));

        let p2 = parse_progress_line("[download]   0.0% of ~  50.00MiB at  1.00MiB/s ETA 01:02")
            .expect("approx size");
        assert!((p2.percent - 0.0).abs() < f64::EPSILON);

        let p3 = parse_progress_line("[download] 100% of 17.80MiB in 00:01 at 12.00MiB/s")
            .expect("final line without eta");
        assert!((p3.percent - 100.0).abs() < f64::EPSILON);
        assert_eq!(p3.eta, None);
        assert_eq!(p3.speed.as_deref(), Some("12.00MiB/s"));

        let p4 = parse_progress_line("[download]  12.5% of  10.00MiB at Unknown speed ETA Unknown")
            .expect("unknowns");
        assert_eq!(p4.speed, None);
        assert_eq!(p4.eta, None);

        assert_eq!(parse_progress_line("[download] Destination: a.mp4"), None);
        assert_eq!(parse_progress_line("[Merger] Merging formats into \"a.mp4\""), None);
        assert_eq!(parse_progress_line("[download] 150% of 1MiB"), None, "out of range");
    }

    #[test]
    fn parses_fragment_counter_when_present() {
        let p = parse_progress_line(
            "[download]  12.4% of ~  3.07GiB at 217.32KiB/s ETA 02:39:44 (frag 71/574)",
        )
        .expect("frag line");
        assert_eq!(p.frag, Some((71, 574)));
        let plain =
            parse_progress_line("[download]  42.1% of 17.80MiB at 12.34MiB/s ETA 00:07")
                .expect("plain");
        assert_eq!(plain.frag, None, "بلا وسم frag = بلا عدّاد");
    }

    #[test]
    fn parses_destination_line() {
        assert_eq!(
            parse_destination("[download] Destination: C:/d/file [x].mp4"),
            Some("C:/d/file [x].mp4".to_string())
        );
        assert_eq!(parse_destination("[download]  10.0% of 1MiB"), None);
    }
}
