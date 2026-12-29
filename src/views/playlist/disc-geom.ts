/**
 * DownUltra — هندسة حلقة الطيف: توزيع أدوار الطبقات على القطاعات (أعلى ·
 * جانبان · أسفل)، أوزان كل دور عند زاوية، وقناع الباس في التخطيط المرتّب
 * (قوس أعلى/جانبان/كامل + عدد الأقواس والفجوة). كل القيم من `disc-prefs.ts`
 * فالإعدادات تُرى في الرسم فوراً.
 */
import type { BassCoverage, DiscPrefs } from "./disc-prefs";

/** نقاط الحلقة الملحومة (320 كما في نسخة المالك). */
export const POINTS = 320;
const TWO = Math.PI * 2;
const DEG = Math.PI / 180;

export type Role = "bass" | "mid" | "high";

export const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));

/** قمة ناعمة: تتجاوز 0.52 بانحناء tanh بدل القصّ. */
export const softPeak = (x: number): number =>
  x <= 0.52 ? Math.max(0, x) : 0.52 + 0.44 * Math.tanh((x - 0.52) / 0.52);

/**
 * سعة نسبية إلى مرجع قمة الدور: قمة الدور = 1، وما دونها بنسبته الحقيقية،
 * مع بوابة صغيرة تُخفي الدبدبات. **لا سقف**: العابر الأقوى من المرجع يتجاوز
 * 1 فيبلغ حافة اللوحة، ولا تتسطّح القمم على دائرة واحدة أبداً.
 */
export const relation = (amp: number, ref: number): number => {
  const rel = Math.max(0, amp) / Math.max(0.06, ref);
  const gated = Math.max(0, (rel - 0.04) / 0.96);
  return Math.pow(gated, 0.5);
};

export function smoothstep(e0: number, e1: number, x: number): number {
  if (e1 <= e0) return x >= e0 ? 1 : 0;
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** #rrggbb → rgba(a). */
export function rgba(hex: string, alpha: number): string {
  const h = hex.replace("#", "");
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

export type Geometry = {
  topCenter: number;
  b1: number;
  b2: number;
  blend: number;
  roles: { top: Role; flanks: Role; bottom: Role };
};

export type Weights = {
  wBass: number;
  wMid: number;
  wHigh: number;
  uBass: number;
  uMid: number;
  uHigh: number;
};

/** توزيع الأدوار حسب ترتيب القطاعات المختار. */
export function roleMap(order: DiscPrefs["sectorOrder"]): Geometry["roles"] {
  if (order === "bass-mid-high") return { top: "bass", flanks: "mid", bottom: "high" };
  if (order === "mid-bass-high") return { top: "mid", flanks: "bass", bottom: "high" };
  return { top: "high", flanks: "bass", bottom: "mid" };
}

/** أقواس القطاعات: القمة ثم الجانبان ثم الأسفل، مع تدوير القطاع. */
export function geometry(p: DiscPrefs): Geometry {
  const topCenter = -Math.PI / 2 + p.bassRotation * DEG;
  const b1 = clamp((p.topSectorSpan * Math.PI) / 360, 0.28, 1.15);
  const flank = clamp((p.bassArcSpan * Math.PI) / 360, 0.32, Math.PI - b1 - 0.28);
  const b2 = Math.min(Math.PI - 0.24, b1 + flank);
  const maxBlend = Math.min(b1 * 0.45, (b2 - b1) * 0.45, (Math.PI - b2) * 0.45);
  const blend = Math.max(0.025, clamp(p.sectorBlend * DEG, 0, maxBlend));
  return { topCenter, b1, b2, blend, roles: roleMap(p.sectorOrder) };
}

/** أوزان القطاعات ونسب الموضع داخل كل دور عند زاوية. */
export function weights(theta: number, g: Geometry): Weights {
  const rel = Math.atan2(Math.sin(theta - g.topCenter), Math.cos(theta - g.topCenter));
  const abs = Math.abs(rel);
  const s1 = smoothstep(g.b1 - g.blend, g.b1 + g.blend, abs);
  const s2 = smoothstep(g.b2 - g.blend, g.b2 + g.blend, abs);
  const wTop = 1 - s1;
  const wFlanks = s1 * (1 - s2);
  const wBottom = s2;
  const uTop = clamp(abs / Math.max(0.15, g.b1), 0, 1);
  const uFlanks = clamp((abs - g.b1) / Math.max(0.15, g.b2 - g.b1), 0, 1);
  const uBottom = clamp((Math.PI - abs) / Math.max(0.2, Math.PI - g.b2), 0, 1);
  let wBass = 0;
  let wMid = 0;
  let wHigh = 0;
  let uBass = 0;
  let uMid = 0;
  let uHigh = 0;
  const assign = (role: Role, w: number, u: number): void => {
    if (role === "bass") {
      wBass = w;
      uBass = u;
    } else if (role === "mid") {
      wMid = w;
      uMid = u;
    } else {
      wHigh = w;
      uHigh = u;
    }
  };
  assign(g.roles.top, wTop, uTop);
  assign(g.roles.flanks, wFlanks, uFlanks);
  assign(g.roles.bottom, wBottom, uBottom);
  return { wBass, wMid, wHigh, uBass, uMid, uHigh };
}

/** قناع الباس للتخطيط المرتّب: كامل · قوس أعلى · جانبان · قوس منقوص الوسط. */
export function bassMask(theta: number, p: DiscPrefs): number {
  const coverage: BassCoverage = p.bassCoverage;
  if (coverage === "full") return 1;
  const topCenter = -Math.PI / 2 + p.bassRotation * DEG;
  const rel = Math.atan2(Math.sin(theta - topCenter), Math.cos(theta - topCenter));
  const abs = Math.abs(rel);
  const spanHalf = clamp((p.bassArcSpan * Math.PI) / 360, 0.28, Math.PI * 0.94);

  if (coverage === "upper-split") {
    const gapHalf = spanHalf * clamp(p.bassSplitGap, 0, 0.82) * 0.58;
    const arcSpan = Math.max(0.2, spanHalf - gapHalf);
    if (abs < gapHalf || abs > gapHalf + arcSpan) return 0;
    const u = (abs - gapHalf) / arcSpan;
    const edge = smoothstep(0, 0.14, u) * (1 - smoothstep(0.86, 1, u));
    // أقواس متعددة: ٢ = قوس لكل جانب (الشكل الافتراضي)
    const side = Math.max(1, Math.round(p.bassLobeCount / 2));
    if (side <= 1) return edge;
    // قطع أعمق بين الأقواس: عدد الأقواس يُرى فعلاً لا كخدوش رقيقة
    const notch = Math.abs(Math.sin(u * Math.PI * side));
    return edge * smoothstep(0.12, 0.48, notch);
  }

  if (coverage === "top-arc") {
    if (abs > spanHalf) return 0;
    const u = abs / Math.max(0.15, spanHalf);
    return 1 - smoothstep(0.82, 1, u);
  }

  const fromSide = Math.abs(abs - Math.PI / 2);
  const halfArc = Math.min(Math.PI * 0.45, spanHalf * 0.55);
  if (fromSide > halfArc) return 0;
  return 1 - smoothstep(0.75, 1, fromSide / Math.max(0.15, halfArc));
}

/** زاوية النقطة i من أصل أعلى الدائرة. */
export const angleAt = (i: number, n: number): number => (i / n) * TWO - Math.PI / 2;
