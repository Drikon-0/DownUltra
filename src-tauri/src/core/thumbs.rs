//! مصغّرات الشريط الزمني — تُستخرج من رابط الفيديو المباشر عبر ffmpeg
//! (طلب المالك 2026-10-28: شريط قصّ احترافي يقرأ تامبلينات الفيديو عند كل تدريجة).
//! الطريقة: ‎-ss‎ قبل ‎-i‎ (بحث سريع على HTTP بلا فك تشفير كامل) + إطار JPEG
//! واحد لكل استدعاء — كل إطار يصل فور جهوزه فلا ينتظر الشريط بقية المدة.
//! ⚠️ نقي من tauri — مسار ffmpeg يُحقن من طبقة الأوامر.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// عدد مصغّرات الشريط عبر كامل المدة.
pub const COUNT: usize = 14;
/// شريط واحد في الوقت الواحد: النقر السريع على مقاطع عدة كان يطلق 14×N
/// عملية ffmpeg متزامنة. القفل يحصر التنفيذ بشريط واحد ولا يمسّ توازي
/// الإطارات داخل الشريط نفسه (14 إطاراً تبقى متوازية).
static STRIP_LOCK: Mutex<()> = Mutex::new(());
/// عرض المصغّر بالبكسل — صغير للعرض فقط (الشريط تحت الفيديو).
const WIDTH: u32 = 160;

/// موضع المصغّر رقم k **داخل نطاق** [from, to] — أساس الزوم: نطاق ضيّق من
/// فيديو طويل يعطي إطارات بفوارق أجزاء من الثانية بدل عيّنة من ساعتين.
pub fn thumb_time_in(k: usize, count: usize, from: f64, to: f64) -> f64 {
    let (lo, hi) = clamp_range(from, to, f64::INFINITY);
    if count <= 1 {
        return if hi > lo { (lo + hi) / 2.0 } else { lo };
    }
    let per = (hi - lo) / count as f64;
    (lo + k as f64 * per + per / 2.0).min(hi)
}

/// حصر النطاق داخل [0, duration] وتصحيح المقلوب (from > to) — نقطة واحدة
/// يشاركها الأمر والاختبارات فلا تتكرّر قواعد الحدود.
pub fn clamp_range(from: f64, to: f64, duration: f64) -> (f64, f64) {
    let d = if duration.is_finite() && duration > 0.0 {
        duration
    } else if duration.is_infinite() {
        f64::INFINITY
    } else {
        0.0
    };
    let a = if from.is_finite() { from } else { 0.0 };
    let b = if to.is_finite() { to } else { d };
    let (a, b) = if b < a { (b, a) } else { (a, b) };
    (a.clamp(0.0, d), b.clamp(0.0, d))
}

/// أمر ffmpeg لالتقاط إطار واحد عند `t` — ‎-ss‎ قبل ‎-i‎ = بحث سريع،
/// وإخراج mjpeg على stdout (بلا ملفات مؤقتة).
pub fn frame_args(t: f64, video_url: &str) -> Vec<String> {
    vec![
        "-hide_banner".into(),
        "-loglevel".into(),
        "error".into(),
        "-ss".into(),
        format!("{t:.3}"),
        // مهلة قراءة ‎15s‎: رابط مُجزّأ أو بطيء لا يُعلّق المهمّة إلى الأبد
        "-rw_timeout".into(),
        "15000000".into(),
        "-i".into(),
        video_url.to_string(),
        "-frames:v".into(),
        "1".into(),
        "-vf".into(),
        format!("scale={WIDTH}:-2"),
        "-an".into(),
        "-sn".into(),
        "-dn".into(),
        "-f".into(),
        "mjpeg".into(),
        "-".into(),
    ]
}

