/**
 * DownUltra — مظهر نافذة المشغّل ومقاسها: الشفافية، قفل الموضع، ومقبض
 * الريسايز الذي يكبّر/يصغّر الواجهة كلها بمقياس واحد (كل العناصر تتغيّر
 * نسبياً، لا البطاقة وحدها). التفضيلات في localStorage لأنها تخصّ المشغّل
 * وحده، ولا تُرسَل للنواة. إعدادات القرص/الطيف في `disc-prefs.ts` ولوحتها
 * في `setpanel.ts` — هنا فتح الدرج وربط حقول النافذة فقط.
 */
import { t } from "../../lib/i18n";
import { VIEW_HEIGHTS, setViewHeight, viewHeight, type ViewHeight } from "./view-quality";
import { toggleSettingsWindow } from "./settings-window";

const KEY = "downultra.player.chrome.v2";
/** مفتاح 0.0.1: مقاسه المحفوظ لا يُنقل — الافتراضي الآن 90% (طلب المالك). */
const LEGACY_KEY = "downultra.player.chrome.v1";
/** حدّا المقياس: 70% تصغيراً و250% تكبيراً (نافذة المشغّل قابلة للتمديد). */
const MIN_S = 0.7;
const MAX_S = 2.5;

export interface ChromePrefs {
  /** شفافية سطح البطاقة: 0.4 = شبه شفاف، 1 = معتم. */
  opacity: number;
  /** قفل موضع النافذة: يمنع سحبها (الريسايز يبقى متاحاً). */
  locked: boolean;
  /** مقياس الواجهة كلها: 1 = الحجم التصميمي، 1.5 = تكبير متناسب. */
  scale: number;
}

/** العرض التصميمي للبطاقة — سقف المقياس في `maxScale()` وحده. */
const BASE_W = 540;

const DEFAULTS: ChromePrefs = { opacity: 1, locked: false, scale: 0.9 };

function clamp(n: number, min: number, max: number): number {
  return Math.min(Math.max(n, min), max);
}

/** أكبر مقياس: البطاقة المكبَّرة تبقى داخل عرض الشاشة. */
function maxScale(): number {
  const byWidth = (window.screen.availWidth - 60) / BASE_W;
  return clamp(Math.min(MAX_S, byWidth), MIN_S, MAX_S);
}

function load(): ChromePrefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = JSON.parse(raw) as Partial<ChromePrefs>;
      return {
        opacity:
          typeof s.opacity === "number" ? clamp(s.opacity, 0.4, 1) : DEFAULTS.opacity,
        locked: !!s.locked,
        scale:
          typeof s.scale === "number" ? clamp(s.scale, MIN_S, maxScale()) : DEFAULTS.scale,
      };
    }
    // ترقية 0.0.1: الشفافية والقفل يُنقلان، والمقاس يبدأ 90% — المقاس القديم
    // (أو عرض البطاقة قبله) كان يُفتح ويُحفظ أصغر/أكبر فلا يُنقل (طلب المالك).
    const old = localStorage.getItem(LEGACY_KEY);
    if (!old) return { ...DEFAULTS };
    const s = JSON.parse(old) as { opacity?: number; locked?: boolean };
    return {
      opacity: typeof s.opacity === "number" ? clamp(s.opacity, 0.4, 1) : DEFAULTS.opacity,
      locked: !!s.locked,
      scale: DEFAULTS.scale,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

let prefs = load();
/** مقاس مختار في الشريط ولم يُطبّق بعد — لا يكبر المشغّل حتى ضغط زر التطبيق. */
let pending: number | null = null;

function save(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    /* تخزين ممتلئ — التفضيل لهذه الجلسة */
  }
}

/** هل قفل المستخدم موضع النافذة؟ (السحب يُتجاهل حينها). */
export function isLocked(): boolean {
  return prefs.locked;
}

/** مقياس الواجهة الحالي — يحتاجه قياس النافذة في win.ts. */
export function getScale(): number {
  return prefs.scale;
}

/** ضبط المقياس من خارج الدرج (سحب حافة نافذة المشغّل) — يُحفظ ويُطبَّق فوراً. */
export function setScale(value: number): void {
  const next = clamp(value, MIN_S, maxScale());
  if (Math.abs(next - prefs.scale) < 0.002) return;
  // سحب حافة النافذة يصبح هو الحقيقة: أي اختيار معلّق في الشريط يُلغى
  pending = null;
  prefs.scale = next;
  save();
  const el = document.querySelector<HTMLElement>(".plx");
  if (el) applyChrome(el);
}

/** تطبيق التفضيلات على البطاقة الحالية إن وُجدت (نافذة المشغّل فقط). */
function applyAll(): void {
  const el = document.querySelector<HTMLElement>(".plx");
  if (el) applyChrome(el);
}

/** إعادة قراءة تفضيلات المظهر من التخزين بعد تغييرها في نافذة أخرى. */
export function reloadChrome(): void {
  prefs = load();
  pending = null;
  applyAll();
}

