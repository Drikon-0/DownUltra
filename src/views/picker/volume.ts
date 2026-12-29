/**
 * DownUltra — مؤشّر الصوت العائم في نافذة الاختيار: أيقونة الصوت + النسبة،
 * يظهر **فوق المشغّل** لحظة الضغط على ↑/↓ ثم يتلاشى. بلا كلمة «Volume» وبلا
 * إطار أو خلفية (طلب المالك 2026-11-02).
 * ⚠️ موديور داخل نافذة الاختيار: لا يستورد من أي عرض — المشتركات من components/.
 */
import { icons } from "../../components/icons";

/** مدة بقاء المؤشّر بعد آخر ضغطة. */
const FADE_MS = 900;

let timer = 0;

/** عنصر المؤشّر — يُرسم داخل مسرح الفيديو مع اللوحة. */
export function volOverlayHtml(): string {
  return `<span class="pick-vol" data-vol aria-live="polite"></span>`;
}

/** عرض المستوى (0..1) فوق الفيديو ثم إخفاؤه. */
export function flashVolume(root: ParentNode, level: number): void {
  const el = root.querySelector<HTMLElement>("[data-vol]");
  if (!el) return;
  const pct = Math.round(level * 100);
  el.innerHTML = `${pct === 0 ? icons.volumeMute : icons.volume}<b>${pct}%</b>`;
  el.classList.add("on");
  window.clearTimeout(timer);
  timer = window.setTimeout(() => el.classList.remove("on"), FADE_MS);
}
