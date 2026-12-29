//! اختبارات وحدة القصّ السريع (منفصلة كي لا يتخطى clip.rs حدّ الأسطر).

use super::*;

    fn section() -> Section {
        Section::new(800.0, 830.0).unwrap()
    }

    #[test]
    fn unique_base_never_repeats_inside_one_session() {
        let dir = std::env::temp_dir().join("du-clip-names-do-not-exist");
        let a = unique_base(&dir, "مقطع");
        let b = unique_base(&dir, "مقطع");
        assert_eq!(a, "مقطع");
        assert_eq!(b, "مقطع (2)", "اسم ثانٍ لا يكتب فوق الأول");
    }

    #[test]
    fn clip_base_prefers_the_user_name_over_the_video_title() {
        assert_eq!(clip_base(Some("مقطعي"), Some("Morvex [id]")), "مقطعي");
        assert_eq!(clip_base(None, Some("Morvex [id]")), "Morvex [id]");
        assert_eq!(clip_base(None, None), "clip");
        assert_eq!(clip_base(Some("a/b"), None), "a_b", "محظورات ويندوز ممحوتة");
    }

    #[test]
    fn height_cap_reads_user_quality_and_defaults_to_none() {
        assert_eq!(height_cap("bestvideo[height<=1080]+bestaudio/best[height<=1080]"), Some(1080));
        assert_eq!(height_cap("bv*+ba/b"), None);
        assert_eq!(height_cap("bv[height<=]+ba"), None);
    }

    #[test]
    fn hls_selector_keeps_quality_and_forces_m3u8_then_h264() {
        let video = hls_selector("bestvideo[height<=720]+bestaudio/best[height<=720]", false);
        assert!(video.starts_with("bv*[height<=720][protocol*=m3u8][vcodec^=avc1]+ba[protocol*=m3u8]"));
        assert!(video.contains("/bv*[height<=720][protocol*=m3u8]+ba[protocol*=m3u8]"));
        let best = hls_selector("bv*+ba/b", false);
        assert!(best.contains("bv*[protocol*=m3u8]"), "بلا سقف: أفضل HLS متاح");
        assert!(!best.contains("height<="));
        let audio = hls_selector("bestaudio/best", true);
        assert!(audio.starts_with("ba[protocol*=m3u8]"), "صوت: HLS أولاً");
        assert!(!audio.contains("bv*"), "صوت فقط بلا فيديو");
    }

    #[test]
    fn parse_fetch_separates_name_and_stream_urls() {
        let out = "\r\nThe Title [abc]\r\nhttps://manifest.googlevideo.com/api/manifest/hls_playlist/x\r\nhttps://manifest.googlevideo.com/api/manifest/hls_playlist/y\r\n";
        let f = parse_fetch(out);
        assert_eq!(f.base.as_deref(), Some("The Title [abc]"));
        assert_eq!(f.urls.len(), 2, "فيديو ثم صوت");
        assert!(is_hls(&f.urls[0]) && is_hls(&f.urls[1]));
        assert_eq!(parse_fetch(""), Fetch::default(), "مخرج فارغ");
    }

    #[test]
    fn non_hls_urls_are_rejected() {
        assert!(is_hls("https://manifest.googlevideo.com/api/manifest/hls_playlist/x"));
        assert!(is_hls("https://x/y/index.m3u8?z=1"));
        assert!(!is_hls("https://rr2---sn-x.googlevideo.com/videoplayback?itag=251"));
    }

    #[test]
    fn url_args_use_g_print_and_section_client_before_separator() {
        let args = url_args("bv*+ba/b", false, "https://youtu.be/x");
        assert!(args.contains(&"-g".to_string()), "-g في نفس النداء");
        assert!(
            args.windows(2)
                .any(|w| w[0] == "--encoding" && w[1] == "utf-8"),
            "إجبار UTF-8 على الأنبوب: {args:?}"
        );
        assert!(args.contains(&NAME_TEMPLATE.to_string()), "الاسم في نفس النداء");
        let joined = args.join(" ");
        assert!(joined.contains("youtube:player_client=tv_embedded"));
        let sep = args.iter().position(|a| a == "--").expect("فاصل");
        assert_eq!(args.len() - 2, sep, "الرابط بعد الفاصل مباشرة");
    }

    #[test]
    fn cut_args_seek_before_input_and_copy_without_reencode() {
        let out = PathBuf::from("C:/o/clip.cut.v.mp4");
        let args = cut_args("https://m/x.m3u8", &section(), &out);
        let ss = args.iter().position(|a| a == "-ss").unwrap();
        let input = args.iter().position(|a| a == "-i").unwrap();
        assert!(ss < input, "بحث قبل -i = قراءة التجزئات المطلوبة فقط");
        let joined = args.join(" ");
        assert!(joined.contains("-ss 800.000"), "{joined}");
        assert!(joined.contains("-t 30.000"), "{joined}");
        assert!(joined.contains("-c copy"), "بلا إعادة ترميز");
        assert_eq!(args.last().unwrap(), &out.display().to_string());
    }

    #[test]
    fn merge_and_mp3_args_map_both_streams() {
        let joined = merge_args(
            Path::new("v.mp4"),
            Path::new("a.m4a"),
            Path::new("out.mp4"),
        )
        .join(" ");
        assert!(joined.contains("-map 0:v:0 -map 1:a:0"), "{joined}");
        // الصوت قد يزيد أجزاء من الثانية على الصورة بعد القصّ الدقيق
        assert!(joined.contains("-shortest"), "{joined}");
        assert!(joined.contains("-c copy") && joined.contains("+faststart"));
        let mp3 = mp3_args(Path::new("a.m4a"), Path::new("out.mp3")).join(" ");
        assert!(mp3.contains("-c:a libmp3lame") && mp3.contains("-q:a 0"));
    }

    #[test]
    fn cancel_unknown_job_is_false() {
        assert!(!cancel_job(987_654));
    }

    /// الفيديو وحده يُعاد ترميزه: ‎-ss‎ قبل ‎-i‎ فيبدأ من نقطة المستخدم بالضبط
    /// (‎-c copy‎ يبدأ من إطار المفتاح قبله فيزيد الطول وينفصل عن الصوت).
    #[test]
    fn cut_video_args_reencode_from_the_exact_start() {
        let out = PathBuf::from("C:/o/clip.cut.v.mp4");
        let args = cut_video_args("https://m/x.m3u8", &section(), &out);
        let ss = args.iter().position(|a| a == "-ss").unwrap();
        let input = args.iter().position(|a| a == "-i").unwrap();
        let joined = args.join(" ");
        assert!(ss < input, "بحث قبل -i = لا تنزيل الفيديو كاملاً");
        assert!(joined.contains("-ss 800.000") && joined.contains("-t 30.000"));
        assert!(joined.contains("-c:v libx264"), "{joined}");
        assert!(!joined.contains("-c copy"), "بلا نسخ: النسخ يزيح البداية");
        assert!(joined.contains("-an") && joined.contains("-pix_fmt yuv420p"));
        assert_eq!(args.last().unwrap(), &out.display().to_string());
    }

    /// اختبار شبكة حقيقي (cargo test clip_live -- --ignored --nocapture):
    /// 30 ثانية من فيديو 27 دقيقة — يجب أن يُنتج ملفاً بنطاق القصّ وحده.
    #[test]
    #[ignore = "شبكة: يشغّل yt-dlp/ffmpeg الحقيقيين"]
    fn clip_live_produces_only_the_cut_range() {
        let ytdlp = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target/debug/engine/yt-dlp.exe");
        if !ytdlp.is_file() {
            eprintln!("skip: yt-dlp غير مثبَّت في مسار التطوير");
            return;
        }
        let dir = std::env::temp_dir().join("du-clip-live");
        let _ = std::fs::remove_dir_all(&dir);
        let spec = DlSpec {
            url: "https://www.youtube.com/watch?v=6faJegbKxao".into(),
            selector: "bestvideo[height<=1080]+bestaudio/best[height<=1080]".into(),
            audio_only: false,
            ffmpeg_available: true,
            ffmpeg: Some(PathBuf::from("ffmpeg")),
            output_dir: dir.clone(),
            out_template: "%(title)s [%(id)s].%(ext)s".into(),
            name: None,
            subs: None,
            section: Section::new(800.0, 830.0),
            concurrent: 5,
            limit_rate: None,
        };
        let started = std::time::Instant::now();
        let path = clip_once(0, &ytdlp, Path::new("ffmpeg"), &spec, &mut |_| {}, &mut |_| {})
            .unwrap_or_else(|_| panic!("القصّ السريع فشل"));
        eprintln!("clip done in {:?}: {}", started.elapsed(), path.display());
        assert!(path.is_file(), "الملف النهائي موجود");
        assert!(
            std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0) > 200_000,
            "مقطع 30 ثانية 1080p أكبر من 200 ك.ب"
        );
        assert_eq!(path.extension().and_then(|e| e.to_str()), Some("mp4"));
        let leftovers: Vec<String> = std::fs::read_dir(&dir)
            .map(|it| {
                it.filter_map(Result::ok)
                    .map(|e| e.file_name().to_string_lossy().to_string())
                    .filter(|n| n.contains("cut."))
                    .collect()
            })
            .unwrap_or_default();
        assert!(leftovers.is_empty(), "بقايا مؤقتة: {leftovers:?}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// أنبوب بترميز ويندوز القديم (cp1256) لا يُفقد المخرَج: العنوان يبقى نصاً
    /// والروابط ASCII تُقرأ كاملة — سابقاً كان `read_to_string` يُرجع نصاً فارغاً
    /// فيتراجع القصّ السريع صامتاً عند أي عنوان عربي.
    #[test]
    fn read_pipe_survives_legacy_codepage_bytes() {
        // "مين سرق" بترميز cp1256 كما يكتبه yt-dlp على أنبوب غير UTF-8
        let mut bytes: Vec<u8> = vec![0xe3, 0xed, 0xe4, 0x20, 0xd3, 0xd1, 0xde, 0x0a];
        bytes.extend_from_slice(b"https://manifest.googlevideo.com/x.m3u8\n");
        let text = read_pipe(Some(&bytes[..]));
        assert!(
            text.contains("https://manifest.googlevideo.com/x.m3u8"),
            "الروابط تُقرأ كاملة: {text:?}"
        );
        assert!(!text.is_empty(), "لا مخرَج فارغ أبداً");
        assert!(!text.starts_with("https://"), "العنوان بقي في مكانه");
    }
