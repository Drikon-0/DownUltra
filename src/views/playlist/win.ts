/**
 * DownUltra — هندسة نافذة المشغّل: حجمها يتبع البطاقة، والحدّ السفلي يبقى
 * ثابتاً عند فتح نافذة الفيديو (فتنزلق نافذة الفيديو لأعلى وتبقى البطاقة
 * مكانها، بدل أن تهبط النافذة كلها للأسفل)، والموضع محصور داخل مساحة عمل
 * الشاشة (بلا شريط المهام) فلا يمكن إخراجها عنها بالسحب.
 * ⚠️ لا منطق تشغيل هنا: DOM + نافذة Tauri فقط.
 */
import {
  currentMonitor,
  getCurrentWindow,
  type Window as TauriWindow,
} from "@tauri-apps/api/window";
import { LogicalPosition, LogicalSize } from "@tauri-apps/api/dpi";
import { getScale, setScale } from "./chrome";

/**
 * هامش واحد لكل الجهات: النافذة تبقى على نفس المسافة من الحافة اليمنى
 * والسفلى واليسرى والعليا — لا فراغ أكبر في جهة (كان التموضع الأولي 24
 * والقصّ 6، فيبدو الفراغ اليمين بعيداً عن السفلي).
 */
const MARGIN = 12;
/** انتظار توقّف السحب قبل إعادة النافذة للداخل (لا نقاتل مؤشّر المستخدم). */
const CLAMP_DELAY = 140;
/** سكون الحركة المطلوب قبل اعتبار تغيّر الحجم ريسايز مستخدم لا أثرَ سحب. */
const MOVE_QUIET = 400;
/** مسافة «قريبة من الحافة»: أدنى من ذلك تُلصق النافذة على الهامش MARGIN.
 *  كانت 160 فكانت النافذة تُخطف إلى الحافة من مسافة بعيدة (قفزة مرئية عند
 *  السحب قرب أي حافة). العتبة الآن مساوية على الحافات الأربع وصغيرة: لا
 *  التصاق إلا عند لمس الحافة فعلاً. */
const SNAP = 32;

interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** آخر حجم أُرسل للنافذة (لا نكرّره مع كل رسم). */
let lastSize = "";
/** ملء الشاشة: الحجم يتبع النظام لا البطاقة. */
let fitPaused = false;
let fitting = false;
let pending = false;
let placed = false;
let clampTimer: number | null = null;
/** آخر حجم فرضناه بأنفسنا — تمييزاً له عن ريسايز المستخدم. */
let expected = { w: 0, h: 0 };
/** وقت آخر `setSize` فرضناه: أحداث الريسايز بعده ليست سحب مستخدم. */
let ownSizeAt = 0;
/** المستخدم يسحب حافة النافذة الآن: لا نقاتله ولا نُعيد النافذة لحجم البطاقة. */
let userResize = false;
let resizeTimer: number | null = null;
/** تخفيف القياس أثناء السحب: قياس واحد كل ~70ms يكفي للحاق بالحافة. */
let resizeAt = 0;
/** وقت آخر حركة سحب: تغيّر الحجم بعده أثرُ سحب لا ريسايز يد. */
let movedAt = 0;
let settleTimer: number | null = null;

