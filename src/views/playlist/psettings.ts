/**
 * DownUltra — محتوى نافذة إعدادات المشغّل المنفصلة (`psettings`).
 * تعيد استعمال لوحة `settingsPanel()` وربطها في `installSettings()` كما هي،
 * وتضيف ربط حقول النافذة (الشفافية/المقاس/جودة العرض) وتبليغ نافذة المشغّل
 * بكل تغيير كي يُطبَّق حيّاً هناك (التفضيلات في localStorage مشتركة، لكن
 * كل نافذة تحتفظ بنسخة في الذاكرة).
 */
import { getCurrentWindow } from "@tauri-apps/api/window";
import { applyI18n, t } from "../../lib/i18n";
import {
  applyChrome,
  commitScale,
  reloadChrome,
  setOpacity,
  setPendingScale,
} from "./chrome";
import { applySettings, installSettings, refreshLive, settingsPanel } from "./setpanel";
import { applyAutoLive, type AutoLive } from "./disc-live";

/** إبلاغ نافذة المشغّل بتغيّر التفضيلات (صامت في معاينة المتصفح). */
function notify(): void {
  void import("@tauri-apps/api/event")
    .then(({ emitTo }) => emitTo("player", "plx:prefs", {}))
    .catch(() => undefined);
}

export function renderSettingsWindow(app: HTMLElement): void {
  document.documentElement.dataset.win = "psettings";
  document.body.dataset.win = "psettings";
  app.innerHTML = `<div class="plx-setw">${settingsPanel()}</div>`;
  const root = app.querySelector<HTMLElement>(".plx-setw");
  if (!root) return;
  applyI18n(root);
  // اللوحة ظاهرة هنا (لم تعد درجاً مخفياً): أزل إخفاء قارئ الشاشة
  root.querySelector(".plx-set")?.setAttribute("aria-hidden", "false");
  // رأس اللوحة مقبض سحب للنافذة (بلا زخرفة نظام)
  root.querySelector<HTMLElement>(".plx-set-top")?.setAttribute("data-tauri-drag-region", "");
  reloadChrome();
  installSettings(root);
  applySettings(root);
  applyChrome(root);

  const alpha = root.querySelector<HTMLInputElement>(".plx-alpha");
  alpha?.addEventListener("input", () => {
    setOpacity(Number(alpha.value) / 100);
    applyChrome(root);
    notify();
  });
  const size = root.querySelector<HTMLInputElement>(".plx-scale");
  size?.addEventListener("input", () => {
    setPendingScale(Number(size.value) / 100);
    applyChrome(root);
  });
  root.querySelector<HTMLButtonElement>(".plx-scale-apply")?.addEventListener("click", () => {
    commitScale();
    applyChrome(root);
    notify();
  });
  // أي تغيير في اللوحة (قرص/طيف/جودة) يُطبَّق في نافذة المشغّل حيّاً
  root.addEventListener("input", notify);
  root.addEventListener("change", notify);

  const close = (): void => {
    try {
      void getCurrentWindow().hide();
    } catch {
      /* بلا نافذة */
    }
  };
  root.querySelector<HTMLElement>(".plx-set-close")?.addEventListener("click", close);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close();
  });
  // إغلاق النافذة من النظام (Alt+F4) لا يترك شيئاً معلّقاً
  void import("@tauri-apps/api/window")
    .then(({ getCurrentWindow: current }) => {
      const w = current();
      void w.onCloseRequested((e) => {
        e.preventDefault();
        void w.hide();
      });
    })
    .catch(() => undefined);
  // قيم الضبط التلقائي الحيّة تصل من نافذة المشغّل (كل نافذة نسخة موديولات
  // منفصلة): كانت الأشرطة تعرض قيم المستخدم فقط وزر «أوتو» يبدو بلا أثر.
  void import("@tauri-apps/api/event")
    .then(({ listen }) =>
      listen<Partial<AutoLive>>("plx:auto", (e) => {
        applyAutoLive(e.payload ?? {});
        refreshLive(root);
      }),
    )
    .catch(() => undefined);

  document.title = t("plp.settings");
}
