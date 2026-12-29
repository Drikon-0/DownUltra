//! قصّ المقطع بسرعة: مانيفست HLS ← `ffmpeg -ss/-t -c copy` على نطاق التجزئات فقط.
//!
//! **لماذا لا `--download-sections`؟** قياس عملي 2026-11-03 على فيديو 27 دقيقة
//! (‎6faJegbKxao‎) بقطع ‎30‎ ثانية من ‎13:20‎:
//! - `--download-sections` (طريقته الحالية) = **تعليق بلا ملف** بعد ‎76‎ ثانية
//!   (ثلاث محاولات: ‎bv*+ba‎ · ‎bv*[height<=1080]+ba‎ · ‎https‎ صريح).
//! - المانيفست نفسه مع ffmpeg مباشرة = **‎2–4‎ ثوانٍ** لنفس المقطع.
//! السبب: مسار `--download-sections` ينزّل عبر ffmpeg بطلب واحد مفتوح، ويوتيوب
//! يخنق أي طلب قطعة أكبر من ‎10‎ م.ب إلى عشرات الك.ب/ث؛ أما تجزئات HLS فصغيرة
//! (~‎6‎ ث للقطعة) فيقرأ ffmpeg التجازئات التي تغطّي النطاق فقط بلا خنق.
//!
//! ⚠️ نقي من tauri: عمليات خارجية فقط، والتقدّم عبر callbacks.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{LazyLock, Mutex};

use crate::core::download::{sanitize_title, DlDone, DlProgress, DlSpec, Section};

/// أسماء الملفات المحجوزة في هذه الجلسة — تمنع جزأين من الكتابة في مسار واحد.
static TAKEN: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(|| Mutex::new(HashSet::new()));

/// العمليات الجارية لهذا المسار (مفتاح = `job_id`) — إلغاؤها يقتل الخطوة الحالية.
static RUNNING: LazyLock<Mutex<HashMap<u64, Child>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

/// قالب الاسم: نداء `-g` واحد يعيد الاسم النهائي ثم روابط البثّ.
const NAME_TEMPLATE: &str = "%(title)s [%(id)s]";

/// سبب التوقّف: إلغاء المستخدم · تراجع للمسار القديم · فشل صريح.
enum Stop {
    Cancelled,
    /// لا مانيفست HLS أو فشلت خطوة → يُترك الأمر لمسار `--download-sections`.
    Fallback,
    Failed(String),
}

/// سقف الارتفاع في المحدّد (`bestvideo[height<=1080]+…` → ‎1080‎).
pub fn height_cap(selector: &str) -> Option<u64> {
    let at = selector.find("height<=")?;
    let digits: String = selector[at + "height<=".len()..]
        .chars()
        .take_while(char::is_ascii_digit)
        .collect();
    digits.parse().ok()
}

/// محدّد HLS بنفس سقف جودة المستخدم، مع تفضيل ‎h264‎ (توافق mp4) ثم أي ترميز.
/// الصيغ المقصودة هي `m3u8_native` وحدها: تجزئات صغيرة لا تُخنق.
pub fn hls_selector(selector: &str, audio_only: bool) -> String {
    if audio_only {
        return "ba[protocol*=m3u8]/bestaudio[protocol*=m3u8]".into();
    }
    let cap = height_cap(selector)
        .map(|h| format!("[height<={h}]"))
        .unwrap_or_default();
    format!(
        "bv*{cap}[protocol*=m3u8][vcodec^=avc1]+ba[protocol*=m3u8]\
         /bv*{cap}[protocol*=m3u8]+ba[protocol*=m3u8]"
    )
}

/// هل الرابط مانيفست HLS؟ (غير ذلك = رابط ملف واحد بطيء عند القصّ).
pub fn is_hls(url: &str) -> bool {
    url.contains("m3u8") || url.contains("/hls_playlist/")
}

/// مخرجات نداء `-g`: الاسم المطبوع ثم الروابط (فيديو ثم صوت).
#[derive(Debug, Default, PartialEq)]
pub struct Fetch {
    pub base: Option<String>,
    pub urls: Vec<String>,
}

/// يفصل سطر الاسم عن الروابط (يتجاهل الأسطر الفارغة والتحذيرات غير الرابطية).
pub fn parse_fetch(stdout: &str) -> Fetch {
    let mut fetch = Fetch::default();
    for line in stdout.lines().map(str::trim) {
        if line.is_empty() {
            continue;
        }
        if line.starts_with("http://") || line.starts_with("https://") {
            fetch.urls.push(line.to_string());
        } else if fetch.base.is_none() {
            fetch.base = Some(line.to_string());
        }
    }
    fetch
}

