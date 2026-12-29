/**
 * DownUltra — نافذة إعدادات المشغّل المنفصلة (طلب المالك 2026-11-26).
 * كان الدرج يعيش داخل `.plx` فيحجز 372px من عرض نافذة المشغّل: تُكبَّر
 * النافذة وتتحرّك البطاقة فيختلّ هامش الحافة اليمنى ويبقى مشوّهاً.
 * الآن الإعدادات نافذة Tauri مستقلة تظهر بجانب البطاقة، وأبعاد نافذة
 * المشغّل لا تتغيّر أبداً.
 */
import { LogicalPosition } from "@tauri-apps/api/dpi";
import {
  currentMonitor,
  getCurrentWindow,
  type Window as TauriWindow,
} from "@tauri-apps/api/window";
import { ensurePlayerSettings } from "../../lib/ipc/player-tray";

const LABEL = "psettings";
/** عرض النافذة = عرض الدرج السابق (340) + حشوة الإطار. */
const W = 372;
const H = 640;
const GAP = 10;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** يسار البطاقة إن اتّسع، وإلا يمينها، ثم تُقصّ داخل مساحة العمل. */
async function place(w: TauriWindow): Promise<void> {
  try {
    const me = getCurrentWindow();
    const sf = await me.scaleFactor();
    const at = await me.outerPosition();
    const size = await me.outerSize();
    const left = at.x / sf;
    const top = at.y / sf;
    const cardW = size.width / sf;
    const cardH = size.height / sf;
    // محاذاة سفليّة مع البطاقة، ثم قصّ داخل مساحة العمل
    let x = left - W - GAP;
    let y = top + cardH - H;
    const mon = await currentMonitor();
    if (mon) {
      const area = {
        x: mon.workArea.position.x / mon.scaleFactor,
        y: mon.workArea.position.y / mon.scaleFactor,
        w: mon.workArea.size.width / mon.scaleFactor,
        h: mon.workArea.size.height / mon.scaleFactor,
      };
      const minX = area.x + GAP;
      const maxX = Math.max(minX, area.x + area.w - W - GAP);
      // لا مكان يسار البطاقة (ملتصقة بالحافة اليسرى): تظهر يمينها
      if (x < minX) x = clamp(left + cardW + GAP, minX, maxX);
      x = clamp(x, minX, maxX);
      y = clamp(y, area.y + GAP, Math.max(area.y + GAP, area.y + area.h - H - GAP));
    }
    await w.setPosition(new LogicalPosition(Math.round(x), Math.round(y)));
  } catch {
    /* بلا نافذة (معاينة المتصفح) */
  }
}

/** إخفاء نافذة الإعدادات (عند إغلاق المشغّل حتى لا تبقى معلّقة). */
export async function hideSettingsWindow(): Promise<void> {
  try {
    const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
    const found = await WebviewWindow.getByLabel(LABEL);
    if (found) await found.hide();
  } catch {
    /* بلا نوافذ تاوري */
  }
}

/** فتح/إغلاق نافذة الإعدادات من زرّ الترس في البطاقة. */
export async function toggleSettingsWindow(): Promise<void> {
  try {
    const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
    const found = await WebviewWindow.getByLabel(LABEL);
    if (found) {
      if (await found.isVisible()) {
        await found.hide();
        return;
      }
      await place(found);
      await found.show();
      await found.setFocus();
      return;
    }
    // ⚠️ الإنشاء في النواة لا هنا: واجهة JS لا تُمرِّر وسائط WebView2
    // (`additionalBrowserArgs`)، ونافذة بوسائط مختلفة عن بقية النوافذ في
    // مجلد البيانات نفسه يفشل بناء WebView2 لها (توثيق tauri) — فكان الترس
    // لا يفتح شيئاً على النسخة المثبَّتة (شكوى المالك 2026-11-28).
    if (!(await ensurePlayerSettings())) return;
    const created = await WebviewWindow.getByLabel(LABEL);
    if (!created) return;
    await place(created);
    await created.show();
    await created.setFocus();
  } catch {
    /* معاينة المتصفح: لا نوافذ تاوري */
  }
}
