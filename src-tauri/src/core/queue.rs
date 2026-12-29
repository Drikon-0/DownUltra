//! طابور التحميل (المرحلة 4): نموذج الوظائف، كشف التكرار، وقرارات الجدولة.
//! ⚠️ نقي من tauri — تشغيل العمليات الفعلي فوق core::download في طبقة الأوامر.

use serde::Serialize;
use std::collections::HashMap;

/// سقف افتراضي تاريخي للجدولة (الخطة: 5-10؛ نبدأ بـ 4 كبرنامج IDM) —
/// السقف الفعلي يأتي من الإعدادات `max_active` عبر طبقة الأوامر.
pub const MAX_CONCURRENT: usize = 4;

/// عدد المحاولات الإضافية للفشل **العابر** (403 متقطّع من googlevideo، انقطاع
/// شبكة، DNS…): yt-dlp ينجح في المحاولة التالية بلا أي تغيير (شكوى المالك
/// 2026-11-10 على رابط Shorts فشل بـ403 ثم بـDNS فبقي فاشلاً).
pub const RETRY_LIMIT: u32 = 2;

/// هل الخطأ عابر (يستحق إعادة المحاولة) أم دائم (رابط خاص/محذوف/بلا صيغة)؟
/// قائمة رموز مبنية على أخطاء yt-dlp الحقيقية — لا تُعيد المحاولة على الدائم.
pub fn is_transient_error(message: &str) -> bool {
    let m = message.to_ascii_lowercase();
    const MARKERS: [&str; 14] = [
        "403",
        "forbidden",
        "429",
        "502",
        "503",
        "unable to download video data",
        "failed to resolve",
        "getaddrinfo",
        "name resolution",
        "timed out",
        "timeout",
        "connection reset",
        "connection aborted",
        "remote end closed",
    ];
    MARKERS.iter().any(|k| m.contains(k))
}

/// حالة الوظيفة في الطابور.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum JobState {
    Queued,
    Running,
    Paused,
    Done,
    Failed,
    Canceled,
}

impl JobState {
    /// حالة نهائية — لا تدخل في حساب التزامن ولا تُلغى مجدداً.
    pub fn is_terminal(self) -> bool {
        matches!(self, JobState::Done | JobState::Failed | JobState::Canceled)
    }

    /// نشطة: تنتظر أو تعمل أو متوقفة — تمنع تكرار الرابط.
    pub fn is_active(self) -> bool {
        !self.is_terminal()
    }
}

/// وظيفة تحميل واحدة في الطابور.
#[derive(Debug, Clone, Serialize)]
pub struct Job {
    pub id: u64,
    pub url: String,
    /// اختيار yt-dlp من `core::analyze::Choice.selector`.
    pub selector: String,
    pub audio_only: bool,
    /// مقطع قصّ (بداية، نهاية) بالثواني — None = الفيديو كاملاً.
    pub section: Option<(f64, f64)>,
    pub title: Option<String>,
    /// اسم الملف الذي كتبه المستخدم في حقل المسار قبل التحميل (None = قالب العنوان).
    pub name: Option<String>,
    /// رقم الجزء حين تُقطَّع عدّة أجزاء من الفيديو نفسه (1-based، None = جزء واحد).
    pub part: Option<u32>,
    /// مصغّر الفيديو من الميتاداتا (data-URL) — يُعرض في السجل بلا استخراج.
    pub thumb: Option<String>,
    /// لغة ترجمة تُطلب مع التحميل (None = بلا ترجمة — اختيار المستخدم لاحقاً).
    pub subs: Option<String>,
    pub state: JobState,
    pub percent: f64,
    /// المرحلة الوصفية للوظيفة (resolve · download · process) — تُبثّ مع التقدّم.
    pub stage: Option<String>,
    /// حجم الملف النهائي بالبايت عند الاكتمال — تفاصيل حوار الاكتمال (نمط IDM).
    pub size: Option<u64>,
    pub speed: Option<String>,
    pub eta: Option<String>,
    pub message: Option<String>,
    pub path: Option<String>,
    /// زمن الإضافة (ثواني unix) — يُمرَّر من الطبقة المُستدعي لقابلية الاختبار.
    pub added_at: u64,
    /// ضغط x264 بعد التحميل: النسبة ‎0..100‎ (شريط أصفر تحت شريط التحميل).
    pub compress_percent: f64,
    /// حالة الضغط: None (لا ضغط) · running · done · failed · skipped.
    pub compress_state: Option<String>,
    /// البايتات الموفّرة بعد الضغط (None قبل الانتهاء).
    pub compress_saved: Option<u64>,
    /// هل يضغط x264 بعد التحميل؟ تُهيَّأ من الإعدادات وقت الإضافة،
    /// ويستطيع المستخدم تغييرها من نافذة التحميل قبل بدء الضغط.
    pub compress_wanted: bool,
    /// محرّك الترميز المختار لهذه المهمة: "cpu" · "gpu" · "auto" (None = الإعدادات).
    pub compress_engine: Option<String>,
    /// عدد المحاولات التلقائية التي أُعيدت بعد فشل عابر (0 = لم تُعد بعد).
    #[serde(default)]
    pub retries: u32,
}