/// وسائط `yt-dlp -g`: محدّد HLS + عميل القصّ المجرَّب + فاصل الرابط.
pub fn url_args(selector: &str, audio_only: bool, url: &str) -> Vec<String> {
    let mut args: Vec<String> = vec![
        "--no-warnings".into(),
        // إجبار UTF-8: بلا ذلك يكتب yt-dlp العنوان بترميز ويندوز القديم (cp1256)
        // فتأتي بايتات غير صالحة وتُفقد الروابط (تراجع صامت للمسار البطيء).
        "--encoding".into(),
        "utf-8".into(),
        "-g".into(),
        "--print".into(),
        NAME_TEMPLATE.into(),
        "-f".into(),
        hls_selector(selector, audio_only),
    ];
    args.extend(crate::core::ytclient::client_args(
        crate::core::ytclient::SECTION_CLIENT,
    ));
    args.extend(crate::core::jsrt::current_args());
    args.push("--".into());
    args.push(url.to_string());
    args
}

/// وسائط قصّ **الفيديو** بدقة: ‎-ss‎ قبل ‎-i‎ مع إعادة ترميز يبدأ من نقطة المستخدم
/// **بالضبط**. قرار 2026-11-11 بعد قياس حيّ (‎DWrryTx0pPg‎): ‎-c copy‎ لا يبدأ إلا
/// من إطار المفتاح السابق، فطلب 10 ثوانٍ أنتج 12.17 وصار الصوت (وهو دقيق) متقدّماً
/// على الصورة بـ‎≈2.17‎ ث. الصوت يبقى نسخاً — نسخه دقيق أصلاً.
/// قياس السرعة على 30 ثانية 1080p60: نسخ 5 ث (مدة 31.98 خاطئة) · ‎veryfast 31‎ ث ·
/// ‎superfast 21‎ ث (47 م.ب) · ‎ultrafast 14‎ ث (105 م.ب): الميزان عند ‎superfast‎.
pub fn cut_video_args(url: &str, sec: &Section, out: &Path) -> Vec<String> {
    vec![
        "-nostdin".into(),
        "-y".into(),
        "-hide_banner".into(),
        "-loglevel".into(),
        "error".into(),
        "-ss".into(),
        format!("{:.3}", sec.start),
        "-t".into(),
        format!("{:.3}", sec.end - sec.start),
        "-i".into(),
        url.to_string(),
        "-an".into(),
        "-c:v".into(),
        "libx264".into(),
        "-preset".into(),
        "superfast".into(),
        "-crf".into(),
        "21".into(),
        "-pix_fmt".into(),
        "yuv420p".into(),
        "-avoid_negative_ts".into(),
        "make_zero".into(),
        out.display().to_string(),
    ]
}

/// وسائط قصّ ffmpeg: بحث قبل `-i` (نطاق التجزئات فقط) ثم نسخ بلا إعادة ترميز.
/// تُستخدم للصوت وللفيديو حين لا تتوفّر إعادة الترميز (`libx264`) كاحتياط.
pub fn cut_args(url: &str, sec: &Section, out: &Path) -> Vec<String> {
    vec![
        "-nostdin".into(),
        "-y".into(),
        "-hide_banner".into(),
        "-loglevel".into(),
        "error".into(),
        "-ss".into(),
        format!("{:.3}", sec.start),
        "-t".into(),
        format!("{:.3}", sec.end - sec.start),
        "-i".into(),
        url.to_string(),
        "-c".into(),
        "copy".into(),
        "-avoid_negative_ts".into(),
        "make_zero".into(),
        out.display().to_string(),
    ]
}

/// دمج الفيديو والصوت المقطوعين في mp4 واحد بلا إعادة ترميز.
pub fn merge_args(video: &Path, audio: &Path, out: &Path) -> Vec<String> {
    vec![
        "-nostdin".into(),
        "-y".into(),
        "-hide_banner".into(),
        "-loglevel".into(),
        "error".into(),
        "-i".into(),
        video.display().to_string(),
        "-i".into(),
        audio.display().to_string(),
        "-map".into(),
        "0:v:0".into(),
        "-map".into(),
        "1:a:0".into(),
        "-c".into(),
        "copy".into(),
        // الصوت قد يزيد أجزاء من الثانية على الصورة بعد القصّ الدقيق
        "-shortest".into(),
        "-movflags".into(),
        "+faststart".into(),
        out.display().to_string(),
    ]
}

