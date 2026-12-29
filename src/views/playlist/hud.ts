/**
 * DownUltra — أزرار نافذة الفيديو تظهر عند الاقتراب من حافة الإطار أو من
 * الأزرار نفسها وتختفي عند الابتعاد (طلب المالك 2026-11-21).
 */
const EDGE = 76;

export function installHud(el: HTMLElement): void {
  const box = el.querySelector<HTMLElement>(".plx-video");
  if (!box) return;
  let near = false;
  let hover = false;
  const refresh = (): void => {
    box.dataset.hud = near || hover ? "1" : "0";
  };
  near = false;
  refresh();
  box.addEventListener("pointermove", (e) => {
    const r = box.getBoundingClientRect();
    const d = Math.min(
      e.clientX - r.left,
      r.right - e.clientX,
      e.clientY - r.top,
      r.bottom - e.clientY,
    );
    near = d < EDGE;
    refresh();
  });
  box.addEventListener("pointerleave", () => {
    near = false;
    hover = false;
    refresh();
  });
  box.querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("pointerenter", () => {
      hover = true;
      refresh();
    });
    btn.addEventListener("pointerleave", () => {
      hover = false;
      refresh();
    });
  });
}