/// حذف ملفات وظائف مكتملة من القرص — يُرجع عدد ما حُذف فعلاً. الملف قد يكون
/// مفقوداً أو مقفلاً فلا يُفشل ذلك المسح (طلب المالك 2026-11-11).
pub fn delete_files(paths: &[String]) -> usize {
    paths
        .iter()
        .filter(|p| std::path::Path::new(p).is_file() && std::fs::remove_file(p).is_ok())
        .count()
}

/// سبب رفض الإضافة إلى الطابور.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AddError {
    /// رابط فارغ.
    Empty,
    /// نفس الرابط موجود أصلاً كوظيفة نشطة (كشف تكرار بعد التطبيع).
    Duplicate,
}

/// إجراء تحتاجه طبقة الأوامر لتنفيذ طلب الإيقاف.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StopAction {
    /// لا شيء يُقتل (كانت في الانتظار/موقوفة/منتهية).
    None,
    /// الوظيفة تعمل: اقتل عملية yt-dlp الجارية.
    Kill,
}

/// الطابور كاملاً: ترتيب الإضافة + حالة كل وظيفة.
#[derive(Debug, Default)]
pub struct Queue {
    next_id: u64,
    /// ترتيب الإدراج (يحدد ترتيب البدء).
    order: Vec<u64>,
    jobs: HashMap<u64, Job>,
}

/// رابط التطبيع انتقل إلى `core::urls` (ملف مستقل تحت حدّ الأسطر).
/// يُعاد تصديره هنا كي لا تتغيّر مواضع الاستدعاء ولا الاختبارات.
pub use crate::core::urls::normalize_url;

impl Queue {
    pub fn new() -> Self {
        Self::default()
    }

    /// إضافة وظيفة بلا قصّ (يرفض الرابط الفارغ والمكرّر بين النشطات).
    #[cfg(test)]
    pub fn add(
        &mut self,
        url: &str,
        selector: &str,
        audio_only: bool,
        title: Option<&str>,
        now: u64,
    ) -> Result<u64, AddError> {
        self.add_sectioned(url, selector, audio_only, title, None, None, None, None, None, now)
    }

