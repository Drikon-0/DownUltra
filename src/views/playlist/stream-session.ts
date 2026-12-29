/**
 * DownUltra — جلسة البثّ الأونلاين في المشغّل (فُكِّكت من `engine.ts` لحفظ
 * حدّ الأسطر): تحضير رابط المقطع التالي في الخلفية كي تصير بدايته فورية بدل
 * ثواني حلّ، ورفع جودة العرض عند ملء الشاشة مع الحفاظ على الموضع والتشغيل.
 */
import { attachStream, streamUrls } from "../../lib/stream";
import type { Clip } from "./store";
import { viewHeight } from "./view-quality";

/** تحضير رابط المقطع التالي (أونلاين فقط) بجودة العرض الافتراضية. */
export function warmNext(
  clips: Clip[],
  order: number[],
  pos: number,
  isOpen: () => boolean,
): void {
  const next = pos + 1 < order.length ? order[pos + 1] : -1;
  const clip = next >= 0 ? clips[next] : undefined;
  if (!clip || clip.kind !== "online") return;
  window.setTimeout(() => {
    if (isOpen()) void streamUrls(clip.url ?? "", viewHeight()).catch(() => undefined);
  }, 2500);
}

export interface UpgradeArgs {
  clip: Clip;
  media: HTMLVideoElement;
  height: number;
  rate: number;
  volume: number;
  muted: boolean;
  /** هل الطلب ما زال صالحاً؟ (تبديل مقطع أثناء الحل يُهمل النتيجة) */
  alive: () => boolean;
  /** تثبيت مصدر الفيديو الجديد في المحرّك قبل الربط. */
  attach: (video: string) => void;
  /** هل نبدأ التشغيل بعده؟ (وصل الطلب والمقطع ما زال يريد العمل) */
  play: boolean;
}

/** رفع جودة العرض لمقطع أونلاين جارٍ (ملء الشاشة) بلا فقد الموضع. */
export async function upgradeStream(a: UpgradeArgs): Promise<void> {
  const { media } = a;
  const at = media.currentTime;
  const play = a.play && !media.ended;
  try {
    const urls = await streamUrls(a.clip.url ?? "", a.height);
    if (!a.alive()) return;
    a.attach(urls.video);
    await attachStream(media, urls, true);
    if (!a.alive()) return;
    media.currentTime = at;
    media.playbackRate = a.rate;
    media.volume = a.volume;
    media.muted = a.muted;
    if (play) void media.play().catch(() => undefined);
  } catch {
    /* تبقى الجودة السابقة: المشاهدة لا تنقطع */
  }
}
