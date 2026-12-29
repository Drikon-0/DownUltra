/**
 * DownUltra — نوافذ تأكيد/تنبيه داخلية بهوية البرنامج (بدل window.confirm
 * وwindow.alert التي تفتح صندوق ويندوز الرمادي بلا ثيم — طلب المالك 2026-11-04).
 * ⚠️ مشترك: كل عرض يستورده من components/ — لا يستورد عرضاً آخر.
 */

import { t } from "../lib/i18n";
import { esc } from "./format";
import { icons } from "./icons";

type Opts = {
  /** سطر العنوان الصغير أعلى الرسالة (افتراضيًا اسم البرنامج). */
  title?: string;
  okLabel?: string;
  cancelLabel?: string;
};

/** نافذة مفتوحة الآن: نمنع تكديس نوافذ فوق بعضها (تُعاد false بدل الازدحام). */
let open = false;

/**
 * تأكيد داخلي: يحلّ ‎true‎ عند «موافق»، و‎false‎ عند «إلغاء» أو Esc أو نقرة
 * خارج النافذة. مفاتيح: Enter = موافق · Esc = إلغاء.
 */
export function confirmDialog(message: string, opts: Opts = {}): Promise<boolean> {
  return show(message, opts, true) as Promise<boolean>;
}

/** تنبيه داخلي بمفتاح واحد: يحلّ بعد الإغلاق (Enter/Esc/النقر). */
export function alertDialog(message: string, opts: Opts = {}): Promise<void> {
  return show(message, opts, false).then(() => undefined);
}

function show(message: string, opts: Opts, withCancel: boolean): Promise<boolean> {
  if (open) return Promise.resolve(false);
  open = true;

  const restore = document.activeElement as HTMLElement | null;
  const title = opts.title ?? "DownUltra";
  const okLabel = opts.okLabel ?? t("dlg.ok");
  const cancelLabel = opts.cancelLabel ?? t("dlg.cancel");

  const back = document.createElement("div");
  back.className = "dlg-back";
  back.innerHTML = `
    <div class="dlg" role="dialog" aria-modal="true" aria-label="${esc(message)}">
      <span class="dlg-title">${esc(title)}</span>
      <p class="dlg-msg">${esc(message)}</p>
      <div class="dlg-foot">
        ${
          withCancel
            ? `<button class="btn-ghost btn-icon" data-dlg="cancel" title="${esc(cancelLabel)}" aria-label="${esc(cancelLabel)}">${icons.xMark}</button>`
            : ""
        }
        <button class="btn-primary btn-icon" data-dlg="ok" title="${esc(okLabel)}" aria-label="${esc(okLabel)}">${icons.check}</button>
      </div>
    </div>`;
  document.body.appendChild(back);

  const okBtn = back.querySelector<HTMLButtonElement>("[data-dlg='ok']")!;
  const cancelBtn = back.querySelector<HTMLButtonElement>("[data-dlg='cancel']");
  requestAnimationFrame(() => okBtn.focus());

  return new Promise<boolean>((resolve) => {
    const close = (result: boolean): void => {
      document.removeEventListener("keydown", onKey, true);
      back.remove();
      open = false;
      restore?.focus?.();
      resolve(result);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close(false);
      } else if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        close(true);
      } else if (e.key === "Tab") {
        // حبس التركيز داخل نافذتين: OK ↔ Cancel
        e.preventDefault();
        if (document.activeElement === okBtn) cancelBtn?.focus();
        else okBtn.focus();
      }
    };
    okBtn.addEventListener("click", () => close(true));
    cancelBtn?.addEventListener("click", () => close(false));
    // نقرة الخلفية = إلغاء (لا تُغلق النافذة عند النقر داخل اللوحة)
    back.addEventListener("click", (e) => {
      if (e.target === back) close(false);
    });
    document.addEventListener("keydown", onKey, true);
  });
}
