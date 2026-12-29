/**
 * DownUltra — رسم **دور واحد** من أدوار الطيف (باس · وسط · عالٍ) بنمطه الخاص.
 *
 * كل دور يُرسم بمساره ولونه وسُمكه وموضعه هو: قناع القطاع يحدّد أين يظهر
 * (الملحوم)، أو تغطية الباس (المرتّب)، و`relation` يحوّل سعته إلى نسبة من
 * مرجع قمته **بلا سقف**. المساحة الحرة تُقسم بينها بحصص ثابتة: الباس يبلغ
 * حافة اللوحة نفسها (لا جدار دائري يقطع قممه)، والوسط ثم العالي بنسب أقل.
 *
 * الأنماط تعمل لكل دور على حِدة في التخطيطين: `bars` أعمدة شعاعية، `line`
 * كفاف، `filled-wave` كفاف بتعبئة متلاشية نحو الداخل.
 */
import { angleAt, clamp, relation, rgba, softPeak } from "./disc-geom";
import type { DiscPrefs, LayerName } from "./disc-prefs";

export type RoleRefs = Record<LayerName, number>;

/** دالّة قناع: 0 خارج قطاع الدور و1 في وسطه. */
export type MaskOf = (theta: number) => number;

/**
 * حساسية كل دور عند الرسم: نسبة استجابة الدور من المساحة الحرة. الباس 100%
 * فيبلغ حافة اللوحة بلا سقف، والوسط 62%، والعالي 40% — التمايز في الحساسية
 * نفسها لا في سقف يقصّ القمم، فلا تتساطح أي موجة على جدار.
 */
export const SENS: Record<LayerName, number> = { bass: 1, mid: 0.62, high: 0.4 };

/** مخازن مؤقّتة (≤ 320 نقطة) كي لا يُخصّص الرسم كل إطار. */
const CAP = 512;
const SX = new Float32Array(CAP);
const SY = new Float32Array(CAP);
const SR = new Float32Array(CAP);
const SA = new Float32Array(CAP);
const SM = new Float32Array(CAP);
const ON = new Uint8Array(CAP);

/**
 * نسبة الدور الحيّة: سعته من مرجع قمته، مضروبة في **حساسيته** (باس 1 ·
 * وسط 0.62 · عالٍ 0.4). لا قصّ ولا سقف: القمم العابرة تتجاوز مرجعها في كل
 * دور، والفرق بين الأدوار يأتي من الحساسية وحدها.
 */
export function relOf(role: LayerName, amp: number, ref: number): number {
  return relation(amp, ref) * SENS[role];
}

/** مرجع قمة الدور: يلحق القمة بسرعة ويهبط ببطء، فالعابرون يتجاوزون الحصّة. */
export function holdRef(refs: RoleRefs, role: LayerName, peak: number): void {
  const target = Math.max(0.06, peak);
  refs[role] += (target - refs[role]) * (target > refs[role] ? 0.4 : 0.008);
}

/** تشغيلات النقاط المتصلة (تتعامل مع الالتفاف حول 360°). */
function runsOf(count: number): number[][] {
  let cut = -1;
  for (let i = 0; i < count; i += 1) {
    if (!ON[i]) {
      cut = i;
      break;
    }
  }
  if (cut === -1) {
    const all: number[] = [];
    for (let i = 0; i < count; i += 1) all.push(i);
    return [all];
  }
  const out: number[][] = [];
  let run: number[] | null = null;
  for (let k = 0; k < count; k += 1) {
    const i = (cut + k) % count;
    if (ON[i]) {
      if (!run) run = [];
      run.push(i);
    } else if (run) {
      out.push(run);
      run = null;
    }
  }
  if (run) out.push(run);
  return out;
}

