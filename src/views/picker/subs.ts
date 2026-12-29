/**
 * DownUltra — لوحة الترجمة: خيار تحميل الترجمة باختيار اللغة (طلب المالك
 * 2026-10-28: تظهر فقط عند توفّر ترجمة، وتُطبَّق مع التحميل عند الرغبة فقط).
 * ⚠️ موديور داخل نافذة الاختيار: لا يستورد من أي عرض — المشتركات من components/ و lib/.
 */
import { t } from "../../lib/i18n";
import { esc } from "../../components/format";

/** أسماء اللغات الشائعة بجانب رمزها (بدونها يبقى الرمز وحده). */
const NAMES: Record<string, string> = {
  en: "English",
  ar: "العربية",
  fr: "Français",
  es: "Español",
  de: "Deutsch",
  it: "Italiano",
  pt: "Português",
  ru: "Русский",
  ja: "日本語",
  ko: "한국어",
  zh: "中文",
  tr: "Türkçe",
  hi: "हिन्दी",
  nl: "Nederlands",
  pl: "Polski",
  sv: "Svenska",
};

/** لوح اللغة: قائمة المتوفر + «بدون تحميل» كقيمة افتراضية. */
export function subsPanelHtml(langs: string[], current: string): string {
  const opts = [
    `<option value="">${esc(t("pick.subs.none"))}</option>`,
    ...langs.map(
      (l) =>
        `<option value="${esc(l)}"${current === l ? " selected" : ""}>${esc(l)}${NAMES[l] ? ` — ${NAMES[l]}` : ""}</option>`,
    ),
  ].join("");
  return `
    <div class="pick-panel">
      <span class="micro" data-i18n="pick.subs"></span>
      <select class="pick-subs" data-subs aria-label="${esc(t("pick.subs"))}">${opts}</select>
    </div>`;
}

/** اللغة المختارة الآن (null = بلا ترجمة — الخيار الافتراضي). */
export function readSubs(root: ParentNode): string | null {
  const sel = root.querySelector<HTMLSelectElement>("[data-subs]");
  const v = sel?.value.trim() ?? "";
  return v ? v : null;
}