    /// إضافة وظيفة مع مقطع قصّ اختياري + مصغّر للسجل + لغة ترجمة اختيارية.
    pub fn add_sectioned(
        &mut self,
        url: &str,
        selector: &str,
        audio_only: bool,
        title: Option<&str>,
        name: Option<&str>,
        part: Option<u32>,
        thumb: Option<&str>,
        subs: Option<&str>,
        section: Option<(f64, f64)>,
        now: u64,
    ) -> Result<u64, AddError> {
        if url.trim().is_empty() {
            return Err(AddError::Empty);
        }
        let norm = normalize_url(url);
        for id in &self.order {
            if let Some(j) = self.jobs.get(id) {
                // التكرار = نفس الرابط **ونفس القصّة**: قصاصر متعددة من فيديو
                // واحد تُقبل (طلب المالك 2026-11-04).
                if j.state.is_active() && normalize_url(&j.url) == norm && j.section == section {
                    return Err(AddError::Duplicate);
                }
            }
        }
        self.next_id += 1;
        let id = self.next_id;
        self.order.push(id);
        self.jobs.insert(
            id,
            Job {
                id,
                url: url.trim().to_string(),
                selector: selector.to_string(),
                audio_only,
                section,
                title: title.map(str::to_string),
                name: name.map(str::to_string),
                part,
                thumb: thumb.map(str::to_string),
                subs: subs.map(str::to_string),
                state: JobState::Queued,
                percent: 0.0,
                stage: None,
                speed: None,
                eta: None,
                message: None,
                path: None,
                size: None,
                added_at: now,
                compress_percent: 0.0,
                compress_wanted: false,
                compress_engine: None,
                compress_state: None,
                compress_saved: None,
                retries: 0,
            },
        );
        Ok(id)
    }

    /// كل الوظائف بترتيب الإضافة.
    pub fn list(&self) -> Vec<Job> {
        self.order
            .iter()
            .filter_map(|id| self.jobs.get(id))
            .cloned()
            .collect()
    }

    pub fn get(&self, id: u64) -> Option<&Job> {
        self.jobs.get(&id)
    }

    /// عدد الوظائف **النشطة** لنفس الرابط — يُرقّم أجزاء القصّ حين لا يصل
    /// الرقم من الواجهة، فلا يكتب جزء فوق جزء (طلب المالك 2026-11-04).
    pub fn active_count_for(&self, url: &str) -> usize {
        let norm = normalize_url(url);
        self.order
            .iter()
            .filter_map(|id| self.jobs.get(id))
            .filter(|j| j.state.is_active() && normalize_url(&j.url) == norm)
            .count()
    }

    /// عدد العمليات الجارية الآن.
    pub fn running_count(&self) -> usize {
        self.jobs.values().filter(|j| j.state == JobState::Running).count()
    }

    /// الوظائف الجاهزة للبدء الآن: منتظرة بترتيب الإضافة دون تجاوز السقف.
    pub fn startable(&self, max: usize) -> Vec<u64> {
        let mut running = self.running_count();
        let mut out = Vec::new();
        for id in &self.order {
            if running >= max {
                break;
            }
            if let Some(j) = self.jobs.get(id) {
                if j.state == JobState::Queued {
                    out.push(*id);
                    running += 1;
                }
            }
        }
        out
    }

    /// تعليم وظيفة كجارية (من منتظر أو موقوف فقط).
    pub fn set_running(&mut self, id: u64) -> bool {
        match self.jobs.get_mut(&id) {
            Some(j) if j.state == JobState::Queued || j.state == JobState::Paused => {
                j.state = JobState::Running;
                j.percent = 0.0;
                j.stage = None;
                true
            }
            _ => false,
        }
    }

    /// تحديث التقدّم (يُقبل من وظيفة جارية فقط — يتجاهل أحداث المتأخرة).
    pub fn set_progress(&mut self, id: u64, percent: f64, speed: Option<String>, eta: Option<String>) -> bool {
        match self.jobs.get_mut(&id) {
            Some(j) if j.state == JobState::Running => {
                j.percent = percent;
                j.speed = speed;
                j.eta = eta;
                true
            }
            _ => false,
        }
    }

