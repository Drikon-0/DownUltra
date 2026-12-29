/**
 * DownUltra — سطر الجودات في نافذة الاختيار (طلب المالك 2026-10-30):
 * **الارتفاعات المكتشفة فقط** في سطر واحد (طلب المالك 2026-11-10: لا تُعرض
 * الجودات الغائبة معطّلة) · أزرق = المختار، وزر التحميل في طرف السطر.
 * القائمة يبنيها `core::video` (لا تكرار للمنطق هنا) — هذا الموديور عرض فقط.
 * ⚠️ موديور مستقل: لا يستورد من أي عرض — المشتركات من components/ و lib/.
 */
import { t } from "../../lib/i18n";
import { esc } from "../../components/format";
import { icons } from "../../components/icons";
import type { Choice, VideoMeta } from "../../lib/ipc/download";

/** اسم الرقاقة: أفضل جودة · 1080p · صوت فقط · MP3. */
export function choiceLabel(c: Choice): string {
  if (c.kind === "audio") return t("home.dl.audio");
  if (c.height == null) return t("home.dl.best");
  return `${c.height}p`;
}

/** الاختيار الافتراضي عند فتح النافذة: 1080 للفيديو · «الأفضل» للقائمة
 *  (تحليل القائمة مسطّح بلا صيغ فلا ارتفاع مضمون). */
export function defaultSelection(m: VideoMeta): Choice | null {
  if (m.kind === "playlist") {
    return m.choices.find((c) => c.kind === "video") ?? m.choices[0] ?? null;
  }
  return (
    m.choices.find((c) => c.available !== false && c.height === 1080) ??
    m.choices.find((c) => c.kind === "video" && c.available !== false) ??
    m.choices[0] ??
    null
  );
}

/** خيار متاح؟ غياب الحقل يعني متاحاً (شفافية مع بيانات قديمة). */
function isAvailable(c: Choice): boolean {
  return c.available !== false;
}

/** الجودة التي اختارها المستخدم في إضافة المتصفح (`selector`) — تُبرز مسبقاً
 *  في نافذة التحميل بدل الافتراضي 1080 (طلب المالك 2026-11-27). */
export function preselected(m: VideoMeta, selector?: string | null): Choice | null {
  if (!selector) return null;
  return (
    m.choices.find((c) => c.selector === selector) ??
    m.choices.find((c) => c.id === selector) ??
    null
  );
}

/** HTML السطر: العنوان + رقاقات السلّم (سطر واحد بتمرير أفقي) + زر التحميل.
 *  `choices` تُعطى حين تكون الجودات الحقيقية معروفة (مقطع من قائمة) — وإلا
 *  فالسلّم المحلَّل من `VideoMeta.choices` (طلب المالك 2026-11-01). */
export function qualityRowHtml(
  m: VideoMeta,
  selected: Choice | null,
  pickedN: number,
  choices: Choice[] = m.choices,
): string {
  const chips = choices
    .map((c) => {
      const ok = isAvailable(c);
      return `<button class="qchip${ok ? " avail" : ""}${selected?.id === c.id ? " on" : ""}"
              data-choice="${esc(c.id)}"${ok ? "" : " disabled"}>${esc(choiceLabel(c))}</button>`;
    })
    .join("");
  // زر أيقوني (Lucide) — العدد المختار يظهر في التسمية عند المرور لا كنصّ
  const label = esc(
    `${t("home.dl.start")}${pickedN > 1 ? ` (${pickedN})` : ""}`,
  );
  const canDownload = selected && pickedN > 0;
  return `
    <div class="qrow" data-qrow>
      <span class="label-icon" data-i18n-title="home.dl.quality">${icons.sliders}</span>
      <div class="qchips" data-qchips role="group">${chips}</div>
      <button class="btn-primary btn-icon" data-act="download" title="${label}" aria-label="${label}" ${canDownload ? "" : "disabled"}>
        ${icons.download}
      </button>
    </div>`;
}

/** ربط الرقاقات: نقرة على متاح = اختياره (يصبح أزرقاً) — غير المتاح معطّل. */
export function wireQuality(
  root: HTMLElement,
  m: VideoMeta,
  onPick: (c: Choice) => void,
  choices: Choice[] = m.choices,
): void {
  root.querySelectorAll<HTMLButtonElement>("[data-choice]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const choice = choices.find((c) => c.id === btn.dataset.choice);
      if (!choice || !isAvailable(choice)) return;
      root.querySelectorAll(".qchip").forEach((chip) => chip.classList.remove("on"));
      btn.classList.add("on");
      const dl = root.querySelector<HTMLButtonElement>('[data-act="download"]');
      if (dl) dl.disabled = false;
      onPick(choice);
    });
  });
}

/** كل ما تحتاجه إعادة رسم السطر وحده بعد وصول الجودات الحقيقية. */
export interface QualityPaint {
  meta: VideoMeta;
  choices: Choice[];
  picked: Choice | null;
  pickedN: number;
  onPick(c: Choice): void;
  act(action: string): void;
}

/**
 * استبدال سطر الجودات وحده (بلا إعادة رسم النافذة) — المشغّل وشريط القصّ
 * يبقيان كما هما، فلا ينقطع تشغيل جارٍ عند وصول الجودات الحقيقية.
 */
export function repaintQuality(root: HTMLElement, p: QualityPaint): void {
  const node = root.querySelector<HTMLElement>("[data-qrow]");
  if (!node) return;
  const holder = document.createElement("div");
  holder.innerHTML = qualityRowHtml(p.meta, p.picked, p.pickedN, p.choices);
  const next = holder.firstElementChild as HTMLElement | null;
  if (!next) return;
  node.replaceWith(next);
  wireQuality(next, p.meta, p.onPick, p.choices);
  next.querySelectorAll<HTMLButtonElement>("[data-act]").forEach((btn) => {
    btn.addEventListener("click", () => p.act(btn.dataset.act!));
  });
}

/** تحديث عدّاد المحدَّد في زر التحميل بلا إعادة رسم (مع syncClips). */
export function syncPickCount(root: ParentNode, n: number): void {
  const btn = root.querySelector<HTMLButtonElement>('[data-act="download"]');
  if (!btn) return;
  const label = `${t("home.dl.start")}${n > 1 ? ` (${n})` : ""}`;
  btn.title = label;
  btn.setAttribute("aria-label", label);
}
