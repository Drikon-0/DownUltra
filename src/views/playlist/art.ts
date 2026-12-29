/**
 * DownUltra — غلاف المقطع وموجته الصوتية (ملفات محلية وبثّ أونلاين).
 * فُكِّكت من `engine.ts` لحفظ حدّ الأسطر: المحرك يحفظ الحالة فقط، والجلب هنا.
 * كل نتيجة تُمرَّر عبر `live()` كي لا يصل غلاف مقطع غادر إلى المقطع الجديد.
 *
 * الموجة الحقيقية: من الملف المحلي مباشرةً، وللمقطع الأونلاين من **نسخة صوتية
 * مؤقتة** منخفضة الجودة (نفس نسخة تحليل الطيف: تُنزَّل مرة لكل رابط وتبقى)
 * — فلا تُقرأ الشبكة أثناء التشغيل ولا تُزاحم البثّ. (كان الأونلاين بلا موجة
 * فتُرسم أعمدة احتياطية لا تمثّل الصوت.)
 */
import { fetchThumb } from "../../lib/ipc/download";
import { playlistAudioProbe, playlistPoster, playlistWaveform } from "../../lib/ipc/playlist";
import type { Clip } from "./store";

export interface ArtSink {
  poster: (src: string) => void;
  wave: (bars: number[]) => void;
}

/** أعمدة الموجة (0..100) لمقطع محلي أو أونلاين — `[]` إن تعذّر التحليل. */
async function waveform(clip: Clip): Promise<number[]> {
  try {
    if (clip.kind === "local" && clip.path) return await playlistWaveform(clip.path);
    if (clip.kind !== "online" || !clip.url) return [];
    const probe = await playlistAudioProbe(clip.url);
    if (!probe) return [];
    return await playlistWaveform(probe);
  } catch {
    return [];
  }
}

/** غلاف المقطع (مصغّر المحلّل أو إطار ffmpeg) + موجته الصوتية الحقيقية. */
export async function loadArt(clip: Clip, live: () => boolean, sink: ArtSink): Promise<void> {
  // الموجة تبدأ **فوراً وبالتوازي** مع الغلاف: كانت تنتظر انتهاء جلب المصغّر
  // (شبكة) ثم تبدأ تنزيل نسخة التحليل، فيطول الفراغ قبل أن يظهر الطيف أو
  // تهتزّ البطاقة (شكوى المالك: «يطول ليظهر النغمات على طول الشريط»).
  const barsJob = waveform(clip);
  let poster = clip.thumb;
  if (poster && !poster.startsWith("data:")) {
    try {
      poster = await fetchThumb(poster);
    } catch {
      poster = null;
    }
  }
  if (clip.kind === "local" && !poster && clip.path) {
    try {
      poster = await playlistPoster(clip.path);
    } catch {
      poster = null;
    }
  }
  if (live() && poster) sink.poster(poster);
  const bars = await barsJob;
  if (live() && bars.length) sink.wave(bars);
}