    /// تحديث المرحلة الوصفية (يُقبل من وظيفة جارية فقط) — تُبثّ حتى بلا نسبة
    /// جديدة؛ القصّ لا يطبع نسبة أصلاً حتى اكتماله.
    pub fn set_stage(&mut self, id: u64, stage: Option<String>) -> bool {
        match self.jobs.get_mut(&id) {
            Some(j) if j.state == JobState::Running => {
                j.stage = stage;
                true
            }
            _ => false,
        }
    }

    /// محرّك الضغط لهذه المهمة (None = اتّباع الإعدادات).
    pub fn compress_engine(&self, id: u64) -> Option<String> {
        self.jobs.get(&id).and_then(|j| j.compress_engine.clone())
    }

    /// إعادة الوظيفة إلى «منتظرة» لمحاولة تلقائية جديدة — يُرجع رقم المحاولة
    /// (1 = أول إعادة) أو None عند بلوغ السقف أو حين لا تكون الوظيفة جارية.
    pub fn requeue(&mut self, id: u64) -> Option<u32> {
        let j = self.jobs.get_mut(&id)?;
        if j.state != JobState::Running || j.retries >= RETRY_LIMIT {
            return None;
        }
        j.retries += 1;
        j.state = JobState::Queued;
        j.percent = 0.0;
        j.stage = Some("retry".into());
        j.speed = None;
        j.eta = None;
        j.message = None;
        j.size = None;
        Some(j.retries)
    }

    /// تثبيت محرّك الضغط لمهمة (يُرفض بعد بدء الضغط كي لا يتغيّر وسط العمل).
    pub fn set_compress_engine(&mut self, id: u64, engine: String) -> bool {
        match self.jobs.get_mut(&id) {
            Some(j) if j.compress_state.as_deref() != Some("running") => {
                j.compress_engine = Some(engine);
                true
            }
            _ => false,
        }
    }

    /// ملف جاهز للضغط **الآن** (تفعيل x264 بعد اكتمال التحميل):
    /// يُعاد المسار فقط إذا كانت المهمة منجزة، ولها ملف، ولم يُضغط بعد.
    /// ‏`None` في غير ذلك (تنزيل جارٍ، ضغط جارٍ، أو ضغط سابق).
    pub fn compress_ready_input(&self, id: u64) -> Option<String> {
        let job = self.jobs.get(&id)?;
        if job.state != JobState::Done {
            return None;
        }
        if matches!(job.compress_state.as_deref(), Some("running") | Some("done")) {
            return None;
        }
        job.path.clone()
    }

    /// رغبة الضغط لهذه المهمة (من نافذة التحميل) — تُرفض بعد بدء الضغط
    /// كي لا يُلغى وسط الكتابة على الملف.
    pub fn set_compress_wanted(&mut self, id: u64, wanted: bool) -> bool {
        match self.jobs.get_mut(&id) {
            Some(j) if j.compress_state.as_deref() != Some("running") => {
                j.compress_wanted = wanted;
                true
            }
            _ => false,
        }
    }

    /// مسار الملف الجديد بعد إعادة التسمية (+ حجمه المحدَّث).
    pub fn set_path(&mut self, id: u64, path: String, size: Option<u64>) -> bool {
        match self.jobs.get_mut(&id) {
            Some(j) => {
                j.path = Some(path);
                j.size = size;
                true
            }
            _ => false,
        }
    }

    /// إنهاء ناجح — يُرجع الوظيفة لتسجيلها في السجل (يتجاهل الحالة النهائية).
    pub fn set_done(&mut self, id: u64, path: Option<String>) -> Option<Job> {
        let j = self.jobs.get_mut(&id)?;
        if j.state.is_terminal() {
            return None;
        }
        j.state = JobState::Done;
        j.percent = 100.0;
        j.stage = None;
        j.path = path;
        j.speed = None;
        j.eta = None;
        Some(j.clone())
    }