/** نافذة Tauri الحالية — null في معاينة المتصفح. */
function win(): TauriWindow | null {
  try {
    return getCurrentWindow();
  } catch {
    return null;
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** مساحة عمل الشاشة الحالية بوحدات منطقية (تستثني شريط المهام). */
async function workArea(): Promise<Area | null> {
  try {
    const mon = await currentMonitor();
    if (!mon) return null;
    const sf = mon.scaleFactor;
    return {
      x: mon.workArea.position.x / sf,
      y: mon.workArea.position.y / sf,
      w: mon.workArea.size.width / sf,
      h: mon.workArea.size.height / sf,
    };
  } catch {
    return null;
  }
}

/** حافة واحدة: قريب منها → على الهامش، بعيد عنها → مكان المستخدم (مقصوصاً). */
function snap(start: number, size: number, lo: number, hi: number): number {
  const far = Math.max(lo + MARGIN, hi - size - MARGIN);
  if (start - lo <= SNAP) return lo + MARGIN;
  if (hi - (start + size) <= SNAP) return far;
  return clamp(start, lo + MARGIN, far);
}

/**
 * هوامش الحافات: النافذة القريبة من حافة تُلصق عليها بمسافة MARGIN واحدة
 * (لا فراغ أكبر في جهة)، والبعيدة عن الحافتين تبقى حيث تركها المستخدم.
 * تُستدعى بعد كل مزامنة حجم وبعد كل سحب — فيُصلَح أي فراغ قديم متبقٍّ من
 * تموضع سابق أوسع، بدل أن يبقى ثابتاً إلى الأبد.
 */
function dock(
  x: number,
  y: number,
  width: number,
  height: number,
  area: Area | null,
): { x: number; y: number } {
  if (!area) return { x, y };
  return {
    x: snap(x, width, area.x, area.x + area.w),
    y: snap(y, height, area.y, area.y + area.h),
  };
}

/** حجم النافذة = حجم البطاقة، مع تثبيت الحدّ السفلي عند تغيّر الارتفاع. */
async function applyFit(): Promise<void> {
  // أثناء سحب المستخدم للحافة لا نُصدر أحجاماً: كل setSize هنا كان يُعيد
  // النافذة لحجم البطاقة فتتملّص من يده (سبب «الريسايز يغلتش ولا يستقر»).
  if (fitPaused || userResize) return;
  const w = win();
  const box = document.querySelector<HTMLElement>(".plx");
  if (!w || !box || box.hidden) return;
  // المقياس يكبّر البطاقة بصرياً (transform) بلا تغيير أبعاد تخطيطها،
  // فحجم النافذة = أبعاد التخطيط × المقياس وإلا قُصَّ المحتوى المكبَّر.
  const designW = box.offsetWidth;
  const designH = box.offsetHeight;
  let width = Math.ceil(designW * getScale());
  let height = Math.ceil(designH * getScale());
  if (width < 80 || height < 80) return;

  const area = await workArea();
  // سقف الشاشة: فتح درج الإعدادات (أو المسرح) يوسّع البطاقة 372px؛ عند نافذة
  // كبيرة كان ذلك يُكبّر النافذة خارج الشاشة فيقع الدرج خارجها ولا يظهر.
  // نصغّر المقياس ليتّسع المحتوى داخل مساحة العمل بدل نافذة خارج الشاشة.
  if (area && designW > 0 && designH > 0) {
    const maxW = area.w - MARGIN * 2;
    const maxH = area.h - MARGIN * 2;
    if (width > maxW || height > maxH) {
      setScale(Math.min(maxW / designW, maxH / designH));
      width = Math.ceil(designW * getScale());
      height = Math.ceil(designH * getScale());
    }
  }

  // النافذة = البطاقة × المقياس **دائماً**: لا يبقى لها مقاس أكبر من المحتوى.
  // (فرع «مقاس المستخدم» كان يحفظ عرضاً زائداً بعد أي سحب أفقي للحافة، فيبدو
  // فراغاً ثابتاً على اليمين — 64px في لقطة المالك — لا علاقة له بالهامش.)
  const key = `${width}x${height}`;
  const changed = key !== lastSize;
  // الموضع ملك المستخدم: لا نلمسه إن لم يتغيّر الحجم. (كانت المراجعة الدورية
  // كل 500ms تُعيد تموضع النافذة وسط السحب فتقفز من يده — «الغليتش» عند
  // الحافة. الهوامش تُطبَّق الآن عند تغيّر الحجم، وبعد سكون السحب، وعند أول
  // ظهور فقط.)
  if (!changed) return;
  lastSize = key;
  expected = { w: width, h: height };
  try {
    const sf = await w.scaleFactor();
    const before = await w.outerSize();
    const at = await w.outerPosition();
    const bx = at.x / sf;
    const by = at.y / sf;
    const bw = before.width / sf;
    const bh = before.height / sf;
    ownSizeAt = performance.now();
    await w.setSize(new LogicalSize(width, height));
    // المقاس الحقيقي بعد الضبط (قد يضيف النظام بكسلاً أو أكثر) هو أساس
    // المحاذاة: بحساب المقاس المطلوب وحده كان الهامش الأيمن/السفلي يزيد
    // بمقدار الفرق فتبدو النافذة مدفوعة بعيداً عن حافتها.
    const after = await w.outerSize();
    const aw = after.width / sf;
    const ah = after.height / sf;
    // الحدّان السفلي والأيمن ثابتان (البطاقة ملتصقة بزاوية الساعة: المقاس
    // الجديد يمتدّ فوقها ويسارها) ثم يُطبَّق هامش الحافة على الموضع الناتج.
    const pos = dock(bx + bw - aw, by + bh - ah, aw, ah, area);
    if (Math.round(pos.x) !== Math.round(bx) || Math.round(pos.y) !== Math.round(by)) {
      ownSizeAt = performance.now();
      await w.setPosition(new LogicalPosition(Math.round(pos.x), Math.round(pos.y)));
    }
  } catch {
    lastSize = "";
  }
}

/** إيقاف/استئناف مزامنة الحجم (أثناء ملء الشاشة). */
export function pauseFit(on: boolean): void {
  fitPaused = on;
  if (!on) lastSize = "";
}

/** مزامنة الحجم (تُستدعى من الرسم ومن ResizeObserver). */
export function fitWindow(): void {
  // سحب الحافة ملك المستخدم: لا مزامنة تتنازعه أثناءه
  if (userResize) return;
  if (fitting) {
    pending = true;
    return;
  }
  fitting = true;
  void (async () => {
    try {
      do {
        pending = false;
        await applyFit();
      } while (pending);
    } finally {
      fitting = false;
    }
  })();
}

/** إعادة النافذة إلى مساحة العمل (بعد سحبها خارج الشاشة أو فوق شريط المهام). */
async function clampIntoView(): Promise<void> {
  const w = win();
  if (!w) return;
  try {
    // ملء الشاشة يملك الحجم والموضع: لا نقاتله
    if (await w.isFullscreen()) return;
    const area = await workArea();
    if (!area) return;
    const sf = await w.scaleFactor();
    const at = await w.outerPosition();
    const size = await w.outerSize();
    const pos = dock(at.x / sf, at.y / sf, size.width / sf, size.height / sf, area);
    if (Math.round(pos.x) === Math.round(at.x / sf) && Math.round(pos.y) === Math.round(at.y / sf)) {
      return;
    }
    // حركتنا ليست سحب مستخدم: لا تُجمّد تبنّي الريسايز ولا تُعيد جدولة القصّ
    ownSizeAt = performance.now();
    await w.setPosition(new LogicalPosition(Math.round(pos.x), Math.round(pos.y)));
  } catch {
    /* النافذة دُمِّرت */
  }
}

/**
 * ريسايز المستخدم: نتبنّى الحجم الجديد ونشتقّ منه مقياس الواجهة، فيكبر
 * المشغّل كلّه (القرص/المكعّب والخطوط) مع الشبّاك بدل أن يعود لحجمه.
 */
async function adoptUserSize(): Promise<void> {
  if (fitPaused) return;
  const w = win();
  const box = document.querySelector<HTMLElement>(".plx");
  if (!w || !box || box.hidden) return;
  try {
    if (await w.isFullscreen()) return;
    const sf = await w.scaleFactor();
    const size = await w.outerSize();
    const width = size.width / sf;
    const height = size.height / sf;
    // حجم فرضناه بأنفسنا (فتح/نافذة فيديو) — ليس ريسايز مستخدم
    if (Math.abs(width - expected.w) <= 2 && Math.abs(height - expected.h) <= 2) return;
    const designW = box.offsetWidth;
    const designH = box.offsetHeight;
    if (designW < 80 || designH < 80) return;
    // توسيع ⇒ النسبة الأكبر (فتكبر الجهة الأخرى معه)، تصغير ⇒ الأصغر.
    // وبعدها `applyFit` يُطابق النافذة مع المحتوى × المقياس في الجهتين، فلا
    // يبقى فراغ على أي حافة أياً كان اتجاه السحب.
    const bigger = width > expected.w || height > expected.h;
    expected = { w: width, h: height };
    setScale(
      bigger
        ? Math.max(width / designW, height / designH)
        : Math.min(width / designW, height / designH),
    );
  } catch {
    /* النافذة دُمِّرت */
  }
}

/** علامة السحب على البطاقة: تُوقف انتقال transform في CSS فلا يتخلّف المحتوى. */
function markResize(on: boolean): void {
  const box = document.querySelector<HTMLElement>(".plx");
  if (!box) return;
  if (on) box.dataset.rsz = "1";
  else delete box.dataset.rsz;
}

/**
 * بعد سحب ينتهي بمقاس غير مقاس البطاقة (التقاط ويندوز للحافة، انتقال لشاشة
 * بمقياس DPI مختلف، أو التصاق): يُعاد الحجم من المقياس المحفوظ بعد سكون
 * الحركة — بدل تبنّيه فيتغيّر «زوم» الواجهة عند السحب إلى الأطراف.
 */
function scheduleSettle(): void {
  if (settleTimer !== null) clearTimeout(settleTimer);
  settleTimer = window.setTimeout(() => {
    settleTimer = null;
    if (performance.now() - movedAt < MOVE_QUIET) {
      scheduleSettle();
      return;
    }
    // المقياس نفسه محفوظ من أي ريسايز سابق، فإعادة القياس تُعيد مقاس المستخدم
    lastSize = "";
    fitWindow();
  }, MOVE_QUIET);
}

/**
 * سحب المستخدم حافة النافذة: المقياس يتبع الحافة تباعاً (كل ~70ms يكفي للحاق)،
 * وبعد توقّف السحب 220ms يُثبَّت المقاس النهائي وتعود المزامنة العادية.
 */
function followResize(): void {
  userResize = true;
  markResize(true);
  const now = performance.now();
  if (now - resizeAt >= 70) {
    resizeAt = now;
    void adoptUserSize();
  }
  if (resizeTimer !== null) clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    resizeTimer = null;
    void (async () => {
      await adoptUserSize();
      userResize = false;
      markResize(false);
      fitWindow();
    })();
  }, 220);
}

