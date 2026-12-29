//! اختبارات وحدة الطابور (منفصلة كي لا يتخطى queue.rs حدّ الأسطر).
    use super::*;

    fn q() -> Queue {
        Queue::new()
    }

    #[test]
    fn add_rejects_empty_url() {
        assert_eq!(q().add("   ", "bv", false, None, 0), Err(AddError::Empty));
    }

    #[test]
    fn add_rejects_duplicate_active_variant() {
        let mut q = q();
        q.add("https://youtu.be/x?si=1", "bv", false, None, 0).unwrap();
        let err = q.add("https://Youtu.be/x?utm_source=y", "ba", true, None, 1);
        assert_eq!(err, Err(AddError::Duplicate));
    }

    #[test]
    fn active_count_for_ignores_finished_jobs() {
        let mut q = q();
        assert_eq!(q.active_count_for("https://youtu.be/x"), 0);
        let id = q.add_sectioned("https://youtu.be/x", "bv", false, None, None, None, None, None, Some((1.0, 2.0)), 0).unwrap();
        assert_eq!(q.active_count_for("https://Youtu.be/x?si=9"), 1, "روابط مكافئة");
        q.set_done(id, None);
        assert_eq!(q.active_count_for("https://youtu.be/x"), 0, "المكتملة لا تُحسب");
    }

    #[test]
    fn add_allows_two_clips_of_the_same_video() {
        let mut q = q();
        let a = q.add_sectioned("https://youtu.be/x", "bv", false, None, None, None, None, None, Some((5.0, 15.0)), 0);
        assert!(a.is_ok(), "القصّة الأولى");
        let b = q.add_sectioned("https://youtu.be/x", "bv", false, None, None, None, None, None, Some((30.0, 40.0)), 1);
        assert!(b.is_ok(), "قصّة ثانية من الفيديو نفسه مسموحة");
        let dup = q.add_sectioned("https://youtu.be/x", "bv", false, None, None, None, None, None, Some((5.0, 15.0)), 2);
        assert_eq!(dup, Err(AddError::Duplicate), "نفس القصّة مكرّرة");
    }

    #[test]
    fn add_allows_same_url_after_finished() {
        let mut q = q();
        let id = q.add("https://youtu.be/x", "bv", false, None, 0).unwrap();
        q.set_done(id, None);
        assert!(q.add("https://youtu.be/x", "bv", false, None, 1).is_ok());
    }

    #[test]
    fn add_sectioned_carries_range_and_default_has_none() {
        let mut q = q();
        let id = q
            .add_sectioned("https://e.com/cut", "bv", false, None, None, None, None, None, Some((12.5, 40.0)), 0)
            .unwrap();
        assert_eq!(q.get(id).unwrap().section, Some((12.5, 40.0)));
        let id2 = q.add("https://e.com/full", "bv", false, None, 1).unwrap();
        assert_eq!(q.get(id2).unwrap().section, None, "الافتراضي بلا قصّ");
    }

    #[test]
    fn startable_respects_max_concurrent_in_order() {
        let mut q = q();
        let ids: Vec<u64> = (0..5)
            .map(|i| q.add(&format!("https://e.com/{i}"), "bv", false, None, i).unwrap())
            .collect();
        let first = q.startable(MAX_CONCURRENT);
        assert_eq!(first, ids[..MAX_CONCURRENT]);
        for id in &first {
            assert!(q.set_running(*id));
        }
        assert!(q.startable(MAX_CONCURRENT).is_empty(), "السقف ممتلئ");
        // إتمام واحدة يفتح مقعداً للوظيفة التالية في الترتيب
        q.set_done(first[0], None);
        assert_eq!(q.startable(MAX_CONCURRENT), vec![ids[MAX_CONCURRENT]]);
    }

    #[test]
    fn pause_running_requests_kill_queued_does_not() {
        let mut q = q();
        let id = q.add("https://e.com/a", "bv", false, None, 0).unwrap();
        assert_eq!(q.pause(id), Some(StopAction::None));
        assert_eq!(q.get(id).unwrap().state, JobState::Paused);
        q.set_running(id);
        assert_eq!(q.pause(id), Some(StopAction::Kill));
        assert_eq!(q.get(id).unwrap().state, JobState::Paused);
    }

    #[test]
    fn resume_moves_paused_back_to_queue() {
        let mut q = q();
        let id = q.add("https://e.com/a", "bv", false, None, 0).unwrap();
        q.pause(id);
        assert!(q.resume(id));
        assert_eq!(q.get(id).unwrap().state, JobState::Queued);
        assert!(!q.resume(id), "المنتظرة لا تُستأنف");
    }

    #[test]
    fn cancel_kills_only_running_and_ignores_terminal() {
        let mut q = q();
        let id = q.add("https://e.com/a", "bv", false, None, 0).unwrap();
        assert_eq!(q.cancel(id), Some(StopAction::None));
        assert_eq!(q.get(id).unwrap().state, JobState::Canceled);
        assert_eq!(q.cancel(id), None, "النهائية تُرفض");
        let id2 = q.add("https://e.com/b", "bv", false, None, 1).unwrap();
        q.set_running(id2);
        assert_eq!(q.cancel(id2), Some(StopAction::Kill));
    }

    #[test]
    fn compress_state_tracks_after_done_and_clamps() {
        let mut q = q();
        let id = q.add("https://e.com/a", "bv", false, None, 0).unwrap();
        q.set_running(id);
        q.set_done(id, Some("/f.mp4".into()));
        assert!(q.set_compress(id, 140.0, "running", None), "الضغط يبدأ بعد الاكتمال");
        assert_eq!(q.get(id).unwrap().compress_percent, 100.0, "النسبة تُقصّ");
        assert!(q.set_compress(id, 100.0, "done", Some(900)));
        assert_eq!(q.get(id).unwrap().compress_saved, Some(900));
    }

    #[test]
    fn compress_ready_input_only_after_done_and_once() {
        let mut q = q();
        let id = q.add("https://e.com/a", "bv", false, None, 0).unwrap();
        assert_eq!(q.compress_ready_input(id), None, "تنزيل جارٍ: لا ضغط الآن");
        q.set_running(id);
        assert_eq!(q.compress_ready_input(id), None, "بلا ملف بعد");
        q.set_done(id, Some("/f.mp4".into()));
        assert_eq!(
            q.compress_ready_input(id).as_deref(),
            Some("/f.mp4"),
            "منجزة بملف ⇒ الضغط يبدأ من زر x264"
        );
        q.set_compress(id, 10.0, "running", None);
        assert_eq!(q.compress_ready_input(id), None, "ضغط جارٍ: لا تكرار");
        q.set_compress(id, 100.0, "done", Some(5));
        assert_eq!(q.compress_ready_input(id), None, "ضُغط سابقاً: لا إعادة");
    }

    #[test]
    fn progress_ignored_unless_running_and_done_is_final() {
        let mut q = q();
        let id = q.add("https://e.com/a", "bv", false, None, 0).unwrap();
        assert!(!q.set_progress(id, 50.0, None, None), "المنتظرة لا تتقدّم");
        q.set_running(id);
        assert!(q.set_progress(id, 42.0, Some("3MiB/s".into()), Some("7".into())));
        q.set_done(id, Some("/f.mp4".into()));
        assert!(!q.set_progress(id, 10.0, None, None), "المنتهية نهائية");
        assert!(q.set_failed(id, "x".into()).is_none(), "المنتهية لا تفشل بعد");
    }

    #[test]
    fn remove_and_clear_finished_touch_terminal_only() {
        let mut q = q();
        let a = q.add("https://e.com/a", "bv", false, None, 0).unwrap();
        let b = q.add("https://e.com/b", "bv", false, None, 1).unwrap();
        let c = q.add("https://e.com/c", "bv", false, None, 2).unwrap();
        q.set_running(a);
        q.set_done(a, None);
        q.cancel(c);
        assert!(!q.remove(b), "المنتظرة تُرفض");
        assert!(q.remove(a));
        assert_eq!(q.clear_finished(), 1, "الملغاة وحدها");
        assert_eq!(q.list().len(), 1);
        assert_eq!(q.list()[0].id, b);
    }

    #[test]
    fn clear_finished_returns_paths_of_completed_files_only() {
        let mut q = q();
        let done = q.add("https://e.com/a", "bv", false, None, 0).unwrap();
        let live = q.add("https://e.com/b", "bv", false, None, 1).unwrap();
        let failed = q.add("https://e.com/c", "bv", false, None, 2).unwrap();
        q.set_done(done, Some("C:/dl/a.mp4".into()));
        q.set_failed(failed, "boom".into());
        let (dead, files) = q.clear_finished_with_files();
        assert_eq!(dead.len(), 2, "المكتملة والفاشلة");
        assert_eq!(files, vec!["C:/dl/a.mp4".to_string()], "ملف الناجحة وحده");
        assert_eq!(q.list().len(), 1, "النشطة تبقى");
        assert_eq!(q.list()[0].id, live);
    }

    #[test]
    fn requeue_retries_a_running_job_up_to_the_limit() {
        let mut q = q();
        let id = q.add("https://e.com/a", "bv", false, None, 0).unwrap();
        assert!(q.requeue(id).is_none(), "المنتظرة لا تُعاد قبل فشل");
        assert!(q.set_running(id));
        q.set_progress(id, 40.0, Some("1 MB/s".into()), Some("00:05".into()));
        assert_eq!(q.requeue(id), Some(1));
        let j = q.get(id).unwrap();
        assert_eq!(j.state, JobState::Queued, "تعود منتظرة");
        assert_eq!(j.stage.as_deref(), Some("retry"));
        assert_eq!(j.percent, 0.0, "التقدّم يُصفَّر");
        assert!(j.speed.is_none() && j.eta.is_none() && j.message.is_none());
        assert!(q.set_running(id));
        assert_eq!(q.requeue(id), Some(2));
        assert!(q.set_running(id));
        assert!(q.requeue(id).is_none(), "بلوغ السقف");
        assert_eq!(q.get(id).unwrap().retries, RETRY_LIMIT);
    }

    #[test]
    fn requeue_rejects_paused_and_terminal_jobs() {
        let mut q = q();
        let id = q.add("https://e.com/b", "bv", false, None, 0).unwrap();
        assert!(q.set_running(id));
        q.pause(id);
        assert!(q.requeue(id).is_none(), "الإيقاف ليس فشلاً");
        let other = q.add("https://e.com/c", "bv", false, None, 1).unwrap();
        q.cancel(other);
        assert!(q.requeue(other).is_none(), "الملغاة لا تُعاد");
    }

    #[test]
    fn transient_errors_are_retried_permanent_ones_are_not() {
        for t in [
            "ERROR: unable to download video data: HTTP Error 403: Forbidden",
            "ERROR: [download] Got error: HTTPSConnection(host='rr5---sn-x.googlevideo.com', port=443): Failed to resolve 'rr5---sn-x.googlevideo.com'",
            "ERROR: HTTP Error 503: Service Unavailable",
            "ERROR: Read timed out",
        ] {
            assert!(is_transient_error(t), "عابر: {t}");
        }
        for p in [
            "ERROR: [youtube] IykaE41av1Q: Video unavailable",
            "ERROR: Requested format is not available",
            "ERROR: Private video. Sign in if you've been granted access",
        ] {
            assert!(!is_transient_error(p), "دائم: {p}");
        }
    }
