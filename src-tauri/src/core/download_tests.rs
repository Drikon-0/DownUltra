//! اختبارات وحدة التنزيل (منفصلة كي لا يتخطى download.rs حدّ الأسطر).
    use super::*;
    use crate::core::lines::{parse_destination, parse_final_path, parse_progress_line};

    fn spec(audio: bool) -> DlSpec {
        DlSpec {
            url: "https://youtu.be/x".into(),
            selector: "bestvideo[height<=720]+bestaudio/best[height<=720]".into(),
            audio_only: audio,
            ffmpeg_available: true,
            ffmpeg: None,
            output_dir: PathBuf::from("C:/Downloads"),
            out_template: "%(title)s [%(id)s].%(ext)s".into(),
            name: None,
            subs: None,
            section: None,
            concurrent: CONCURRENT_FRAGMENTS,
            limit_rate: None,
        }
    }

    #[test]
    fn build_args_forces_utf8_output() {
        let args = build_args(&spec(true));
        assert!(
            args.windows(2).any(|w| w[0] == "--encoding" && w[1] == "utf-8"),
            "بلا UTF-8 تخرج بايتات cp1256 فتقطع قراءتنا التدفّق (Errno 22)"
        );
    }

    #[test]
    fn out_template_is_unique_and_safe_for_windows() {
        // عنوان مقطع + id من القالب: مساران لا يتشاركان اسم الملف أبداً
        let tpl = out_template_for(Some("Trailer: Part | 1"));
        assert!(tpl.starts_with("Trailer_ Part _ 1 [%(id)s]"), "{tpl}");
        assert!(!tpl.contains(':') && !tpl.contains('|'), "محظورات ويندوز ممحوتة");
        assert_eq!(out_template_for(None), "%(title)s [%(id)s].%(ext)s");
        assert_eq!(out_template_for(Some("  ..  ")), "%(title)s [%(id)s].%(ext)s");
    }

    #[test]
    fn user_name_template_drops_the_id_suffix_and_sanitizes() {
        assert_eq!(out_template_for_name(None), None, "بلا اسم = القالب الافتراضي");
        assert_eq!(out_template_for_name(Some("   ")), None, "اسم فارغ يُهمَل");
        assert_eq!(
            out_template_for_name(Some("Morvex | موركس")).as_deref(),
            Some("Morvex _ موركس.%(ext)s")
        );
        assert_eq!(
            out_template_for_name(Some("  01: مقدمة  ")).as_deref(),
            Some("01_ مقدمة.%(ext)s"),
            "محظورات ويندوز ممحوتة والحواف مقصوصة"
        );
    }

    #[test]
    fn final_path_line_is_parsed_and_destination_beats_nothing() {
        // المنقولات اختباراتها في core::lines — هنا إعادة التصدير فقط
        assert_eq!(parse_final_path("FINAL::C:/D/v.mp4").as_deref(), Some("C:/D/v.mp4"));
    }

    #[test]
    fn section_range_validates_and_formats_like_old_app() {
        assert_eq!(fmt_timestamp(0.0), "00:00:00");
        assert_eq!(fmt_timestamp(3723.9), "01:02:03");
        assert_eq!(fmt_timestamp(-4.0), "00:00:00");
        assert!(Section::new(30.0, 10.0).is_none(), "النطاق المعكوس مرفوض");
        assert!(Section::new(10.0, 10.0).is_none(), "بداية = نهاية بلا قصّ");
        let s = Section::new(65.0, 125.0).unwrap();
        assert_eq!(s.arg(), "*00:01:05-00:02:05");
    }

    #[test]
    fn section_args_follow_old_recipe_and_stay_before_url() {
        let mut raw = spec(false);
        raw.section = Section::new(10.0, 30.0);
        let args = build_args(&raw);
        let joined = args.join(" ");
        assert!(joined.contains("--download-sections *00:00:10-00:00:30"));
        // عميل القصّ: tv_embedded ينجح مع ffmpeg — وandroid_vr يُرفض بـ403 (قياس 2026-10-30)
        assert!(joined.contains("--extractor-args youtube:player_client=tv_embedded"));
        assert!(
            !joined.contains("player_client=android_vr"),
            "‏android_vr ممنوع: ffmpeg يُرفض بـ403"
        );
        assert!(joined.contains("--fragment-retries infinite"));
        assert!(joined.contains("--concurrent-fragments 1"));
        // mp4 إلزامية: webm بعد القطع احتفظ بتوقيتات المصدر (25ث لقطع 15ث — قياس)
        assert!(
            joined.contains("--merge-output-format mp4"),
            "القصّ في webm يخالف توقيتاته: mp4 إلزامية"
        );
        let sec_at = args.iter().position(|a| a == "--download-sections").unwrap();
        let sep = args.iter().position(|a| a == "--").unwrap();
        assert!(sec_at < sep, "أعلام القصّ قبل فاصل الرابط");
        let plain = build_args(&spec(true)).join(" ");
        assert!(!plain.contains("--download-sections"), "بلا قصّ = بلا أعلام القصّ");
        assert!(
            !plain.contains("--merge-output-format"),
            "التحميل الكامل يحفظ حاويته الأصلية"
        );
    }

    #[test]
    fn audio_only_section_cuts_precisely_without_video_container() {
        let mut audio = spec(true);
        audio.section = Section::new(5.0, 20.0);
        let joined = build_args(&audio).join(" ");
        assert!(joined.contains("--download-sections *00:00:05-00:00:20"));
        assert!(
            !joined.contains("--merge-output-format"),
            "صوت فقط: حاوية mp4 للفيديو لا تُفرض على الصوت"
        );
        // بلا هذا العلم خرج قطع ‎5→20‎ بطول ‎20.0‎ث (قياس) بدل ‎15.0‎ث
        assert!(
            joined.contains("--force-keyframes-at-cuts"),
            "قطع الصوت يحتاج إعادة ضبط الإطارات المفتاحية"
        );
        // ولا يُطبَّق على الفيديو: إعادة ترميز بطيئة بلا داعٍ (mp4 يحلّها)
        let mut video = spec(false);
        video.section = Section::new(5.0, 20.0);
        assert!(!build_args(&video).join(" ").contains("--force-keyframes-at-cuts"));
    }

    #[test]
    fn args_guard_url_and_shape() {
        let args = build_args(&spec(false));
        assert!(args.contains(&"--newline".to_string()));
        assert!(args.contains(&"-P".to_string()));
        let sep = args.iter().position(|a| a == "--").expect("url separator");
        assert_eq!(args[sep + 1], "https://youtu.be/x", "url after -- only");
        assert_eq!(args[sep + 1..].len(), 1, "nothing after url");
        assert!(!args.contains(&"--extract-audio".to_string()));
    }

    #[test]
    fn audio_args_request_mp3_only_with_ffmpeg() {
        let args = build_args(&spec(true));
        let joined = args.join(" ");
        assert!(joined.contains("--extract-audio"));
        assert!(joined.contains("--audio-format mp3"));

        let mut raw = spec(true);
        raw.ffmpeg_available = false;
        let joined_raw = build_args(&raw).join(" ");
        assert!(
            !joined_raw.contains("--extract-audio"),
            "بلا ffmpeg: أفضل صوت خام بلا تحويل"
        );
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

        let p4 = parse_progress_line("[download]  12.5% of 10.00MiB at Unknown speed ETA Unknown")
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
    fn parallel_fragments_whole_but_single_while_cutting() {
        let whole = build_args(&spec(false)).join(" ");
        assert!(
            whole.contains("--concurrent-fragments 5"),
            "تحميل كامل متعدد التقطيعات (بديل IDM)"
        );
        assert!(!whole.contains("--download-sections"));
        let mut cut = spec(false);
        cut.section = Section::new(1.0, 9.0);
        let cut_j = build_args(&cut).join(" ");
        assert!(cut_j.contains("--concurrent-fragments 1"), "القصّ = تتابع واحد");
    }

    #[test]
    fn parses_destination_line() {
        assert_eq!(
            parse_destination("[download] Destination: C:/d/file [x].mp4"),
            Some("C:/d/file [x].mp4".to_string())
        );
        assert_eq!(parse_destination("[download]  10.0% of 1MiB"), None);
    }

    #[test]
    fn subs_flags_only_when_chosen_and_reject_injection() {
        // بلا اختيار = بلا أعلام ترجمة إطلاقاً
        assert!(!build_args(&spec(false)).join(" ").contains("--write-subs"));
        let mut ok = spec(false);
        ok.subs = Some("en,ar".into());
        let j = build_args(&ok).join(" ");
        assert!(j.contains("--write-subs --sub-langs en,ar"), "{j}");
        // حقن أعلام عبر مسافة/تحكّم يُرفض (لغة نقيّة فقط)
        let mut bad = spec(false);
        bad.subs = Some("en --exec calc".into());
        assert!(!build_args(&bad).join(" ").contains("--write-subs"));
        let mut ctrl = spec(false);
        ctrl.subs = Some("en\n--output".into());
        assert!(!build_args(&ctrl).join(" ").contains("--write-subs"));
    }

    #[test]
    fn state_starts_idle() {
        // لا جولة في اختبارات الوحدة — الحالة تبقى خاملة
        assert!(!is_running());
        assert!(!cancel(), "cancel with nothing running is false");
        assert!(!cancel_job(7), "cancel unknown key is false");
    }