/** مراقبة السحب والحجم: بعد توقّف الحركة تُعاد النافذة داخل الحدود. */
export async function watchBounds(): Promise<void> {
  const w = win();
  if (!w) return;
  try {
    await w.onMoved(() => {
      // حركة فرضناها بأنفسنا (مزامنة الحجم) ليست سحب مستخدم: لا تُجمّد تبنّي الريسايز
      if (performance.now() - ownSizeAt > 300) movedAt = performance.now();
      if (clampTimer !== null) clearTimeout(clampTimer);
      clampTimer = window.setTimeout(() => {
        clampTimer = null;
        void clampIntoView();
      }, CLAMP_DELAY);
    });
    await w.onResized(() => {
      // حجماً فرضناه بأنفسنا (فتح الدرج/المسرح) ليس اختيار المستخدم
      if (performance.now() - ownSizeAt < 260) return;
      // تغيّر حجم أثناء السحب (أو بعده مباشرة) ليس سحب حافة: التقاط ويندوز
      // للحافة أو تغيّر DPI يغيّر المقاس فيبدو كأن السحب يطبّق زوماً آخر.
      if (performance.now() - movedAt < MOVE_QUIET) {
        scheduleSettle();
        return;
      }
      followResize();
    });
  } catch {
    /* معاينة المتصفح بلا نافذة */
  }
  // شريط المقاس في الدرج يعيد ربط النافذة بالبطاقة (خروج من مقاس المستخدم)
  window.addEventListener("plx:fit", () => {
    lastSize = "";
    fitWindow();
  });
}

