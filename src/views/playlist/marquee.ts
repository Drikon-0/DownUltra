/**
 * DownUltra — اسم المقطع يمرّ داخل حدود البطاقة: من اليمين لليسار للنص
 * العربي، ومن اليسار لليمين لغيره، حسب اتجاه الكتابة المكتشف من النص.
 */
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;

export function marquee(box: HTMLElement, inner: HTMLElement, text: string): void {
  inner.textContent = text;
  inner.dir = "auto";
  box.dataset.marq = "0";
  inner.style.removeProperty("--plx-shift");
  const overflow = Math.max(0, inner.scrollWidth - box.clientWidth);
  if (overflow < 4) return;
  const rtl = RTL.test(text);
  // النص العربي الباقي يفيض نحو اليسار فيلزم إزاحته لليمين والعكس.
  inner.style.setProperty("--plx-shift", `${rtl ? overflow : -overflow}px`);
  inner.style.setProperty("--plx-dur", `${Math.min(20, 6 + overflow / 30).toFixed(1)}s`);
  box.dataset.marq = "1";
}
