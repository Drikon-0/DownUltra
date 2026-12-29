/**
 * DownUltra — إفلات الملفات في الضاغط (طلب المالك 2026-11-11).
 *
 * - **طبقة تغطّي العرض كله** أثناء السحب («أفلِت هنا») — قبلها كان التوهّج على
 *   شريط صغير فلا يظهر للمستخدم ما يعني أنه يمكن الإفلات.
 * - **مستمع واحد فقط** لأحداث السحب (كان يُسجَّل مع كل دخول للتبويب، فتصل
 *   المسارات مرتين ويظهر الملف مكرّراً في القائمة) — والإفلات الجاري يُقفل
 *   حتى ينتهي، فلا يدخل طلبان متزامنان بنفس المسار.
 * - النصّ والعدد من i18n: `cmp.drop.now` · `cmp.drop.count`.
 * ⚠️ موديور داخل العرض: لا يستورد أي عرض آخر.
 */
import { t } from "../../lib/i18n";
import { icons } from "../../components/icons";

/** طبقة «اسقط هنا» — تغطي `.cmp-view` كاملاً (تظهر بإزالة `hidden`). */
export function overlayHtml(): string {
  return `<div class="cmp-overlay" data-overlay hidden>
    <div class="cmp-overlay-box">
      <span class="cmp-overlay-mark">${icons.compressor}</span>
      <strong>${t("cmp.drop.now")}</strong>
      <span class="micro" data-overlay-count></span>
      <span class="micro">${t("cmp.drop.sub")}</span>
    </div>
  </div>`;
}

/** وجهة المسارات الحالية (تتجدّد مع كل رسم للعرض). */
let sink: (paths: string[]) => void = () => {};
/** المستمع مثبّت مرة واحدة لكل نافذة. */
let wired = false;
/** إفلات جارٍ: يُقفل حتى يصل الملفات فعلاً. */
let dropping = false;

function layer(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-overlay]");
}

/** إظهار/إخفاء الطبقة + عدّاد الملفات المسحوبة. */
function paint(on: boolean, count = 0): void {
  const el = layer();
  if (!el) return;
  el.hidden = !on;
  el.classList.toggle("is-on", on);
  const n = el.querySelector<HTMLElement>("[data-overlay-count]");
  if (n) n.textContent = count > 0 ? t("cmp.drop.count").replace("{n}", String(count)) : "";
}

/**
 * هل المؤشّر داخل الإطار المتقطّع؟ (طلب المالك 2026-11-11: الإفلات داخل الإطار
 * وحده — وما خارجه لا يُضيف شيئاً). مواضع Tauri بوحدات فيزيائية، والمستطيل بوحدات
 * CSS، فالفاصلة هي `devicePixelRatio`.
 */
function insideFrame(pos: { x: number; y: number } | null | undefined): boolean {
  // مرجع الإطار هو العرض لا الطبقة نفسها (الطبقة مخفية وقت السحب الأول فيكون
  // مستطيلها أصفاراً) — والإطار مرسوم حول `.cmp-view` بإزاحة ‎-6‎ بكسل
  const view = document.querySelector<HTMLElement>(".cmp-view");
  // بلا موضع (إصدار أقدم) نبقى على السلوك السابق بدل تعطيل الإفلات كله
  if (!pos || !view) return true;
  const r = view.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const x = pos.x / dpr;
  const y = pos.y / dpr;
  const pad = 6;
  return (
    x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad
  );
}

/**
 * ربط السحب/الإفلات. آمن للاستدعاء مع كل رسم: يحدّث الوجهة ويثبّت المستمع مرة.
 */
export async function wireDropOverlay(
  onPaths: (paths: string[]) => void,
): Promise<void> {
  sink = onPaths;
  if (wired) return;
  wired = true;
  try {
    const { getCurrentWebview } = await import("@tauri-apps/api/webview");
    await getCurrentWebview().onDragDropEvent((event) => {
      const p = event.payload;
      if (p.type === "enter") {
        paint(insideFrame(p.position), p.paths.length);
      } else if (p.type === "over") {
        paint(insideFrame(p.position));
      } else if (p.type === "leave") {
        paint(false);
      } else if (p.type === "drop") {
        const inside = insideFrame(p.position);
        paint(false);
        // إفلات خارج الإطار: يُهمل تماماً (لا مسارات ولا رسالة)
        if (!inside || dropping) return;
        dropping = true;
        try {
          sink(p.paths);
        } finally {
          // الإفلات التالي لا ينتظر انتهاء التحليل: القفل للطلبات المتزامنة فقط
          window.setTimeout(() => (dropping = false), 60);
        }
      }
    });
  } catch {
    /* وضع المتصفح: بلا سحب نظام */
  }
}