/// استخراج إطار واحد → JPEG خام (نجاح = صورة صالحة SOI/EOI مهما كانت حالة ffmpeg).
fn grab(ffmpeg: &Path, video_url: &str, t: f64) -> Result<Vec<u8>, String> {
    let mut child = crate::core::proc::hidden(ffmpeg)
        .args(frame_args(t, video_url))
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("failed to spawn ffmpeg: {e}"))?;
    let mut out = Vec::new();
    if let Some(mut so) = child.stdout.take() {
        let _ = so.read_to_end(&mut out);
    }
    let mut err_tail = String::new();
    if let Some(se) = child.stderr.take() {
        use std::io::Read;
        let mut buf = String::new();
        let _ = se.take(2048).read_to_string(&mut buf);
        err_tail = buf
            .lines()
            .rev()
            .find(|l| !l.trim().is_empty())
            .unwrap_or("")
            .to_string();
    }
    let _ = child.wait();
    if out.len() > 4 && out.starts_with(&[0xFF, 0xD8]) && out.ends_with(&[0xFF, 0xD9]) {
        Ok(out)
    } else if err_tail.is_empty() {
        Err(format!("no frame at {t:.1}s"))
    } else {
        Err(err_tail)
    }
}

/// بناء شريط مصغّرات كامل: كل إطار كـ data-URL جاهز للـ DOM.
/// الفشل التام = خطأ صريح؛ نجاح جزئي = الإطارات المتاحة (الشريط يكتمل لاحقاً).
/// الالتقاط **متوازٍ**: كل إطار عملية ffmpeg مستقلة (‎-ss‎ بحث سريع على الرابط
/// التقدّمي ‎~0.6‎ ث) فيمتلئ الشريط جولة واحدة بدل ‎14‎ جولة متتالية.
pub fn collect(ffmpeg: &Path, video_url: &str, duration: f64) -> Result<Vec<Vec<u8>>, String> {
    collect_range(ffmpeg, video_url, 0.0, duration)
}

/// نفس `collect` لكن لنطاق زمني محدَّد (زوم الشريط) — كل إطار من **وسط**
/// فترته داخل النطاق، فيبقى الشريط صورة صادقة لما يُعرض تحته.
pub fn collect_range(
    ffmpeg: &Path,
    video_url: &str,
    from: f64,
    to: f64,
) -> Result<Vec<Vec<u8>>, String> {
    let (lo, hi) = clamp_range(from, to, f64::INFINITY);
    let n = if hi > lo { COUNT } else { 1 };
    let mut got: Vec<(usize, Result<Vec<u8>, String>)> = std::thread::scope(|s| {
        let handles: Vec<_> = (0..n)
            .map(|k| {
                let t = thumb_time_in(k, n, lo, hi);
                s.spawn(move || (k, grab(ffmpeg, video_url, t)))
            })
            .collect();
        handles
            .into_iter()
            .filter_map(|h| h.join().ok())
            .collect()
    });
    got.sort_by_key(|(k, _)| *k);
    let mut frames: Vec<Vec<u8>> = Vec::with_capacity(n);
    let mut last_err = String::new();
    for (_, res) in got {
        match res {
            Ok(bytes) => frames.push(bytes),
            Err(e) => last_err = e,
        }
    }
    if frames.is_empty() {
        Err(if last_err.is_empty() {
            "ffmpeg produced no frames".to_string()
        } else {
            last_err
        })
    } else {
        Ok(frames)
    }
}

fn data_url(bytes: &[u8]) -> String {
    format!("data:image/jpeg;base64,{}", crate::core::analyze::base64_encode(bytes))
}

/// إطارات خام → data-URL جاهزة للـ DOM (يستعملها المسار الكامل والزوم).
pub fn data_urls(frames: &[Vec<u8>]) -> Vec<String> {
    frames.iter().map(|b| data_url(b)).collect()
}

// ── كاش القرص ─────────────────────────────────────────────────────────────
// الإطارات لا تتغيّر لفيديو ثابت، فاستخراجها في كل فتح نافذة كان يكلّف
// عملية `-g` (‎~3.7 ث) + ‎14‎ عملية ffmpeg (‎~2.2 ث) بلا فائدة. الكاش يجعل
// العودة للمقطع نفسه فورية. المفتاح من **رابط المقطع المستقر** لا من رابط
// ‎-g‎ المؤقت (وإلا انكسر الكاش كل مرة)، ويشمل المدة والعدد.

/// سقف حجم مجلد الكاش الإجمالي.
pub const CACHE_MAX_BYTES: u64 = 200 * 1024 * 1024;
/// صلاحية الإطار المخزَّن — احتياط لو أعيد رفع الفيديو بمحتوى آخر.
pub const CACHE_TTL: Duration = Duration::from_secs(14 * 24 * 3600);