export function drawRole(
  ctx: CanvasRenderingContext2D,
  role: LayerName,
  cx: number,
  cy: number,
  layerR: number,
  room: number,
  n: number,
  bins: Float32Array,
  p: DiscPrefs,
  active: boolean,
  refs: RoleRefs,
  maskOf: MaskOf,
  /** هل يحدّث مرجع القمة؟ (المسار الملحوم يحدّثه للأدوار الثلاثة مرة واحدة) */
  hold = true,
  /** نسبة مضاعف الدور الحيّ: تُحجّم الرسم لأن التطبيع يلغي الزيادة قبله. */
  gain = 1,
): void {
  const l = p.layers[role];
  const count = Math.min(n, CAP);
  const tier = Math.max(6, room);
  const sharp = role === "bass" ? clamp(p.bassSharpness, 1, 3) : role === "mid" ? 1 : 0.94;

  let peak = 0;
  for (let i = 0; i < count; i += 1) {
    const m = maskOf(angleAt(i, count));
    const amp = active ? softPeak(bins[i]) ** sharp : 0;
    SM[i] = m;
    SA[i] = amp;
    // المرجع من نقاط الدور المرئية وحدها (mask > 0.5) كي تبلغ قمته حصّتها كاملة
    if (m > 0.5 && amp > peak) peak = amp;
  }
  if (hold) holdRef(refs, role, peak);

  for (let i = 0; i < count; i += 1) {
    const theta = angleAt(i, count);
    const rel = SM[i] > 0.01 ? relOf(role, SA[i], refs[role]) * SM[i] * gain : 0;
    // سقف فيزيائي عند حرف اللوحة فقط (لا جدار داخلي): الرسم لا يُقطع أبداً
    const r = Math.min(layerR + 1.5 + rel * tier, layerR + room);
    SX[i] = cx + Math.cos(theta) * r;
    SY[i] = cy + Math.sin(theta) * r;
    SR[i] = r;
    ON[i] = SM[i] > 0.14 ? 1 : 0;
  }

  // ── أعمدة شعاعية: كل دور بأعمدته وطوله النسبي ──
  if (l.style === "bars") {
    const step = Math.max(1, Math.round(count / clamp(p.barCount, 24, 160)));
    const wide =
      role === "bass"
        ? clamp(Math.max(3.4, l.width * 1.25), 3, 7)
        : clamp(Math.max(1.6, l.width), 1.6, 5.5);
    ctx.lineCap = "butt";
    for (let i = 0; i < count; i += step) {
      if (SM[i] < 0.28) continue;
      const outer = SR[i];
      if (outer <= layerR + 3.2) continue;
      const theta = angleAt(i, count);
      const c = Math.cos(theta);
      const s = Math.sin(theta);
      const long = outer - layerR > tier * 0.24;
      ctx.beginPath();
      ctx.moveTo(cx + c * (layerR + 1), cy + s * (layerR + 1));
      ctx.lineTo(cx + c * outer, cy + s * outer);
      ctx.lineWidth = wide;
      ctx.strokeStyle = rgba(l.color, (role === "bass" ? 0.95 : 0.8) * clamp(SM[i] * 1.4, 0.3, 1));
      ctx.shadowBlur = role === "bass" && long ? 14 : role === "mid" && long ? 7 : 0;
      ctx.shadowColor = rgba(l.color, 0.55);
      ctx.stroke();
    }
    ctx.shadowBlur = 0;
    return;
  }

  const tension = role === "bass" ? 0.8 : role === "mid" ? 0.62 : 0.45;

  /** مسار ناعم عبر نقاط التشغيل، ويُغلق عبر القاعدة للتعبئة. */
  const path = (idxs: number[], close: boolean): void => {
    const first = idxs[0];
    const last = idxs[idxs.length - 1];
    ctx.beginPath();
    ctx.moveTo(SX[first], SY[first]);
    for (let k = 1; k < idxs.length; k += 1) {
      const a = idxs[k - 1];
      const b = idxs[k];
      const mx = (SX[a] + SX[b]) * 0.5;
      const my = (SY[a] + SY[b]) * 0.5;
      ctx.quadraticCurveTo(
        SX[a] * tension + mx * (1 - tension),
        SY[a] * tension + my * (1 - tension),
        mx,
        my,
      );
      if (k === idxs.length - 1) ctx.lineTo(SX[b], SY[b]);
    }
    if (close) {
      ctx.arc(cx, cy, Math.max(1, layerR), angleAt(last, count), angleAt(first, count), true);
      ctx.closePath();
    }
  };

  for (const run of runsOf(count)) {
    if (run.length < 2) continue;
    let maxR = layerR;
    for (const i of run) if (SR[i] > maxR) maxR = SR[i];

    if (l.style === "filled-wave") {
      path(run, true);
      const grad = ctx.createRadialGradient(cx, cy, layerR, cx, cy, Math.max(layerR + 6, maxR));
      grad.addColorStop(0, rgba(l.color, 0.03));
      grad.addColorStop(0.5, rgba(l.color, 0.2));
      grad.addColorStop(1, rgba(l.color, 0.46));
      ctx.fillStyle = grad;
      ctx.shadowBlur = 0;
      ctx.fill();
    }

    path(run, false);
    ctx.lineWidth = role === "bass" ? Math.max(2.4, l.width * 1.15) : l.width;
    ctx.lineJoin = role === "bass" ? "miter" : "round";
    ctx.miterLimit = 10;
    ctx.lineCap = "round";
    ctx.shadowBlur = role === "bass" ? 16 : role === "mid" ? 8 : 4;
    ctx.shadowColor = rgba(l.color, role === "bass" ? 0.7 : 0.45);
    ctx.strokeStyle = role === "high" ? rgba(l.color, 0.82) : l.color;
    ctx.stroke();
  }
  ctx.shadowBlur = 0;
}
