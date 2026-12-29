/**
 * DownUltra — تشغيل المعاينة الحيّة في نافذة الاختيار.
 * التفكيك: منطق البثّ المشترك (ذاكرة الروابط + pairing + dashjs) انتقل إلى
 * `lib/stream.ts` كي يستعمله مشغّل البلاي ليست أيضاً؛ هنا تبقى حماية التقادم
 * (نتيجة متأخرة بعد تبديل المقطع) ودوال القصّ.
 * ⚠️ موديور مستقل: لا يستورد من أي عرض — المشتركات من components/ و lib/.
 */
import {
  attachStream,
  detachStream,
  resetStream,
  streamUrls,
  type PreviewUrls,
} from "../../lib/stream";

export type { PreviewUrls };

let requestSeq = 0;

/** إيقاف كل التشغيل + إلغاء أي جلب معلّق (تبديل مقطع/إغلاق النافذة). */
export function stopPlayback(): void {
  detachStream();
  requestSeq += 1;
}

/** جلب روابط المعاينة؛ null = نتيجة متأخرة بعد التبديل، رفض = خطأ حقيقي.
 *  `merged`: ملف واحد فيه الصوت — استعراض بلا خطر صمت وبمسار شبكة واحد
 *  (أخف بكثير من زوج DASH عالي الدقة: معاينة لا تنزيل). */
export async function loadPreview(url: string): Promise<PreviewUrls | null> {
  const mine = ++requestSeq;
  try {
    const p = await streamUrls(url, undefined, true);
    return mine === requestSeq ? p : null;
  } catch (e) {
    if (mine !== requestSeq) return null;
    throw e;
  }
}

/** إرسال البثّ إلى `<video>` (المشترك في lib/stream). */
export async function attach(video: HTMLVideoElement, p: PreviewUrls): Promise<void> {
  await attachStream(video, p);
}

/** إبقاء عنصر `<video>` نفسه عبر إعادة رسم النافذة: الرسم يعيد بناء
 *  `#pick` كلها، فكان العنصر يُدمَّر ويُعاد تحميل البثّ من بدايته مع كل نقرة
 *  (تقطيع وصوت مقطوع واستهلاك شبكة مضاعف). العنصر القديم يُنقل إلى مكان
 *  الجديد مع مصغّره، فيبقى المصدر والموضع والحالة كما هي. */
export function keepMedia(
  prev: HTMLVideoElement | null,
  root: ParentNode,
): HTMLVideoElement | null {
  const fresh = root.querySelector<HTMLVideoElement>("#pick-video");
  if (!prev || !fresh || prev === fresh) return fresh;
  const poster = fresh.getAttribute("poster");
  if (poster) prev.setAttribute("poster", poster);
  else prev.removeAttribute("poster");
  fresh.replaceWith(prev);
  return prev;
}

/** فشل مصدر المعاينة (رابط منتهي أو انقطاع): يُبطل الذاكرة ويُعاد الجلب
 *  مرة واحدة لكل رابط — لا حلقة إعادة. */
const retried = new Set<string>();
export function recoverPreview(
  video: HTMLVideoElement,
  key: () => string,
  reload: () => void,
): void {
  video.addEventListener("error", () => {
    const url = key();
    if (retried.has(url)) return;
    retried.add(url);
    resetStream(url);
    reload();
  });
}

/** موضع الفتح: بداية المقطع المحدّد، وبلا قصّ البداية كما هي. */
export function seekSection(
  video: HTMLVideoElement,
  section: { start: number; end: number } | null,
): void {
  if (section) video.currentTime = section.start;
}

/** معاينة المقطع: تشغيل من بدايته والوقوف عند نهايته (أو نهاية الفيديو). */
export function playSection(
  video: HTMLVideoElement,
  section: { start: number; end: number } | null,
  duration: number | null,
  setStop: (at: number | null) => void,
): void {
  video.currentTime = section?.start ?? 0;
  setStop(section ? section.end : duration);
  void video.play().catch(() => setStop(null));
}