/// دمج بديل عندما يرفض mp4 ترميز الصوت الأصلي: الفيديو نسخ والصوت AAC.
pub fn merge_args_aac(video: &Path, audio: &Path, out: &Path) -> Vec<String> {
    let mut args = merge_args(video, audio, out);
    let at = args.iter().position(|a| a == "copy").unwrap_or(args.len());
    let extra = ["copy", "-c:a", "aac", "-b:a", "192k"].map(str::to_string);
    args.splice(at..=at, extra);
    args
}

/// تحويل الصوت المقطوع إلى MP3 (نفس سلوك التحويل المعتاد عند «صوت فقط»).
pub fn mp3_args(input: &Path, out: &Path) -> Vec<String> {
    vec![
        "-nostdin".into(),
        "-y".into(),
        "-hide_banner".into(),
        "-loglevel".into(),
        "error".into(),
        "-i".into(),
        input.display().to_string(),
        "-vn".into(),
        "-c:a".into(),
        "libmp3lame".into(),
        "-q:a".into(),
        "0".into(),
        out.display().to_string(),
    ]
}

/// حمولة تقدّم مرحلة (بلا نسبة دقيقة: القصّ ثوانٍ معدودة).
fn tick(stage: &str, percent: f64) -> DlProgress {
    DlProgress {
        percent,
        speed: None,
        eta: None,
        frag: None,
        stage: Some(stage.to_string()),
    }
}