/** أول ظهور: أسفل-يمين مساحة العمل (جنب الساعة) ثم يبقى حيث تركه المستخدم. */
export async function placeFirst(): Promise<void> {
  if (placed) return;
  const w = win();
  if (!w) return;
  placed = true;
  try {
    const area = await workArea();
    const sf = await w.scaleFactor();
    const size = await w.outerSize();
    if (!area) return;
    // المقاس الحقيقي = مقاس البطاقة × المقياس (المقاس المقروء من النافذة قبل
    // مزامنتها قد يكون مقاس الإنشاء 800×600 فيُبعد النافذة عن الحافة اليمنى)
    const box = document.querySelector<HTMLElement>(".plx");
    const designW = box?.offsetWidth ?? 0;
    const designH = box?.offsetHeight ?? 0;
    const wantW = designW > 80 ? Math.ceil(designW * getScale()) : size.width / sf;
    const wantH = designH > 80 ? Math.ceil(designH * getScale()) : size.height / sf;
    let cw = wantW;
    let ch = wantH;
    if (designW > 80 && designH > 80) {
      // نضبط المقاس أولاً ثم نقيسه فعلاً: التموضع بمقاس تقديري يترك فرق
      // المقاسين فراغاً في الحافة اليمنى/السفلى.
      await w.setSize(new LogicalSize(wantW, wantH));
      const real = await w.outerSize();
      cw = real.width / sf;
      ch = real.height / sf;
      ownSizeAt = performance.now();
      // المقاس صار مضبوطاً: لا يعيده `fitWindow` بعده ولا يُتَّهم كريسايز مستخدم
      expected = { w: Math.ceil(cw), h: Math.ceil(ch) };
      lastSize = `${wantW}x${wantH}`;
    }
    // على الحافتين تماماً ثم يُطبَّق الهامش (فلا يبقى فراغ من مقاس قديم)
    const pos = dock(area.x + area.w - cw, area.y + area.h - ch, cw, ch, area);
    await w.setPosition(new LogicalPosition(Math.round(pos.x), Math.round(pos.y)));
  } catch {
    placed = false;
  }
}
