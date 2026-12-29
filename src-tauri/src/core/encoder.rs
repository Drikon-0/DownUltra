//! من يرمّز الفيديو؟ العتاد أولاً ثم المعالج — طلب المالك 2026-11-11:
//! «اجعله قابلاً للعمل على الأجهزة القوية واستغلالها».
//! قياسات محلية (4K · 60 إطاراً · VMAF): hevc_nvenc cq30 = 4.33MB/95.6 مقابل
//! x264 crf22 = 6.02MB/96.0 ⇒ العتاد أصغر 28% وأسرع 2.6×. وx265 على i7-3770
//! (بلا AVX2) أسوأ وأبطأ من NVENC، لذلك العتاد يتقدّم في الترتيب التلقائي.
//! ⚠️ نقي من tauri ولا يشغّل أي عملية: السرد والتجربة في `core::caps`، والقياس
//! في `core::vmaf` و`core::target`.

use crate::core::encode::Quality;

/// عائلة الترميز (تختلف عن الحاوية: mp4/mkv حاويتان، H.264/HEVC ترميزان).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Codec {
    H264,
    Hevc,
    Av1,
}

impl Codec {
    /// `None` لأي قيمة غير معروفة (ومنها "auto") ⇒ يختار الجهاز.
    pub fn from_key(key: &str) -> Option<Self> {
        match key.trim().to_ascii_lowercase().as_str() {
            "h264" | "avc" => Some(Self::H264),
            "hevc" | "h265" | "h.265" => Some(Self::Hevc),
            "av1" => Some(Self::Av1),
            _ => None,
        }
    }

}

/// واجهة الترميز: عتاد NVIDIA/Intel/AMD أو معالج (x264/x265/SVT/AOM).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Api {
    Nvenc,
    Qsv,
    Amf,
    X264,
    X265,
    SvtAv1,
    Aom,
}

/// مُرمِّز واحد بعائلته وواجهته.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Encoder {
    pub codec: Codec,
    pub api: Api,
}

/// كل المُرمِّزات بالترتيب التفضيلي للوضع التلقائي: عتاد AV1 ثم HEVC ثم H.264،
/// وبعده برامج المعالج (x265 قبل x264 على الأجهزة القوية)، ثم AV1 البرمجي البطيء.
pub const ALL: [Encoder; 13] = [
    Encoder { codec: Codec::Av1, api: Api::Nvenc },
    Encoder { codec: Codec::Av1, api: Api::Qsv },
    Encoder { codec: Codec::Av1, api: Api::Amf },
    Encoder { codec: Codec::Hevc, api: Api::Nvenc },
    Encoder { codec: Codec::Hevc, api: Api::Qsv },
    Encoder { codec: Codec::Hevc, api: Api::Amf },
    Encoder { codec: Codec::H264, api: Api::Nvenc },
    Encoder { codec: Codec::H264, api: Api::Qsv },
    Encoder { codec: Codec::H264, api: Api::Amf },
    Encoder { codec: Codec::Hevc, api: Api::X265 },
    Encoder { codec: Codec::H264, api: Api::X264 },
    Encoder { codec: Codec::Av1, api: Api::SvtAv1 },
    Encoder { codec: Codec::Av1, api: Api::Aom },
];