/// ينفّذ أمراً وينتظر انتهاءه مع تجميع المخرجات؛ `Err(Stop::Cancelled)` عند الإلغاء.
/// قراءة أنبوب فرعي كبايتات ثم فكّ ترميز متسامح.
/// `read_to_string` كان يُرجع نصاً **فارغاً** لكل مخرَج غير UTF-8 (عناوين
/// عربية بترميز cp1256) فتضيع الروابط ويتراجع القصّ السريع صامتاً.
pub fn read_pipe(pipe: Option<impl std::io::Read>) -> String {
    let mut bytes = Vec::new();
    if let Some(mut pipe) = pipe {
        let _ = pipe.read_to_end(&mut bytes);
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

fn run_step(job_id: u64, mut cmd: Command) -> Result<(bool, String, String), Stop> {
    let mut child = cmd
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| Stop::Failed(format!("failed to spawn: {e}")))?;
    let out_pipe = child.stdout.take();
    let err_pipe = child.stderr.take();
    let reader = std::thread::spawn(move || read_pipe(out_pipe));
    let err_reader = std::thread::spawn(move || read_pipe(err_pipe));
    RUNNING
        .lock()
        .map_err(|_| Stop::Failed("clip state poisoned".into()))?
        .insert(job_id, child);

    // انتظار بلا حجز القفل: `cancel_job` يحذف الطفل ليوقف الانتظار هنا
    loop {
        let mut guard = RUNNING
            .lock()
            .map_err(|_| Stop::Failed("clip state poisoned".into()))?;
        match guard.get_mut(&job_id) {
            Some(c) => {
                let exited = c.try_wait().ok().flatten().is_some();
                drop(guard);
                if exited {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(60));
            }
            None => return Err(Stop::Cancelled),
        }
    }
    let status = RUNNING
        .lock()
        .map_err(|_| Stop::Failed("clip state poisoned".into()))?
        .remove(&job_id)
        .and_then(|mut c| c.wait().ok())
        .map(|s| s.success())
        .unwrap_or(false);
    let stdout = reader.join().unwrap_or_default();
    let stderr = err_reader.join().unwrap_or_default();
    Ok((status, stdout, stderr))
}

/// يقتل خطوة القصّ الجارية (`false` = لا شيء بهذا المفتاح).
pub fn cancel_job(job_id: u64) -> bool {
    RUNNING
        .lock()
        .ok()
        .and_then(|mut g| g.remove(&job_id))
        .map(|mut c| c.kill().is_ok())
        .unwrap_or(false)
}

/// آخر سطر خطأ مفيد من مخرجات ffmpeg/yt-dlp.
fn last_error(stderr: &str) -> String {
    stderr
        .lines()
        .rev()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .unwrap_or("clip failed")
        .to_string()
}

/// مسار الملف المؤقت بجانب النهائي (يُحذف دائماً في النهاية).
fn temp_path(dir: &Path, base: &str, tag: &str) -> PathBuf {
    dir.join(format!("{base}.{tag}"))
}

/// قلب القصّ: روابط ← قصّ كل مسار ← دمج/تحويل. يعيد المسار النهائي.
/// اسم ملف القصّ: ما كتبه المستخدم في حقل المسار يغلب عنوان يوتيوب —
/// كان الاسم المعدّل يُهمَل هنا فيبقى الملف باسمه الأصلي (طلب المالك 2026-11-04).
fn clip_base(name: Option<&str>, fetched: Option<&str>) -> String {
    let base = sanitize_title(name.or(fetched).unwrap_or("clip"));
    if base.is_empty() { "clip".to_string() } else { base }
}

/// أساس اسم متفرّد داخل المجلد: «X» ثم «X (2)» ثم «X (3)»…
/// لا يُكتب فوق ملف موجود ولا فوق جزء جارٍ (شكوى المالك: بقي الجزء الأخير فقط).
fn unique_base(dir: &Path, base: &str) -> String {
    let mut taken = TAKEN.lock().unwrap_or_else(|p| p.into_inner());
    for n in 1..1000u32 {
        let cand = if n == 1 { base.to_string() } else { format!("{base} ({n})") };
        let busy = taken.contains(&cand)
            || [".mp4", ".mp3", ".cut.v.mp4", ".cut.a.mka"]
                .iter()
                .any(|ext| dir.join(format!("{cand}{ext}")).exists());
        if !busy {
            taken.insert(cand.clone());
            return cand;
        }
    }
    base.to_string()
}

fn clip_once(
    job_id: u64,
    ytdlp: &Path,
    ffmpeg: &Path,
    spec: &DlSpec,
    on_progress: &mut impl FnMut(DlProgress),
    on_destination: &mut impl FnMut(String),
) -> Result<PathBuf, Stop> {
    let sec = spec.section.ok_or(Stop::Fallback)?;
    std::fs::create_dir_all(&spec.output_dir)
        .map_err(|e| Stop::Failed(format!("cannot create output dir: {e}")))?;

    on_progress(tick("resolve", 0.0));
    let mut fetch_cmd = crate::core::proc::hidden(ytdlp);
    fetch_cmd.args(url_args(&spec.selector, spec.audio_only, &spec.url));
    let (ok, stdout, stderr) = run_step(job_id, fetch_cmd)?;
    if !ok {
        eprintln!("clip url resolve failed: {}", last_error(&stderr));
        return Err(Stop::Fallback);
    }
    let fetch = parse_fetch(&stdout);
    let video = fetch.urls.first().filter(|_| !spec.audio_only);
    let audio = if spec.audio_only {
        fetch.urls.first()
    } else {
        fetch.urls.get(1)
    };
    // بلا رابط HLS لكل مسار مطلوب: المسار السريع لا يصلح لهذا الفيديو
    if video.is_some_and(|u| !is_hls(u)) || audio.is_some_and(|u| !is_hls(u)) {
        return Err(Stop::Fallback);
    }
    if video.is_none() && audio.is_none() {
        return Err(Stop::Fallback);
    }
    on_progress(tick("download", 15.0));

    let dir = spec.output_dir.clone();
    let base = unique_base(&dir, &clip_base(spec.name.as_deref(), fetch.base.as_deref()));
    let mut temps: Vec<PathBuf> = Vec::new();

    let mut cut = |args: Vec<String>, out: &Path| -> Result<(), Stop> {
        temps.push(out.to_path_buf());
        let mut cmd = crate::core::proc::hidden(ffmpeg);
        cmd.args(args);
        let (ok, _, err) = run_step(job_id, cmd)?;
        if ok {
            Ok(())
        } else {
            eprintln!("clip cut failed: {}", last_error(&err));
            Err(Stop::Fallback)
        }
    };

    let video_out = temp_path(&dir, &base, "cut.v.mp4");
    let audio_out = temp_path(&dir, &base, "cut.a.mka");
    if let Some(url) = video {
        // إعادة ترميز الفيديو = البداية المطلوبة بالضبط (بلا ما قبل إطار المفتاح).
        // محاولتان (تقطّع شبكة عابر) ثم احتياطي بالنسخ: أسرع لكنه يبدأ من إطار
        // المفتاح قبله — أفضل من إسقاط القصّ كلّه.
        let mut done = false;
        for _ in 0..2 {
            match cut(cut_video_args(url, &sec, &video_out), &video_out) {
                Ok(()) => {
                    done = true;
                    break;
                }
                Err(Stop::Cancelled) => return Err(Stop::Cancelled),
                Err(_) => continue,
            }
        }
        if !done {
            cut(cut_args(url, &sec, &video_out), &video_out)?;
        }
        on_progress(tick("download", 65.0));
    }
    if let Some(url) = audio {
        cut(cut_args(url, &sec, &audio_out), &audio_out)?;
        on_progress(tick("download", 85.0));
    }

    on_progress(tick("process", 90.0));
    let final_path = if spec.audio_only {
        let mp3 = dir.join(format!("{base}.mp3"));
        let mut cmd = crate::core::proc::hidden(ffmpeg);
        cmd.args(mp3_args(&audio_out, &mp3));
        let (ok, _, err) = run_step(job_id, cmd)?;
        if ok {
            mp3
        } else {
            eprintln!("clip audio convert failed: {}", last_error(&err));
            audio_out.clone()
        }
    } else {
        let mp4 = dir.join(format!("{base}.mp4"));
        let mut cmd = crate::core::proc::hidden(ffmpeg);
        cmd.args(merge_args(&video_out, &audio_out, &mp4));
        let (ok, _, err) = run_step(job_id, cmd)?;
        if !ok {
            // صوت لا يقبله mp4 (opus) — إعادة ترميز الصوت وحده (ثانية لملف ثوانٍ)
            eprintln!("clip merge retry with aac: {}", last_error(&err));
            let mut retry = crate::core::proc::hidden(ffmpeg);
            retry.args(merge_args_aac(&video_out, &audio_out, &mp4));
            let (ok2, _, err2) = run_step(job_id, retry)?;
            if !ok2 {
                eprintln!("clip merge failed: {}", last_error(&err2));
                return Err(Stop::Fallback);
            }
        }
        mp4
    };
    if !final_path.is_file() {
        return Err(Stop::Fallback);
    }
    on_destination(final_path.display().to_string());
    on_progress(tick("process", 100.0));
    for temp in temps {
        let _ = std::fs::remove_file(temp);
    }
    Ok(final_path)
}

/// بدء قصّ سريع لوظيفة (`job_id`): أي فشل غير الإلغاء يتراجع لمسار
/// `--download-sections` القديم حتى لا يفقد المستخدم القصّ كلياً.
pub fn start_job(
    job_id: u64,
    ytdlp: &Path,
    ffmpeg: &Path,
    spec: DlSpec,
    mut on_progress: impl FnMut(DlProgress) + Send + 'static,
    mut on_destination: impl FnMut(String) + Send + 'static,
    on_done: impl FnOnce(DlDone) + Send + 'static,
) -> Result<(), String> {
    {
        let guard = RUNNING
            .lock()
            .map_err(|_| "clip state poisoned".to_string())?;
        if guard.contains_key(&job_id) {
            return Err("a download is already running".into());
        }
    }
    let ytdlp = ytdlp.to_path_buf();
    let ffmpeg = ffmpeg.to_path_buf();
    std::thread::spawn(move || {
        match clip_once(job_id, &ytdlp, &ffmpeg, &spec, &mut on_progress, &mut on_destination) {
            Ok(path) => {
                let size = std::fs::metadata(&path).ok().map(|m| m.len());
                on_done(DlDone {
                    ok: true,
                    path: Some(path.display().to_string()),
                    size,
                    message: "completed".into(),
                });
            }
            Err(Stop::Cancelled) => on_done(DlDone {
                ok: false,
                path: None,
                size: None,
                message: "cancelled".into(),
            }),
            Err(Stop::Failed(message)) => on_done(DlDone {
                ok: false,
                path: None,
                size: None,
                message,
            }),
            Err(Stop::Fallback) => {
                // المسار القديم: `--download-sections` بعميله المجرَّب
                let mut legacy = spec;
                legacy.ffmpeg = None;
                if let Err(e) = crate::core::download::start_job(
                    job_id,
                    &ytdlp,
                    legacy,
                    on_progress,
                    on_destination,
                    on_done,
                ) {
                    eprintln!("clip fallback failed: {e}");
                }
            }
        }
    });
    Ok(())
}

#[cfg(test)]
#[path = "clip_tests.rs"]
mod tests;
