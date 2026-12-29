/**
 * DownUltra — طبقة نافذة المشغّل: فوق كل البرامج أم مثل أي نافذة عادية.
 *
 * تُنشأ النافذة في `tray.rs` فوق كل البرامج دائماً، لكن أثناء التسجيل/البث
 * قد يريد المالك إبقاءها أسفل برنامج آخر أو أسفل نافذة OBS نفسها، أو العكس
 * (المسرح فوق الفيديو المسجَّل). الزر في شريط المسرح يبدّل الطبقة ويُظهر
 * حالتها (دبّوس باهت = ليست فوق).
 */
import { getCurrentWindow, type Window as TauriWindow } from "@tauri-apps/api/window";
import { t } from "../../lib/i18n";

let topMost = true;

/** هل النافذة فوق كل البرامج الآن؟ */
export const isTopMost = (): boolean => topMost;

/** نافذة Tauri الحالية — null في معاينة المتصفح. */
function tauriWindow(): TauriWindow | null {
  try {
    return getCurrentWindow();
  } catch {
    return null;
  }
}

/** حالة زر الطبقة (`aria-pressed`) وتلميحه بعد أي تغيير. */
export function syncTop(root: HTMLElement | null): void {
  const btn = root?.querySelector<HTMLElement>('[data-act="top"]');
  if (!btn) return;
  const label = t(topMost ? "plp.topOn" : "plp.topOff");
  btn.title = label;
  btn.setAttribute("aria-label", label);
  btn.setAttribute("aria-pressed", topMost ? "true" : "false");
}

/** تبديل الطبقة الفعلية للنافذة ثم مزامنة الزر. */
export async function setTopMost(on: boolean, root: HTMLElement | null): Promise<void> {
  topMost = on;
  syncTop(root);
  const w = tauriWindow();
  if (!w) return;
  try {
    await w.setAlwaysOnTop(on);
  } catch {
    /* النافذة دُمِّرت */
  }
}

/** قراءة الطبقة الفعلية عند الإقلاع (تطابق ما ضبطه `tray.rs`). */
export function readTop(root: HTMLElement | null): void {
  const w = tauriWindow();
  if (!w) return;
  void w
    .isAlwaysOnTop()
    .then((v) => void setTopMost(v, root))
    .catch(() => undefined);
}
