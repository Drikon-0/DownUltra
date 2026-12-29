/**
 * DownUltra — شارة الحالة أسفل الشريط (مُجرَّدة لتلتزم بالثيم دوماً)
 * طلب المالك 2026-10-26: حُذف نص «Ready/جاهز» غير اللائق — النقطة وحدها
 * تعني «كل شيء يعمل»، والنص يظهر فقط عند تنبيه حقيقي.
 * ⚠️ المظهر كله من components.css (.status) و tokens.css — لا تنسيق هنا.
 */
import { esc } from "./format";

export type StatusTone = "ok" | "warn";

/** HTML جاهز للحقن داخل حاوية يختارها العرض. */
export function statusMarkup(tone: StatusTone, text?: string): string {
  const cls = tone === "ok" ? "status" : "status status-warn";
  const msg = text ? `<span class="status-msg">${esc(text)}</span>` : "";
  return `<div class="${cls}"><span class="dot"></span>${msg}</div>`;
}