/** الشفافية (من نافذة الإعدادات المنفصلة أو الدرج القديم). */
export function setOpacity(value: number): void {
  prefs.opacity = clamp(value, 0.4, 1);
  save();
  applyAll();
}

/** مقاس معلّق: يُعرض ولا يُطبَّق حتى يُضغط زرّ التطبيق. */
export function setPendingScale(value: number): void {
  pending = clamp(value, MIN_S, maxScale());
  applyAll();
}

/** تطبيق المقاس المعلّق على نافذة المشغّل (يزيله من المعلّق). */
export function commitScale(): void {
  if (pending === null) return;
  prefs.scale = pending;
  pending = null;
  save();
  applyAll();
  window.dispatchEvent(new Event("plx:fit"));
}

/** تطبيق التفضيلات على البطاقة (تُستدعى بعد أي تغيير). */
export function applyChrome(el: HTMLElement): void {
  el.style.setProperty("--plx-s", String(prefs.scale));
  el.style.setProperty("--plx-alpha", String(prefs.opacity));
  el.dataset.locked = prefs.locked ? "1" : "0";
  const lock = el.querySelector<HTMLElement>(".plx-lock");
  if (lock) {
    const label = t(prefs.locked ? "plp.unlock" : "plp.lock");
    lock.title = label;
    lock.setAttribute("aria-label", label);
    lock.setAttribute("aria-pressed", String(prefs.locked));
  }
  const range = el.querySelector<HTMLInputElement>(".plx-alpha");
  if (range) range.value = String(Math.round(prefs.opacity * 100));
  const value = el.querySelector<HTMLElement>(".plx-alpha-val");
  if (value) value.textContent = `${Math.round(prefs.opacity * 100)}%`;
  // الشريط يعرض الاختيار المعلّق إن وُجد، وزرّ التطبيق رمادي حتى يتغيّر
  const shown = pending ?? prefs.scale;
  const size = el.querySelector<HTMLInputElement>(".plx-scale");
  if (size) size.value = String(Math.round(shown * 100));
  const sizeVal = el.querySelector<HTMLElement>(".plx-scale-val");
  if (sizeVal) sizeVal.textContent = `${Math.round(shown * 100)}%`;
  const applyBtn = el.querySelector<HTMLButtonElement>(".plx-scale-apply");
  if (applyBtn) {
    const dirty = pending !== null && Math.abs(pending - prefs.scale) >= 0.005;
    const label = t(dirty ? "plp.size.apply" : "plp.size.applied");
    applyBtn.disabled = !dirty;
    applyBtn.classList.toggle("on", dirty);
    applyBtn.title = label;
    applyBtn.setAttribute("aria-label", label);
  }
  const quality = el.querySelector<HTMLSelectElement>(".plx-vq");
  if (quality) quality.value = String(viewHeight());
}

/** ربط درج الإعدادات + زر القفل + حقول النافذة + مقبض الريسايز. */
export function installChrome(el: HTMLElement, onChange: () => void): void {
  applyChrome(el);
  // الترس يفتح نافذة الإعدادات **المنفصلة** (كان درجاً يحجز 372px من عرض
  // نافذة المشغّل فتتغيّر أبعادها ويختلّ هامش الحافة — طلب المالك 2026-11-26)
  const gear = el.querySelector<HTMLElement>(".plx-settings");
  gear?.addEventListener("click", (e) => {
    e.stopPropagation();
    void toggleSettingsWindow();
  });

  const alpha = el.querySelector<HTMLInputElement>(".plx-alpha");
  alpha?.addEventListener("input", () => setOpacity(Number(alpha.value) / 100));

  el.querySelector<HTMLElement>(".plx-lock")?.addEventListener("click", (e) => {
    e.stopPropagation();
    prefs.locked = !prefs.locked;
    save();
    applyChrome(el);
  });

  // جودة العرض (لا التحميل): تُطبَّق من المقطع الأونلاين التالي، وملء الشاشة يرفعها
  const quality = el.querySelector<HTMLSelectElement>(".plx-vq");
  quality?.addEventListener("change", () => {
    const h = Number(quality.value) as ViewHeight;
    if ((VIEW_HEIGHTS as readonly number[]).includes(h)) setViewHeight(h);
  });

  // المقاس: شريط في الدرج + زر تطبيق — السحب لا يغيّر حجم المشغّل مباشرةً
  // (كان يهتزّ أثناء السحب)، بل يعلّم الاختيار ويُزرّ التطبيق حتى يُضغط (طلب المالك).
  const size = el.querySelector<HTMLInputElement>(".plx-scale");
  size?.addEventListener("input", () => setPendingScale(Number(size.value) / 100));
  el.querySelector<HTMLButtonElement>(".plx-scale-apply")?.addEventListener("click", (e) => {
    e.stopPropagation();
    commitScale();
    onChange();
  });
}