impl Encoder {
    /// اسم المُرمِّز كما يسرده ffmpeg (`-encoders`).
    pub fn name(self) -> &'static str {
        match (self.api, self.codec) {
            (Api::Nvenc, Codec::H264) => "h264_nvenc",
            (Api::Nvenc, Codec::Hevc) => "hevc_nvenc",
            (Api::Nvenc, _) => "av1_nvenc",
            (Api::Qsv, Codec::H264) => "h264_qsv",
            (Api::Qsv, Codec::Hevc) => "hevc_qsv",
            (Api::Qsv, _) => "av1_qsv",
            (Api::Amf, Codec::H264) => "h264_amf",
            (Api::Amf, Codec::Hevc) => "hevc_amf",
            (Api::Amf, _) => "av1_amf",
            (Api::X264, _) => "libx264",
            (Api::X265, _) => "libx265",
            (Api::SvtAv1, _) => "libsvtav1",
            (Api::Aom, _) => "libaom-av1",
        }
    }

    /// رقم الجودة على مقياس هذا المُرمِّز (‎cq/crf/global_quality‎ — كلها «أقل = أفضل»).
    /// مرجعها قياسات VMAF أعلاه: hevc_nvenc cq30 ≈ x264 crf22 في الجودة المرئية.
    pub fn level(self, q: Quality, over: Option<u8>) -> u8 {
        if let Some(v) = over {
            return v;
        }
        let trio = match (self.api, self.codec) {
            (Api::Nvenc, Codec::H264) | (Api::Qsv, Codec::H264) => [21, 23, 26],
            (Api::Nvenc, Codec::Hevc) => [26, 28, 31],
            (Api::Qsv, Codec::Hevc) => [24, 27, 30],
            (Api::Nvenc, Codec::Av1) => [28, 31, 34],
            (Api::Qsv, Codec::Av1) => [26, 30, 34],
            (Api::Amf, Codec::H264) => [20, 22, 25],
            (Api::Amf, Codec::Hevc) => [22, 25, 28],
            (Api::Amf, Codec::Av1) => [24, 27, 30],
            // x264/x265: نفس مقياس CRF المعتاد في البرنامج
            (Api::X264, _) | (Api::X265, _) => [20, 22, 24],
            // AV1 البرمجي: مقاييس CRF أعلى
            (Api::SvtAv1, _) | (Api::Aom, _) => [30, 33, 36],
        };
        match q {
            Quality::Max => trio[0],
            Quality::High => trio[1],
            Quality::Balanced => trio[2],
        }
    }

    /// وسائط الفيديو لهذا المُرمِّز — مع إعدادات جودة تُعاد على كل العتاد.
    pub fn args(self, q: Quality, over: Option<u8>) -> Vec<String> {
        let n = self.level(q, over).to_string();
        let s = |v: &str| v.to_string();
        match self.api {
            Api::Nvenc => vec![
                s("-c:v"),
                s(self.name()),
                s("-preset"),
                s("p6"),
                s("-tune"),
                s("hq"),
                s("-rc"),
                s("vbr"),
                s("-cq"),
                n,
                s("-b:v"),
                s("0"),
                s("-spatial_aq"),
                s("1"),
                s("-temporal_aq"),
                s("1"),
                s("-pix_fmt"),
                s("yuv420p"),
            ],
            Api::Qsv => vec![
                s("-c:v"),
                s(self.name()),
                s("-preset"),
                s("medium"),
                s("-global_quality"),
                n,
                s("-pix_fmt"),
                s("nv12"),
            ],
            Api::Amf => vec![
                s("-c:v"),
                s(self.name()),
                s("-rc"),
                s("cqp"),
                s("-qp_i"),
                n.clone(),
                s("-qp_p"),
                n.clone(),
                s("-qp_b"),
                n,
                s("-pix_fmt"),
                s("yuv420p"),
            ],
            Api::X264 => vec![
                s("-c:v"),
                s("libx264"),
                s("-preset"),
                s(q.x264_preset()),
                s("-crf"),
                n,
                s("-pix_fmt"),
                s("yuv420p"),
            ],
            Api::X265 => vec![
                s("-c:v"),
                s("libx265"),
                s("-preset"),
                s(x265_preset(q)),
                s("-crf"),
                n,
                s("-tag:v"),
                s("hvc1"),
                s("-x265-params"),
                s("log-level=error"),
                s("-pix_fmt"),
                s("yuv420p"),
            ],
            Api::SvtAv1 => vec![
                s("-c:v"),
                s("libsvtav1"),
                s("-preset"),
                s(svt_preset(q)),
                s("-crf"),
                n,
                s("-pix_fmt"),
                s("yuv420p"),
            ],
            Api::Aom => vec![
                s("-c:v"),
                s("libaom-av1"),
                s("-crf"),
                n,
                s("-b:v"),
                s("0"),
                s("-cpu-used"),
                s("6"),
                s("-row-mt"),
                s("1"),
                s("-pix_fmt"),
                s("yuv420p"),
            ],
        }
    }
}

/// preset x265: الجودة أولاً ثم السرعة (x265 ثقيل على المعالجات القديمة).
fn x265_preset(q: Quality) -> &'static str {
    match q {
        Quality::Max => "medium",
        Quality::High => "fast",
        Quality::Balanced => "faster",
    }
}

/// preset SVT-AV1 (‎0‎ أبطأ/أفضل … ‎13‎ أسرع).
fn svt_preset(q: Quality) -> &'static str {
    match q {
        Quality::Max => "6",
        Quality::High => "8",
        Quality::Balanced => "10",
    }
}

