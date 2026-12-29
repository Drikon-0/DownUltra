//! DownUltra — خطة ترميز x264: الجودة والمحرّك (CPU/GPU) — نقي بلا عمليات.
//! فُصل عن `compress.rs` بحدود الأسطر (PLAN §9 — نقل بلا تغيير سلوك).
//! ⚠️ نقي بالكامل: لا يشغّل ffmpeg ولا يمسّ ملفات؛ الاستخدام في `compress`.

/// جودة الضغط (طلب المالك 2026-11-06: الجودة أولاً، وقابلة للضبط من الإعدادات).
/// كل درجة تحدّد CRF وpreset معاً — لا يختار المستخدم أرقاماً خامّة.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Quality {
    /// أقصى جودة: CRF 20 · slow
    Max,
    /// جودة عالية (الافتراضي): CRF 22 · medium
    High,
    /// حجم أصغر: CRF 24 · fast
    Balanced,
}

impl Quality {
    pub fn from_key(key: &str) -> Self {
        match key.trim().to_ascii_lowercase().as_str() {
            "max" => Self::Max,
            "balanced" | "small" => Self::Balanced,
            _ => Self::High,
        }
    }

    pub fn key(self) -> &'static str {
        match self {
            Self::Max => "max",
            Self::High => "high",
            Self::Balanced => "balanced",
        }
    }

    /// CRF (أقل = جودة أعلى وحجم أكبر).
    pub fn crf(self) -> u8 {
        match self {
            Self::Max => 20,
            Self::High => 22,
            Self::Balanced => 24,
        }
    }

    /// preset في libx264 (المعالج).
    pub fn x264_preset(self) -> &'static str {
        match self {
            Self::Max => "slow",
            Self::High => "medium",
            Self::Balanced => "fast",
        }
    }
}

/// محرّك الترميز: المعالج أو كرت الرسوميات (طلب المالك 2026-11-06).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Engine {
    Cpu,
    Gpu,
}

impl Engine {
    pub fn from_key(key: &str) -> Self {
        if key.trim().eq_ignore_ascii_case("gpu") {
            Self::Gpu
        } else {
            Self::Cpu
        }
    }

    pub fn key(self) -> &'static str {
        match self {
            Self::Cpu => "cpu",
            Self::Gpu => "gpu",
        }
    }
}

/// مُرمِّز العتاد المتاح في نسخة ffmpeg (يُكتشف من `-encoders`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GpuKind {
    Nvenc,
    Qsv,
    Amf,
}

impl GpuKind {
    pub fn encoder(self) -> &'static str {
        match self {
            Self::Nvenc => "h264_nvenc",
            Self::Qsv => "h264_qsv",
            Self::Amf => "h264_amf",
        }
    }

    /// أول مُرمِّز عتادي مذكور في قائمة `ffmpeg -encoders`.
    pub fn detect(listing: &str) -> Option<Self> {
        [Self::Nvenc, Self::Qsv, Self::Amf]
            .into_iter()
            .find(|k| listing.contains(k.encoder()))
    }
}

/// خطة ترميز واحدة: محرّك (مع نوع العتاد إن وُجد) + جودة.
#[derive(Debug, Clone, Copy)]
pub struct Plan {
    pub engine: Engine,
    /// نوع العتاد المكتشف — `None` مع `Gpu` يعني السقوط إلى المعالج.
    pub gpu: Option<GpuKind>,
    pub quality: Quality,
}

impl Plan {
    pub fn new(engine: Engine, gpu: Option<GpuKind>, quality: Quality) -> Self {
        Self { engine, gpu, quality }
    }

    /// خطة آمنة: طلب GPU بلا كشف ⇒ يعمل بالمعالج بدل أن يفشل الترميز.
    pub fn resolved(engine: Engine, gpu: Option<GpuKind>, quality: Quality) -> Self {
        let engine = if engine == Engine::Gpu && gpu.is_none() {
            Engine::Cpu
        } else {
            engine
        };
        Self { engine, gpu, quality }
    }

    /// وسائط الفيديو وحدها (يُعاد استخدامها في الاختبار والترميز الحقيقي).
    pub fn video_args(&self) -> Vec<String> {
        let crf = self.quality.crf().to_string();
        let s = |v: &str| v.to_string();
        match (self.engine, self.gpu) {
            (Engine::Gpu, Some(GpuKind::Nvenc)) => vec![
                s("-c:v"),
                s("h264_nvenc"),
                s("-preset"),
                s("p6"),
                s("-rc"),
                s("vbr"),
                s("-cq"),
                crf,
                s("-b:v"),
                s("0"),
                s("-pix_fmt"),
                s("yuv420p"),
            ],
            (Engine::Gpu, Some(GpuKind::Qsv)) => vec![
                s("-c:v"),
                s("h264_qsv"),
                s("-global_quality"),
                crf,
                s("-pix_fmt"),
                s("nv12"),
            ],
            (Engine::Gpu, Some(GpuKind::Amf)) => vec![
                s("-c:v"),
                s("h264_amf"),
                s("-rc"),
                s("cqp"),
                s("-qp_i"),
                crf.clone(),
                s("-qp_p"),
                crf,
                s("-pix_fmt"),
                s("yuv420p"),
            ],
            // المعالج (أو GPU غير متاح): x264 هو مرجع الجودة
            _ => vec![
                s("-c:v"),
                s("libx264"),
                s("-preset"),
                s(self.quality.x264_preset()),
                s("-crf"),
                crf,
                s("-pix_fmt"),
                s("yuv420p"),
            ],
        }
    }
}
