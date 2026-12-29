/**
 * DownUltra — نافذة سطح المكتب بلا أي أثر للمتصفح (طلب المالك 2026-11-11:
 * «لا أريد أي طريقة تفضح أنه متصفح»).
 *
 * يُغلق ثلاثة أبواب تظهر في تطبيق WebView افتراضياً:
 * 1. قائمة النقر الأيمن الأصلية (Back · Refresh · Save as · Print · **Inspect**).
 * 2. مفاتيح المتصفح: ‎F5‎ و‎F12‎ · ‎Ctrl+R/S/U/P/F/J/H/D/O/K/L/N/T/W/±‎ ·
 *    ‎Ctrl+Shift+I/J/C‎ (أدوات المطوّر) · ‎Alt+←/→‎ (رجوع/تقدّم الصفحة).
 * 3. سحب الصور والروابط، والنقر الأوسط الذي يفتح تبويباً جديداً.
 *
 * ⚠️ عند تشغيل الواجهة في المتصفح للاختبار (`npm run dev`) يبقى كل شيء كما هو
 * حتى تظل أدوات المطوّر متاحة — الحجب يبدأ داخل نافذة Tauri وحدها.
 */

/** مفاتيح وحدها بلا مُعدِّل. */
const BARE = new Set(["F5", "F7", "F12"]);

/** ‎Ctrl+مفتاح‎ التي تخصّ المتصفح ولا معنى لها في التطبيق. */
const CTRL = new Set([
  "r", "p", "s", "u", "f", "j", "h", "d", "g", "o", "k", "l", "n", "t", "w",
  "0", "+", "-", "=",
]);

/** ‎Ctrl+Shift+مفتاح‎ = أدوات المطوّر (‎i‎/‎j‎/‎c‎) — ‎c‎ بلا Shift يبقى «نسخ». */
const SHIFT_CTRL = new Set(["i", "j", "c"]);

/** هل نعمل داخل نافذة Tauri (لا في متصفح التطوير)؟ */
function inDesktop(): boolean {
  return !!(window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
}

/** مفتاح يخصّ المتصفح (لا التطبيق ولا الحقول)؟ */
export function isBrowserKey(e: KeyboardEvent): boolean {
  if (BARE.has(e.key)) return true;
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl) {
    const k = e.key.toLowerCase();
    if (e.shiftKey ? SHIFT_CTRL.has(k) : CTRL.has(k)) return true;
  }
  return e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight");
}

/** حدّد/ألغِ كل أثر للمتصفح. `force` للاختبار داخل المتصفح. */
export function hardenWindow(force = false): void {
  if (!force && !inDesktop()) return;

  // قائمة النقر الأيمن: تُظهر Inspect وتفضح أن الواجهة صفحة ويب
  window.addEventListener(
    "contextmenu",
    (e) => {
      e.preventDefault();
      e.stopPropagation();
    },
    true,
  );

  // مفاتيح المتصفح تُسقط قبل أن تصل إلى WebView2
  window.addEventListener(
    "keydown",
    (e) => {
      if (!isBrowserKey(e)) return;
      e.preventDefault();
      e.stopPropagation();
    },
    true,
  );

  // لا سحب صورة/رابط من الواجهة إلى خارجها
  window.addEventListener(
    "dragstart",
    (e) => {
      if ((e.target as HTMLElement | null)?.closest("input, textarea")) return;
      e.preventDefault();
    },
    true,
  );

  // النقر الأوسط على رابط يفتح نافذة جديدة في WebView — لا نريده
  window.addEventListener("auxclick", (e) => e.preventDefault(), true);
}