/// أول مُرمِّز يعمل من القائمة: بقيد عائلة اختياري، وبتجربة `works` على الجهاز.
/// `listing` هو مخرجات `ffmpeg -encoders`، و`works` يفحص أن المُرمِّز يرمّز فعلاً
/// (ffmpeg يسرد مُرمِّزات عتاد غير مدعومة على هذه البطاقة).
pub fn pick(
    listing: &str,
    codec: Option<Codec>,
    works: impl Fn(Encoder) -> bool,
) -> Option<Encoder> {
    ALL.iter()
        .copied()
        .filter(|e| codec.map_or(true, |c| e.codec == c))
        .filter(|e| listing.contains(e.name()))
        .find(|e| works(*e))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_follow_api_and_codec() {
        let n = |codec, api| Encoder { codec, api }.name();
        assert_eq!(n(Codec::Hevc, Api::Nvenc), "hevc_nvenc");
        assert_eq!(n(Codec::Av1, Api::Qsv), "av1_qsv");
        assert_eq!(n(Codec::H264, Api::X264), "libx264");
        assert_eq!(n(Codec::Hevc, Api::Amf), "hevc_amf");
    }

    #[test]
    fn codec_keys_and_auto() {
        assert_eq!(Codec::from_key("HEVC"), Some(Codec::Hevc));
        assert_eq!(Codec::from_key("h265"), Some(Codec::Hevc));
        assert_eq!(Codec::from_key("av1"), Some(Codec::Av1));
        assert_eq!(Codec::from_key("auto"), None, "التلقائي = بلا قيد");
    }

    #[test]
    fn levels_are_ordered_and_encoder_specific() {
        let x264 = Encoder { codec: Codec::H264, api: Api::X264 };
        let hevc = Encoder { codec: Codec::Hevc, api: Api::Nvenc };
        assert_eq!(x264.level(Quality::High, None), 22);
        assert!(x264.level(Quality::Max, None) < x264.level(Quality::High, None));
        assert!(x264.level(Quality::High, None) < x264.level(Quality::Balanced, None));
        // HEVC يحتاج رقماً أعلى لنفس الجودة المرئية — والقياس أثبت ذلك
        assert!(hevc.level(Quality::High, None) > x264.level(Quality::High, None));
        assert_eq!(hevc.level(Quality::High, Some(30)), 30, "القياس يتجاوز الجدول");
    }

    #[test]
    fn args_carry_encoder_and_quality() {
        let hevc = Encoder { codec: Codec::Hevc, api: Api::Nvenc };
        let a = hevc.args(Quality::High, Some(29)).join(" ");
        assert!(a.contains("-c:v hevc_nvenc") && a.contains("-cq 29"), "{a}");
        assert!(a.contains("-rc vbr") && a.contains("-pix_fmt yuv420p"));
        let x265 = Encoder { codec: Codec::Hevc, api: Api::X265 };
        let b = x265.args(Quality::Max, None).join(" ");
        assert!(b.contains("libx265") && b.contains("-crf 20") && b.contains("hvc1"), "{b}");
        let aom = Encoder { codec: Codec::Av1, api: Api::Aom }.args(Quality::Balanced, None).join(" ");
        assert!(aom.contains("libaom-av1") && aom.contains("-crf 36"), "{aom}");
    }

    #[test]
    fn pick_respects_codec_and_working_encoders() {
        let listing = " h264_nvenc x\n hevc_nvenc x\n av1_nvenc x\n libx264 x\n libx265 x\n";
        // العتاد أولاً في التلقائي، وav1_nvenc يسرده ffmpeg لكنه لا يعمل هنا
        let auto = pick(listing, None, |e| e.api != Api::Nvenc || e.codec != Codec::Av1).unwrap();
        assert_eq!(auto.codec, Codec::Hevc);
        assert_eq!(auto.api, Api::Nvenc);
        // بقيد H.264 نحصل على h264_nvenc، ولو فشل ننتقل إلى libx264
        let h264 = pick(listing, Some(Codec::H264), |_| false);
        assert!(h264.is_none());
        assert_eq!(
            pick(listing, Some(Codec::H264), |e| e.api == Api::X264).unwrap().name(),
            "libx264"
        );
        // ما ليس في القائمة لا يُختار
        assert!(pick(" libx264 x\n", Some(Codec::Av1), |_| true).is_none());
    }
}
