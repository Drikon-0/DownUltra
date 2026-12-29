/**
 * DownUltra — اختصارات لوحة المفاتيح في نافذة الاختيار (طلب المالك 2026-11-01:
 * «مسافة للتشغيل والإيقاف، والسهمان يمين/يسار لتقديم وإرجاع المقطع»).
 * مسافة = تشغيل/إيقاف · → / ← = ‎±5‎ ث (مع Shift = ‎±10‎ ث).
 * ↑ / ↓ = رفع/خفض الصوت ‎±10%‎ (مع Shift = ‎±20%‎).
 * ⚠️ موديور داخل نافذة الاختيار: لا يستورد من أي عرض — المشتركات من lib/.
 */

/** خطوة الانتقال بالثانية (ومضاعفتها مع Shift). */
export const SEEK_STEP = 5;

/** خطوة الصوت ‎0.1‎ من الكامل (ومضاعفتها مع Shift). */
export const VOLUME_STEP = 0.1;

/** ما تحتاجه الاختصارات من النافذة: المشغّل + المدة + إزاحة محروسة بالحالة. */
export interface KeyHost {
  video(): HTMLVideoElement | null;
  /** مدة الهدف الحالي (المقطع المختار أو الفيديو) — تُحصر عندها الإزاحة. */
  duration(): number | null;
  /** إزاحة حقيقية: تُلغي وقفة نهاية المقطع المفرد وتمنع تجاوز الحدود. */
  seek(time: number): void;
  /** مستوى الصوت الجديد (‎0..1‎) — لعرض تنبيه للمستخدم. */
  volume(level: number): void;
}

/** الكتابة داخل حقل = لوحة المفاتيح له، لا للمشغّل. */
function typing(el: EventTarget | null): boolean {
  const node = el as HTMLElement | null;
  if (!node) return false;
  if (node.isContentEditable) return true;
  // خانات التوقيت في لوح القصّ: تُعدَّل بالأرقام والأسهم (طلب المالك 2026-11-11)
  if (node.closest(".trim-time")) return true;
  return node.tagName === "INPUT" || node.tagName === "TEXTAREA" || node.tagName === "SELECT";
}

/** أخذ المفتاح كاملاً: لا تمرير صفحة، ولا وصول لمشغّل الفيديو الأصلي
 *  (مقابض `<video controls>` تحرّك الصوت ‎±5%‎ بنفسها فتُضاعف خطوتنا). */
function take(ev: KeyboardEvent): void {
  ev.preventDefault();
  ev.stopPropagation();
}

/**
 * تركيب المستمع على النافذة؛ يعيد دالة إزالة (تُنظَّف مع إغلاق العرض).
 * المستمع في طور الالتقاط (capture) كي لا يسبقنا معالج المشغّل الأصلي.
 */
export function wireKeys(host: KeyHost): () => void {
  const onKey = (ev: KeyboardEvent): void => {
    if (ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (typing(ev.target)) return;
    const video = host.video();
    if (!video) return;

    if (ev.code === "Space" || ev.key === " ") {
      take(ev);
      if (!video.paused) {
        video.pause();
        return;
      }
      const dur = host.duration();
      // انتهى المقطع: المسافة تعيد من البداية بدل تشغيل لا شيء
      if (dur != null && dur > 0 && video.currentTime >= dur - 0.25) host.seek(0);
      void video.play().catch(() => undefined);
      return;
    }

    if (ev.key === "ArrowUp" || ev.key === "ArrowDown") {
      take(ev);
      const step = ev.shiftKey ? VOLUME_STEP * 2 : VOLUME_STEP;
      // المكبوت يُحسب صفراً حتى يبدأ الرفع من الصفر لا من آخر مستوى مخزّن
      const base = video.muted ? 0 : video.volume;
      const level = Math.max(0, Math.min(1, base + (ev.key === "ArrowUp" ? step : -step)));
      video.muted = false;
      video.volume = level;
      host.volume(level);
      return;
    }

    const dir = ev.key === "ArrowRight" ? 1 : ev.key === "ArrowLeft" ? -1 : 0;
    if (!dir) return;
    take(ev);
    const dur = host.duration();
    const step = ev.shiftKey ? SEEK_STEP * 2 : SEEK_STEP;
    const target = video.currentTime + dir * step;
    if (dur != null && dur > 0) {
      host.seek(Math.max(0, Math.min(dur - 0.1, target)));
    } else {
      host.seek(Math.max(0, target));
    }
  };
  window.addEventListener("keydown", onKey, true);
  return () => window.removeEventListener("keydown", onKey, true);
}
