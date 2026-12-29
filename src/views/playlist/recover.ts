/**
 * DownUltra — استرداد مقطع رفض المشغّل تشغيله: رابط بثّ جديد للأونلاين
 * (الصلاحية تنتهي قبل موعدها أحياناً)، ونسخة MP4 مؤقتة للملف المحلي
 * (حاوية MKV/AVI أو ترميز لا يفهمه WebView2). محاولة واحدة لكل مقطع.
 */
import { attachStream, resetStream, streamUrls } from "../../lib/stream";
import { playlistRemux } from "../../lib/ipc/playlist";
import { mediaSrc, type Clip } from "./store";

export interface Recovery {
  clip: Clip;
  media: HTMLVideoElement;
  /** مفاتيح المقاطع التي جُرِّبت — تمنع حلقة إعادة لا تنتهي. */
  retried: Set<string>;
  /** هل ما زال الطلب صالحاً؟ (تبديل مقطع أثناء الجلب يُهمل النتيجة) */
  alive: () => boolean;
  /** إعلان المرحلة للمستخدم (تجهيز نسخة محلية). */
  prep: () => void;
  /** السرعة/الصوت بعد تركيب المسار الجديد. */
  apply: () => void;
}

/** يعيد `true` إن رُكِّب مسار جديد يعمل (أو غادر الطلب). */
export async function recoverSource(r: Recovery): Promise<boolean> {
  const { clip, media } = r;
  if (r.retried.has(clip.key)) return false;
  r.retried.add(clip.key);
  if (clip.kind === "online") {
    try {
      resetStream(clip.url ?? "");
      const urls = await streamUrls(clip.url ?? "");
      if (!r.alive()) return true;
      // بلا CORS في الاسترداد: الأولوية للتشغيل أن يعمل، والطيف يتكيّف لاحقاً
      await attachStream(media, urls).catch(() => undefined);
      if (!r.alive()) return true;
      r.apply();
      void media.play().catch(() => undefined);
      return true;
    } catch {
      return false;
    }
  }
  r.prep();
  try {
    const src = mediaSrc(await playlistRemux(clip.path ?? ""));
    if (!r.alive()) return true;
    if (!src) return false;
    media.src = src;
    r.apply();
    void media.play().catch(() => undefined);
    return true;
  } catch {
    return false;
  }
}
