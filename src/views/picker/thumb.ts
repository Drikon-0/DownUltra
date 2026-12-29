/**
 * DownUltra — مصغّرات الشريط الجانبي (قائمة التشغيل): تُطلب عبر النواة عند
 * الظهور فقط — WebView2 يمنع نطاقات التتبّع (i.ytimg.com) فلا تصل الصورة
 * من المتصفح إطلاقاً، بل كـ data-URL من Rust عبر `download_thumb`.
 * ⚠️ موديور داخل نافذة الاختيار: لا يستورد من أي عرض — المشتركات من lib/.
 */
import { fetchThumb } from "../../lib/ipc/download";

/** ذاكرة النتائج لكل رابط — لا يُعاد طلب صورة بعد أول مرة. */
const cache = new Map<string, string>();

/** العمليات الجارية — رابط يُطلب مرة واحدة يخدم كل مستعمّليه معاً. */
const inflight = new Map<string, Promise<string | null>>();

/** data-URL المخزَّن للرابط (أو الرابط نفسه إن لم يُطلب بعد — يُستبدل لاحقاً). */
export function cachedThumb(url: string | null | undefined): string {
  if (!url) return "";
  if (url.startsWith("data:")) return url;
  return cache.get(url) ?? url;
}

/** طلب الصورة: واحدة مشتركة بين الشريط و poster المشغّل، وفشل صامت. */
export function inlineThumb(url: string | null | undefined): Promise<string | null> {
  if (!url) return Promise.resolve(null);
  if (url.startsWith("data:")) return Promise.resolve(url);
  const hit = cache.get(url);
  if (hit) return Promise.resolve(hit);
  const running = inflight.get(url);
  if (running) return running;
  const job = fetchThumb(url)
    .then((data) => {
      cache.set(url, data);
      return data;
    })
    .catch(() => null)
    .finally(() => {
      inflight.delete(url);
    });
  inflight.set(url, job);
  return job;
}

/**
 * مراقب الظهور: كل `img[data-thumb]` يُطلب عند اقترابه من الشاشة (بما في ذلك
 * داخل صندوق التمرير) — لا شيء يُحمَّل مسبقاً، والفشل يترك المكان فارغاً.
 */
export function watchThumbs(root: ParentNode): void {
  const imgs = Array.from(root.querySelectorAll<HTMLImageElement>("img[data-thumb]"));
  if (!imgs.length) return;
  const load = (img: HTMLImageElement): void => {
    void inlineThumb(img.dataset.thumb).then((data) => {
      if (data && img.isConnected) img.src = data;
    });
  };
  if (typeof IntersectionObserver === "undefined") {
    imgs.forEach(load);
    return;
  }
  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        io.unobserve(entry.target);
        load(entry.target as HTMLImageElement);
      }
    },
    { rootMargin: "260px 0px" },
  );
  imgs.forEach((img) => {
    if (!img.src) io.observe(img);
  });
}