    /// ضغط x264: تحديث النسبة/الحالة (يُقبل بعد اكتمال التحميل — مرحلة تالية له).
    pub fn set_compress(&mut self, id: u64, percent: f64, state: &str, saved: Option<u64>) -> bool {
        match self.jobs.get_mut(&id) {
            Some(j) => {
                j.compress_percent = percent.clamp(0.0, 100.0);
                j.compress_state = Some(state.to_string());
                if saved.is_some() {
                    j.compress_saved = saved;
                }
                true
            }
            None => false,
        }
    }

    /// تسجيل حجم الملف النهائي (يُستدعى بعد set_done — تفاصيل الواجهة).
    pub fn set_size(&mut self, id: u64, size: Option<u64>) {
        if let Some(j) = self.jobs.get_mut(&id) {
            j.size = size;
        }
    }

    /// إنهاء بفشل — يُرجع الوظيفة لتسجيلها في السجل.
    pub fn set_failed(&mut self, id: u64, message: String) -> Option<Job> {
        let j = self.jobs.get_mut(&id)?;
        if j.state.is_terminal() {
            return None;
        }
        j.state = JobState::Failed;
        j.message = Some(message);
        j.speed = None;
        j.eta = None;
        Some(j.clone())
    }

    /// إيقاف وظيفة: المنتظرة/الجارية تصبح موقوفة — تُقتل الجارية فقط.
    pub fn pause(&mut self, id: u64) -> Option<StopAction> {
        let j = self.jobs.get_mut(&id)?;
        match j.state {
            JobState::Queued | JobState::Paused => {
                j.state = JobState::Paused;
                Some(StopAction::None)
            }
            JobState::Running => {
                j.state = JobState::Paused;
                Some(StopAction::Kill)
            }
            _ => None,
        }
    }

    /// استئناف وظيفة موقوفة → منتظرة (yt-dlp يكمل من ملف .part تلقائياً).
    pub fn resume(&mut self, id: u64) -> bool {
        match self.jobs.get_mut(&id) {
            Some(j) if j.state == JobState::Paused => {
                j.state = JobState::Queued;
                true
            }
            _ => false,
        }
    }

    /// إلغاء وظيفة نشطة — تُقتل إن كانت جارية.
    pub fn cancel(&mut self, id: u64) -> Option<StopAction> {
        let j = self.jobs.get_mut(&id)?;
        if j.state.is_terminal() {
            return None;
        }
        let was_running = j.state == JobState::Running;
        j.state = JobState::Canceled;
        j.message = Some("canceled".to_string());
        j.speed = None;
        j.eta = None;
        Some(if was_running {
            StopAction::Kill
        } else {
            StopAction::None
        })
    }

    /// حذف وظيفة منتهية من الطابور (النشطة تُرفض).
    pub fn remove(&mut self, id: u64) -> bool {
        match self.jobs.get(&id) {
            Some(j) if j.state.is_terminal() => {
                self.jobs.remove(&id);
                self.order.retain(|x| *x != id);
                true
            }
            _ => false,
        }
    }

    /// حذف كل المنتهيات — يُرجع عددها.
    pub fn clear_finished(&mut self) -> usize {
        self.clear_finished_with_files().0.len()
    }

    /// حذف كل المنتهيات — يُرجع معرّفاتها (لإغلاق نوافذها) **ومسارات ملفاتها
    /// المكتملة** (لحذفها من القرص: المسح يحذف لا يخفي — طلب المالك 2026-11-11).
    pub fn clear_finished_with_files(&mut self) -> (Vec<u64>, Vec<String>) {
        let dead: Vec<u64> = self
            .jobs
            .iter()
            .filter(|(_, j)| j.state.is_terminal())
            .map(|(id, _)| *id)
            .collect();
        let files: Vec<String> = dead
            .iter()
            .filter_map(|id| self.jobs.get(id)?.path.clone())
            .collect();
        for id in &dead {
            self.jobs.remove(id);
        }
        self.order.retain(|id| !dead.contains(id));
        (dead, files)
    }
}

#[cfg(test)]
#[path = "queue_tests.rs"]
mod tests;
