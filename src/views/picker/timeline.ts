/**
 * DownUltra — حساب نافذة العرض على شريط القصّ (زوم) والحدود والقياسات.
 * فُصل عن `trim.ts` بحدود الأسطر (PLAN §9 — حركة بلا سلوك): نفس الحساب،
 * والرسم/الأحداث في `trim.ts`.
 * ⚠️ موديور نقّي: لا يمسّ DOM — يستورده لوح القصّ فقط.
 */

/** طول النافذة المعروضة بالثواني (مقياس «كم ثانية في عرض الشريط»). */
export interface Win {
  from: number;
  to: number;
}

/** أقل نافذة زوم (ثوانٍ) — كافية لضبط بدقة عُشر الثانية. */
export const MIN_SPAN = 1;
/**
 * أقل طول مقطع مسموح (ثوانٍ) — طلب المالك 2026-11-11 (ثم رفعه إلى 10 «ليكون آمنًا»):
 * قياس حيّ على ‎DWrryTx0pPg‎: ‎ffmpeg -c copy‎ يبدأ من إطار المفتاح (‎≈2.17‎ ث قبل
 * المطلوب) فالطلب 1ث ← 3.17ث · 2ث ← 4.17ث · 5ث ← 7.17ث · 10ث ← 12.17ث.
 * عند 10 ثوانٍ تبقى الزيادة ‎≈22%‎ من المقطع (مقابل ‎≈43%‎ عند 5) فيبقى الملف
 * مقطعاً حقيقياً لا ما قبل البداية المطلوبة.
 */
export const MIN_CLIP = 10;
/** معامل كل عتبة عجلة: ‎1.35‎ = تقريب سلس لا يتخطّى الهدف. */
export const ZOOM_STEP = 1.35;

/** نافذة العرض الحالية — ‎null‎ = كامل المدة (مشتركة بين إعادات الرسم). */
let view: Win | null = null;
/** مدة الشريط الذي تنتمي إليه النافذة (تغيير المدة يُصفّر الزوم). */
let viewDur = 0;

/** مزامنة النافذة مع مدة المقطع الحالي: مدة جديدة = نطاق كامل. */
export function syncDuration(dur: number): void {
  if (Math.abs(viewDur - dur) > 0.01) {
    view = null;
    viewDur = dur;
  }
}

/** مدة الشريط المرسوم الآن (لتأجيل جلب مصغّرات النافذة بعد الزوم). */
export function viewDuration(): number {
  return viewDur;
}

/** رجوع للنطاق الكامل (نقرة مزدوجة · فيديو آخر). */
export function resetWindow(dur = 0): void {
  view = null;
  viewDur = dur;
}

/** هل العرض مكبّر الآن (نافذة أضيق من المدة)؟ */
export function isZoomed(): boolean {
  return view !== null;
}

/** حدود العرض الحالية بالثواني (النافذة المكبّرة أو كامل المدة). */
export function bounds(dur: number): Win {
  if (view && dur > 0) {
    const from = Math.max(0, Math.min(dur, view.from));
    const to = Math.min(dur, Math.max(from + 0.05, view.to));
    return { from, to };
  }
  return { from: 0, to: dur > 0 ? dur : 0 };
}

/** طول النافذة المعروضة بالثواني. */
export function spanOf(dur: number): number {
  const b = bounds(dur);
  return b.to - b.from;
}

/** ضبط النافذة مع الحصر؛ النافذة الكاملة = ‎null‎ (لا زوم). */
export function setView(from: number, to: number, dur: number): void {
  const lo = Math.max(0, Math.min(from, to));
  const hi = Math.min(dur, Math.max(from, to));
  viewDur = dur;
  // نافذة تغطّي المدة كلها — ولو بفارق كسر ثانية من حساب التبعيد — هي «بلا زوم»
  const coversAll = hi - lo >= dur - 0.05 || (lo <= 0.02 && hi >= dur - 0.02);
  view = coversAll ? null : { from: lo, to: hi };
}

/** نسبة موضع زمن على الشريط (0..100%) داخل النافذة المعروضة. */
export function pctOf(time: number, dur: number): string {
  const b = bounds(dur);
  const span = b.to - b.from;
  if (!(span > 0)) return "0%";
  const p = ((time - b.from) / span) * 100;
  return `${Math.max(0, Math.min(100, p)).toFixed(2)}%`;
}

/** الزمن المقابل لنسبة موضع على الشريط (عكس ‎pctOf‎). */
export function timeAt(ratio: number, dur: number): number {
  const b = bounds(dur);
  return b.from + Math.max(0, Math.min(1, ratio)) * (b.to - b.from);
}

/** فهرس المصغّر المقابل لزمن داخل النافذة (للمعاينة العائمة). */
export function frameAt(time: number, dur: number, count: number): number {
  const b = bounds(dur);
  const span = b.to - b.from;
  if (!(span > 0)) return 0;
  return Math.min(count - 1, Math.max(0, Math.floor(((time - b.from) / span) * count)));
}

/** تسمية الزوم في الشريط: ‎1×‎ للعرض الكامل، وعدد الأضعاف بعد التقريب. */
export function zoomLabel(dur: number): string {
  const span = spanOf(dur);
  if (!(dur > 0) || !(span > 0) || !view) return "1×";
  return `${(dur / span).toFixed(1)}×`;
}

/** دقة الضبط تتبع الزوم: نافذة ضيّقة = عُشر الثانية، واسعة = ثانية. */
export function snap(time: number, span: number): number {
  const step = span >= 120 ? 1 : span >= 20 ? 0.5 : 0.1;
  return Math.round(time / step) * step;
}

/**
 * حدّ تحريك النافذة (قرار المالك 2026-11-05): القصّة **ملتحمة** بالتايم لاين —
 * زمنها المطلق لا يتغيّر بالتحريك، وأطرافها لا تتغيّر إلا بسحب مقبض. والتحريك
 * يتوقّف لحظة أن تلمس حافة منها حافّة العرض: لا تخرج القصّة من الشاشة كاملة،
 * لكن يمكن دفع العرض لرؤية ما قبلها أو بعدها (فيمدّ المستخدم طرفه).
 */
export function clampFrom(
  from: number,
  span: number,
  dur: number,
  cut: { start: number; end: number } | null,
): number {
  const maxFrom = Math.max(0, dur - span);
  if (!cut || !(cut.end > cut.start)) {
    return Math.max(0, Math.min(maxFrom, from));
  }
  // أبعد تقدّم: القصّة على حافّة اليمين · أبعد تأخّر: القصّة على حافّة اليسار
  const a = cut.start - span;
  const b = cut.end;
  const lo = Math.max(0, Math.min(a, b));
  const hi = Math.max(lo, Math.min(maxFrom, Math.max(a, b)));
  return Math.max(lo, Math.min(hi, from));
}
