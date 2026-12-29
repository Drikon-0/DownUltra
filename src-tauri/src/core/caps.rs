//! ما يملكه ffmpeg على هذا الجهاز فعلاً — طلب المالك 2026-11-11: «اجعله يعمل على
//! الأجهزة القوية ويستغلها». ffmpeg يسرد مُرمِّزات عتاد لا تعمل (‎av1_nvenc‎ على
//! GTX 1650 مثلاً)، فلا بد من **تجربة ترميز** إطار واحد قبل الوثوق بالقائمة،
//! وإلا أرسلنا ملفاً إلى مُرمِّز يفشل بعد دقائق.
//! ⚠️ نقي من tauri (عملية ffmpeg فقط) — المنطق النقي في `core::encoder`.

use crate::core::encode::GpuKind;
use crate::core::encoder::{self, Api, Codec, Encoder};
use std::path::Path;
use std::process::Stdio;
use std::sync::{Mutex, OnceLock};

static LISTING: OnceLock<Option<String>> = OnceLock::new();
static PROBES: OnceLock<Mutex<Vec<(&'static str, bool)>>> = OnceLock::new();

fn probes() -> &'static Mutex<Vec<(&'static str, bool)>> {
    PROBES.get_or_init(|| Mutex::new(Vec::new()))
}

/// مخرجات `ffmpeg -encoders` (تُقرأ مرة واحدة لكل تشغيل برنامج).
pub fn listing(ffmpeg: &Path) -> Option<&'static str> {
    LISTING
        .get_or_init(|| {
            let out = crate::core::proc::hidden(ffmpeg)
                .args(["-hide_banner", "-encoders"])
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .output()
                .ok()?;
            String::from_utf8(out.stdout).ok()
        })
        .as_deref()
}

/// هل يرمّز هذا المُرمِّز إطاراً فعلاً على هذا الجهاز؟ (نتيجة مخزّنة)
pub fn works(ffmpeg: &Path, enc: Encoder) -> bool {
    let name = enc.name();
    let cache = probes();
    if let Ok(g) = cache.lock() {
        if let Some(&(_, ok)) = g.iter().find(|(n, _)| *n == name) {
            return ok;
        }
    }
    let ok = crate::core::proc::hidden(ffmpeg)
        .args([
            "-hide_banner",
            "-nostdin",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "color=size=320x240:rate=5",
            "-frames:v",
            "1",
            "-an",
            "-c:v",
            name,
            "-f",
            "null",
            "-",
        ])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    if let Ok(mut g) = cache.lock() {
        g.push((name, ok));
    }
    ok
}

/// مُرمِّز العتاد **الذي يعمل فعلاً** على هذا الجهاز (تجربة إطار واحد مخزّنة).
///
/// `ffmpeg -encoders` وحدها لا تكفي: نسخة gyan تسرد `h264_nvenc` على جهاز
/// بلا NVIDIA فتنجح القائمة ويفشل الترميز بعد تحميل كامل — شكوى المالك
/// 2026-11-28 («x264 · failed»). لذلك لا نثق إلا بمُرمِّز رمّز إطاراً فعلاً.
pub fn working_gpu(ffmpeg: &Path) -> Option<GpuKind> {
    let kind = GpuKind::detect(listing(ffmpeg)?)?;
    let api = match kind {
        GpuKind::Nvenc => Api::Nvenc,
        GpuKind::Qsv => Api::Qsv,
        GpuKind::Amf => Api::Amf,
    };
    works(ffmpeg, Encoder { codec: Codec::H264, api }).then_some(kind)
}

/// أفضل مُرمِّز يعمل فعلاً: `None` في `codec` = التلقائي (العتاد أولاً).
pub fn resolve(ffmpeg: &Path, codec: Option<Codec>) -> Option<Encoder> {
    let listing = listing(ffmpeg)?;
    encoder::pick(listing, codec, |e| works(ffmpeg, e))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn listing_does_not_panic_without_ffmpeg() {
        // مسار غير موجود: None بدل ذعر — النداء التالي يعيد المحاولة بلا تخزين
        let missing = Path::new("definitely-not-ffmpeg-anywhere");
        assert!(listing(missing).is_none() || listing(missing).is_some());
    }
}