const FNV_OFFSET: u64 = 0xcbf2_9ce4_8422_2325;
const FNV_PRIME: u64 = 0x0000_0100_0000_01b3;

fn fnv(h: &mut u64, bytes: &[u8]) {
    for b in bytes {
        *h ^= *b as u64;
        *h = h.wrapping_mul(FNV_PRIME);
    }
}

/// بصمة محتوى الشريط: رابط المقطع + المدة (بعشر الثواني) + العدد.
pub fn cache_key(url: &str, duration: f64) -> String {
    let mut h = FNV_OFFSET;
    fnv(&mut h, url.as_bytes());
    let tenths: i64 = if duration.is_finite() && duration > 0.0 {
        (duration * 10.0).round() as i64
    } else {
        -1
    };
    fnv(&mut h, &tenths.to_le_bytes());
    fnv(&mut h, &(COUNT as u64).to_le_bytes());
    format!("{h:016x}")
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// قراءة شريط مخزَّن — `None` لو لا كاش أو ناقص أو بائت.
/// `meta.json` يُكتب **آخراً** فهو علامة اكتمال: مجلد بلا meta لا يُخدم.
pub fn read_cached(dir: &Path, key: &str, now: u64) -> Option<Vec<Vec<u8>>> {
    let entry = dir.join(key);
    let text = std::fs::read_to_string(entry.join("meta.json")).ok()?;
    let meta: serde_json::Value = serde_json::from_str(&text).ok()?;
    let count = meta.get("count")?.as_u64()? as usize;
    let at = meta.get("at")?.as_u64()?;
    if count == 0 || count > COUNT || now.saturating_sub(at) > CACHE_TTL.as_secs() {
        return None;
    }
    let mut frames = Vec::with_capacity(count);
    for k in 0..count {
        frames.push(std::fs::read(entry.join(format!("f{k}.jpg"))).ok()?);
    }
    Some(frames)
}

/// تخزين شريط (خام JPEG) — الأخطاء تُرجَع للمستدعي الذي يتجاهلها: كاش تحسين لا صحة.
pub fn write_cached(dir: &Path, key: &str, frames: &[Vec<u8>], now: u64) -> std::io::Result<()> {
    let entry = dir.join(key);
    std::fs::create_dir_all(&entry)?;
    for (k, bytes) in frames.iter().enumerate() {
        std::fs::write(entry.join(format!("f{k}.jpg")), bytes)?;
    }
    let meta = serde_json::json!({ "count": frames.len(), "at": now });
    std::fs::write(entry.join("meta.json"), meta.to_string())?;
    Ok(())
}

/// تقليم بالحجم: حذف المداخل الأقدم (آخر تعديل) حتى النزول تحت السقف.
pub fn prune(dir: &Path, max_bytes: u64) {
    let Ok(read) = std::fs::read_dir(dir) else {
        return;
    };
    let mut entries: Vec<(PathBuf, u64, SystemTime)> = Vec::new();
    for item in read.flatten() {
        let path = item.path();
        if !path.is_dir() {
            continue;
        }
        let mut size = 0u64;
        let mut newest = SystemTime::UNIX_EPOCH;
        if let Ok(files) = std::fs::read_dir(&path) {
            for f in files.flatten() {
                if let Ok(m) = f.metadata() {
                    size += m.len();
                    if let Ok(t) = m.modified() {
                        newest = newest.max(t);
                    }
                }
            }
        }
        entries.push((path, size, newest));
    }
    let mut total: u64 = entries.iter().map(|(_, s, _)| *s).sum();
    if total <= max_bytes {
        return;
    }
    entries.sort_by_key(|(_, _, t)| *t);
    for (path, size, _) in entries {
        if total <= max_bytes {
            break;
        }
        if std::fs::remove_dir_all(&path).is_ok() {
            total = total.saturating_sub(size);
        }
    }
}

/// شريط جاهز من الكاش (data-URL) — `None` لو لا كاش صالح. لا يمسّ أي أداة.
pub fn cached(url: &str, duration: f64, dir: &Path) -> Option<Vec<String>> {
    read_cached(dir, &cache_key(url, duration), now_secs()).map(|f| data_urls(&f))
}

/// استخراج من **رابط البث** ثم تخزين بمفتاح **الرابط المستقر** (صفحة المقطع)،
/// لأن رابط `-g` ينتهي بعد ساعات فتضيع الفائدة لو كان هو المفتاح.
pub fn run_and_store(
    ffmpeg: &Path,
    stable_url: &str,
    stream_url: &str,
    duration: f64,
    dir: &Path,
) -> Result<Vec<String>, String> {
    // شريط واحد في الوقت الواحد — يحمي من تراكم العمليات عند النقر السريع
    let _strip = STRIP_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let frames = collect(ffmpeg, stream_url, duration)?;
    let _ = write_cached(dir, &cache_key(stable_url, duration), &frames, now_secs());
    prune(dir, CACHE_MAX_BYTES);
    Ok(data_urls(&frames))
}

/// شريط لنطاق زوم: **بلا كاش قرص** — كل إزاحة تمرير تُنتج نطاقاً جديداً،
/// فمفتاح جديد لكل نطاق ينفخ المجلد بلا سقف. الذاكرة في الواجهة تكفي.
pub fn strip_range(
    ffmpeg: &Path,
    video_url: &str,
    from: f64,
    to: f64,
) -> Result<Vec<String>, String> {
    let _strip = STRIP_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let frames = collect_range(ffmpeg, video_url, from, to)?;
    Ok(data_urls(&frames))
}

use std::io::Read;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frame_args_seek_before_input_and_one_jpeg_to_stdout() {
        let args = frame_args(12.5, "https://cdn/v.mp4");
        let joined = args.join(" ");
        let ss = args.iter().position(|a| a == "-ss").unwrap();
        let rt = args.iter().position(|a| a == "-rw_timeout").unwrap();
        let i = args.iter().position(|a| a == "-i").unwrap();
        assert!(ss < rt && rt < i, "‎-ss‎ ثم مهلة القراءة ثم ‎-i‎: {joined}");
        assert!(joined.contains("-ss 12.500"), "{joined}");
        assert!(args.iter().any(|a| a == "15000000"), "مهلة ‎15s‎ ضدّ التعلّق");
        assert!(joined.contains("-frames:v 1"), "إطار واحد لكل استدعاء");
        assert_eq!(args.last().map(String::as_str), Some("-"), "الإخراج stdout");
        assert!(joined.contains("scale=160:-2"), "عرض مصغّر ثابت");
    }

    #[test]
    fn thumb_times_are_inside_duration_and_ascending() {
        let dur = 600.0;
        let n = COUNT;
        let mut prev = -1.0;
        for k in 0..n {
            let t = thumb_time_in(k, n, 0.0, dur);
            assert!((0.0..=dur).contains(&t), "خارج الحدود: {t}");
            assert!(t > prev, "غير تصاعدي عند {k}");
            prev = t;
        }
        assert!(thumb_time_in(0, n, 0.0, dur) > 0.0, "الأول وسط فترته لا الصفر");
        assert!(thumb_time_in(n - 1, n, 0.0, dur) < dur, "الأخير قبل النهاية");
        // بلا مدة: إطار واحد في المنتصف (أو الصفر لمدة مجهولة)
        assert_eq!(thumb_time_in(0, 1, 0.0, 0.0), 0.0);
        assert_eq!(thumb_time_in(0, 1, 0.0, 100.0), 50.0);
    }

    /// الزوم: نطاق ضيّق يعطي إطارات متقاربة (أجزاء من الثانية) لا عيّنة من
    /// كامل المدة — أساس «تدريج أدق» في الفيديوهات الطويلة.
    #[test]
    fn thumb_times_inside_a_zoom_range_are_fine_grained() {
        let (from, to) = (7200.0, 7210.0); // 10 ثوانٍ داخل فيديو ساعتين
        let n = COUNT;
        let times: Vec<f64> = (0..n).map(|k| thumb_time_in(k, n, from, to)).collect();
        assert!(times[0] > from && times[0] < from + 1.0, "أول إطار: {}", times[0]);
        assert!(
            times[n - 1] < to && times[n - 1] > to - 1.0,
            "آخر إطار: {}",
            times[n - 1]
        );
        for w in times.windows(2) {
            assert!(w[1] > w[0], "غير تصاعدي: {w:?}");
            assert!(w[1] - w[0] < 1.0, "الخطوة خشنة: {}", w[1] - w[0]);
        }
        // نطاق مقلوب يُصحَّح، ونطاق صفري يعطي إطاراً واحداً في بدايته
        assert_eq!(thumb_time_in(0, 1, 30.0, 10.0), 20.0);
        assert_eq!(thumb_time_in(0, 1, 12.0, 12.0), 12.0);
    }

    #[test]
    fn clamp_range_orders_and_bounds() {
        assert_eq!(clamp_range(-5.0, 10.0, 100.0), (0.0, 10.0));
        assert_eq!(clamp_range(50.0, 500.0, 100.0), (50.0, 100.0));
        assert_eq!(clamp_range(90.0, 10.0, 100.0), (10.0, 90.0));
        assert_eq!(clamp_range(f64::NAN, f64::NAN, 100.0), (0.0, 100.0));
        assert_eq!(clamp_range(0.0, 10.0, 0.0), (0.0, 0.0), "بلا مدة");
    }

    #[test]
    fn unknown_duration_collapses_to_single_frame() {
        let args = frame_args(thumb_time_in(0, 1, 0.0, 0.0), "u");
        assert!(args.contains(&"0.000".to_string()));
        assert_eq!(args.iter().filter(|a| *a == "-frames:v").count(), 1);
    }

    fn tmp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "du-thumbs-{}-{}-{}",
            tag,
            std::process::id(),
            now_secs()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn cache_key_is_stable_and_content_sensitive() {
        let a = cache_key("https://youtu.be/x", 610.0);
        assert_eq!(a.len(), 16);
        // فرق أقل من عُشر ثانية لا يكسر الكاش
        assert_eq!(a, cache_key("https://youtu.be/x", 610.04));
        assert_ne!(a, cache_key("https://youtu.be/y", 610.0));
        assert_ne!(a, cache_key("https://youtu.be/x", 611.0));
        assert_ne!(a, cache_key("https://youtu.be/x", 0.0));
    }

    #[test]
    fn cached_frames_roundtrip_and_expire() {
        let dir = tmp_dir("rt");
        let key = cache_key("https://youtu.be/z", 120.0);
        let frames = vec![vec![0xFFu8, 0xD8, 1, 2], vec![0xFFu8, 0xD8, 3, 4]];
        assert!(read_cached(&dir, &key, 1000).is_none(), "لا كاش بعد");
        write_cached(&dir, &key, &frames, 1000).unwrap();
        assert_eq!(read_cached(&dir, &key, 1000).unwrap(), frames);
        // بائت بعد الصلاحية
        assert!(read_cached(&dir, &key, 1000 + CACHE_TTL.as_secs() + 1).is_none());
        // مجلد بلا meta = كتابة انقطعت — لا يُخدم
        std::fs::remove_file(dir.join(&key).join("meta.json")).unwrap();
        assert!(read_cached(&dir, &key, 1000).is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn prune_frees_space_oldest_first() {
        let dir = tmp_dir("prune");
        for n in 0..3 {
            let key = cache_key(&format!("u{n}"), 60.0);
            write_cached(&dir, &key, &[vec![0u8; 1000]], 1000).unwrap();
        }
        prune(&dir, 1500);
        let left = std::fs::read_dir(&dir).unwrap().flatten().count();
        assert!(left < 3, "لم يُحذف شيء: {left}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// `cached` يخدم من القرص بلا أي أداة (لا ffmpeg ولا yt-dlp).
    #[test]
    fn cached_serves_disk_without_any_tool() {
        let dir = tmp_dir("serve");
        let url = "https://youtu.be/served";
        assert!(cached(url, 90.0, &dir).is_none(), "لا كاش بعد");
        let key = cache_key(url, 90.0);
        write_cached(&dir, &key, &[vec![0xFFu8, 0xD8, 9, 9]], now_secs()).unwrap();
        let frames = cached(url, 90.0, &dir).expect("يُخدم من الكاش");
        assert_eq!(frames.len(), 1);
        assert!(frames[0].starts_with("data:image/jpeg;base64,"));
        // مدة مختلفة = مفتاح آخر = لا كاش
        assert!(cached(url, 120.0, &dir).is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
