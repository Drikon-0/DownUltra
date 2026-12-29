/**
 * DownUltra — ربط أحداث عنصر الوسائط الواحد بالمحرّك (فُكِّك من `engine.ts`
 * لحفظ حدّ الأسطر). يكتب الحالة المشتركة كما هي (`playing/time/dur/rate`)
 * ويبلّغ المحرّك بالأحداث التي تحتاج منطقاً: الجهوزية والانتهاء والفشل.
 */
import { streamAudioElement, streamAudioLive } from "../../lib/stream";
import type { PlayerState } from "./state";

/** مقطع واحد يُسمع: زوج الصوت الجاري مسموح، وأي عنصر وسائط آخر يعمل
 *  (زوج متقادم من تبديل سريع) يُوقَف فور بدء المقطع الجديد — حارس أخير ضدّ
 *  تداخل صوت مقطعين (تشخيص المالك 2026-11-26). */
function soloPlayback(el: HTMLVideoElement): void {
  const pair = streamAudioElement();
  document.querySelectorAll<HTMLMediaElement>("audio,video").forEach((m) => {
    if (m === el || m === pair || m.paused) return;
    m.pause();
  });
}

/** مصدر من بروتوكول الملفات المحلية (`media://`) — تُقارن به أخطاء المصدر. */
function localUrl(src: string): boolean {
  return src.startsWith("http://media.localhost") || src.startsWith("media://");
}

export interface MediaHooks {
  state: PlayerState;
  /** المصدر المتوقّع الآن: خطأ متأخر لأصل آخر يُهمل. */
  want: () => string;
  /** هل نريد التشغيل فعلاً؟ (إعادة محاولة عند الجهوزية). */
  wants: () => boolean;
  setWant: (on: boolean) => void;
  /** حلّ/استرداد جارٍ: أخطاء هذه اللحظة تخصّ المصدر السابق. */
  busy: () => boolean;
  emit: () => void;
  /** emit مع حفظ التفضيلات (السرعة والصوت). */
  persist: () => void;
  meta: () => void;
  ended: () => void;
  failed: () => void;
}

export function attachMedia(el: HTMLVideoElement, h: MediaHooks): void {
  const st = h.state;
  el.preload = "auto";
  el.addEventListener("loadedmetadata", () => h.meta());
  el.addEventListener("durationchange", () => h.meta());
  el.addEventListener("timeupdate", () => {
    st.time = el.currentTime;
    if (Number.isFinite(el.duration)) st.dur = el.duration;
    // تقدّم فعلي = الوسائط تعمل: أي خطأ سابق لم يعد صحيحاً
    if (st.time > 0.2) st.error = null;
    // الحالة تتبع العنصر: لا تبقى «متوقفة» بعد تشغيل عاد من نفسه
    if (st.playing === el.paused) st.playing = !el.paused;
    h.emit();
  });
  el.addEventListener("play", () => {
    soloPlayback(el);
    st.playing = true;
    st.open = true;
    h.setWant(true);
    // تشغيل ناجح يمسح خطأ سابقاً (كان يبقى «تعذّر تشغيل الملف» رغم العمل)
    st.error = null;
    h.emit();
  });
  el.addEventListener("pause", () => {
    st.playing = false;
    h.emit();
  });
  // تشغيل أول رُفض أثناء التحميل: نعيده عند الجهوزية بدل أن يبقى «متوقفاً»
  el.addEventListener("canplay", () => {
    if (h.wants() && el.paused && !st.error) void el.play().catch(() => undefined);
  });
  el.addEventListener("ended", () => h.ended());
  el.addEventListener("error", () => {
    const src = el.currentSrc || el.getAttribute("src") || "";
    // بلا مصدر أو بلا كائن خطأ = أثر تبديل، والصوت المرافق يعمل = المقطع يعمل
    if (!src || !el.error || streamAudioLive() || h.busy()) return;
    // خطأ متأخر من مصدر محلي سابق بعد تبديل المقطع: لا يخصّ هذا المقطع
    if (localUrl(src) && localUrl(h.want()) && src !== h.want()) return;
    h.failed();
  });
  el.addEventListener("ratechange", () => {
    st.rate = el.playbackRate;
    h.persist();
  });
  el.addEventListener("volumechange", () => {
    st.muted = el.muted;
    st.volume = el.volume;
    h.persist();
  });
}
