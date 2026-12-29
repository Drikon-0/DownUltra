/**
 * DownUltra — قصاصات متعددة من فيديو واحد (طلب المالك 2026-11-04).
 * أرقام بجانب رمز المقص في لوح القصّ: الافتراضي **قصّة واحدة** تتحدّد بسحب
 * طرفي الشريط؛ زر ‎+‎ يضيف قصّة جديدة تبدأ بالفيديو كاملاً ثم تُحجَّم، والنقر
 * على رقم يعرض قصّته في الشريط، ويمين الفأرة على الرقم يحذفها.
 * ⚠️ موديور داخل نافذة الاختيار: لا يستورد من أي عرض — المشتركات من components/ و lib/.
 */
import { t } from "../../lib/i18n";
import { esc } from "../../components/format";
import { icons } from "../../components/icons";
import { syncTrim, type TrimState } from "./trim";

/** ما تحتاجه الأرقام من النافذة (قيم حيّة لا منسوخة). */
export interface CutsHost {
  root(): ParentNode | null;
  duration(): number | null;
  video(): HTMLVideoElement | null;
  /** النافذة تحفظ القصّة النشطة (section + ذاكرة المقاطع + الشارة). */
  write(s: TrimState | null): void;
}

export interface Cuts {
  /** أزرار الأرقام — تُركَّب بجانب رمز المقص. */
  html(): string;
  /** ربط النقر واليمين و‎+‎ في الـ DOM الحالي (بعد كل رسم). */
  wire(): void;
  /** لصق جديد: قصّة واحدة كاملة من جديد. */
  reset(): void;
  /** كل القصاصات بالترتيب (لتحميلها كل واحدة كوظيفة). */
  all(): (TrimState | null)[];
  /** الكتابة من المقابض تُحفظ في القصّة النشطة. */
  remember(s: TrimState | null): void;
  /** استعادة قصاصات مقطع آخر (يعيد أول قصّة نشطة — القائمة الفارغة = فيديو كامل). */
  load(list: (TrimState | null)[]): TrimState | null;
}

export function createCuts(host: CutsHost): Cuts {
  /** القصاصات: null = الفيديو كاملاً (نفس دلالة `section` في الطابور). */
  let slots: (TrimState | null)[] = [null];
  let active = 0;

  const chips = (): string =>
    slots
      .map(
        (_, i) =>
          `<button class="trim-cut${i === active ? " on" : ""}" type="button" data-cut="${i}" title="${esc(
            t("pick.cut.tip"),
          )}">${i + 1}</button>`,
      )
      .join("");

  const html = (): string =>
    `<span class="trim-cuts" data-cuts>${chips()}<button class="trim-cut-add" type="button" data-cut-add title="${esc(
      t("pick.cut.add"),
    )}" aria-label="${esc(t("pick.cut.add"))}">${icons.plus}</button></span>`;

  /** إعادة رسم الأرقام في مكانها — بلا إعادة رسم النافذة ولا قطع التشغيل. */
  function paint(): void {
    const holder = host.root()?.querySelector<HTMLElement>("[data-cuts]");
    if (!holder) return;
    const wrap = document.createElement("span");
    wrap.innerHTML = html();
    const next = wrap.firstElementChild;
    if (!next) return;
    holder.replaceWith(next);
    wire();
  }

  /** فتح قصّة: الشريط يعرض نطاقها والفيديو يقف عند بدايتها. */
  function open(i: number): void {
    active = Math.max(0, Math.min(slots.length - 1, i));
    const s = slots[active];
    host.write(s);
    paint();
    const root = host.root();
    const dur = host.duration();
    if (root && dur != null) syncTrim(root, dur, s);
    const v = host.video();
    if (v) v.currentTime = s?.start ?? 0;
  }

  /** يمين الفأرة: حذف القصّة (الأخيرة تعود فيديو كاملاً — لا تبقى بلا قصّة). */
  function drop(i: number): void {
    if (slots.length === 1) {
      slots[0] = null;
      open(0);
      return;
    }
    if (i < active) active -= 1;
    slots.splice(i, 1);
    open(Math.min(active, slots.length - 1));
  }

  function wire(): void {
    const holder = host.root()?.querySelector<HTMLElement>("[data-cuts]");
    if (!holder) return;
    holder.querySelectorAll<HTMLButtonElement>("[data-cut]").forEach((btn) => {
      btn.addEventListener("click", () => open(Number(btn.dataset.cut)));
      btn.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        drop(Number(btn.dataset.cut));
      });
    });
    holder.querySelector<HTMLButtonElement>("[data-cut-add]")?.addEventListener("click", () => {
      slots.push(null); /* قصّة جديدة تبدأ كاملة ثم يحجّمها المستخدم */
      open(slots.length - 1);
    });
  }

  return {
    html,
    wire,
    reset() {
      slots = [null];
      active = 0;
    },
    all: () => [...slots],
    load(list) {
      slots = list.length ? [...list] : [null];
      active = 0;
      return slots[0] ?? null;
    },
    remember(s) {
      slots[active] = s;
    },
  };
}
