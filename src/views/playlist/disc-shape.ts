/**
 * DownUltra — أشكال حلقة الطيف (منقولة من النموذج المرجعي).
 *
 * **الملحومة:** مسار واحد مغلق حول القرص مبنيّ من ٣٢٠ نقطة، تُعبّأ بتدرّج
 * قطاعي واحد (ألوان الطبقات تتلاشى عند حدود القطاعات) مع قناع إشعاعي يجعل
 * الحشو شفافاً عند القاعدة، ثم كفاف واحد متّصل بتدرّج قطاعي وتوهّج.
 * الأعمدة (نمط bars) تُرسم داخل الكفاف وحده.
 *
 * **المرتّبة:** كل طبقة حلقة مستقلّة بنمطها (أعمدة/خط/موجة ممتلئة) على
 * إزاحتها، مع توهّج يزيد عند القمم.
 */
import { POINTS, angleAt, clamp, geometry, softPeak, smoothstep, weights, type Geometry, type Role } from "./disc-geom";
import type { DiscPrefs, LayerName } from "./disc-prefs";
import type { DiscBands } from "./disc-bands";

export type Pt = { x: number; y: number; r: number; theta: number };
export type FillLayer = { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D };

export function rgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16) || 0;
  const g = parseInt(clean.slice(2, 4), 16) || 0;
  const b = parseInt(clean.slice(4, 6), 16) || 0;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** تدرّج قطاعي بألوان الأدوار الثلاثة حول القطاعات، بحدود متلاشية. */
export function sectorGradient(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  g: Geometry,
  colors: { top: string; flanks: string; bottom: string },
  alpha: number,
): CanvasGradient | string {
  if (typeof ctx.createConicGradient !== "function") return rgba(colors.flanks, alpha);
  const twoPi = Math.PI * 2;
  const grad = ctx.createConicGradient(g.topCenter, cx, cy);
  const blend = g.blend;
  const b1 = g.b1;
  const b2 = g.b2;
  const raw: Array<[number, string]> = [
    [0, rgba(colors.top, alpha)],
    [(b1 - blend) / twoPi, rgba(colors.top, alpha)],
    [(b1 + blend) / twoPi, rgba(colors.flanks, alpha)],
    [(b2 - blend) / twoPi, rgba(colors.flanks, alpha)],
    [(b2 + blend) / twoPi, rgba(colors.bottom, alpha)],
    [1 - (b2 + blend) / twoPi, rgba(colors.bottom, alpha)],
    [1 - (b2 - blend) / twoPi, rgba(colors.flanks, alpha)],
    [1 - (b1 + blend) / twoPi, rgba(colors.flanks, alpha)],
    [1 - (b1 - blend) / twoPi, rgba(colors.top, alpha)],
    [1, rgba(colors.top, alpha)],
  ];
  let prev = -1;
  for (const [pos, col] of raw) {
    const safe = clamp(pos, Math.max(0, prev + 0.0005), 1);
    prev = safe;
    grad.addColorStop(safe, col);
  }
  return grad;
}

function roleColor(p: DiscPrefs, role: Role): string {
  return p.layers[role].enabled ? p.layers[role].color : "#52525b";
}

/** الحلقة الملحومة: تعبئة قطاعية + قناع إشعاعي + أعمدة + كفاف واحد. */
export function weldedRing(
  ctx: CanvasRenderingContext2D,
  fill: FillLayer,
  cx: number,
  cy: number,
  base: number,
  edge: number,
  bands: DiscBands,
  p: DiscPrefs,
  active: boolean,
): void {
  const g = geometry(p);
  // المساحة المتاحة فعلاً لا 24px كحد أدنى: الأقمار الصغيرة (حلقة البطاقة
  // 76px ⇒ edge 30) كانت تتجاوز لوحتها فيُقصّ الرسم مستقيماً عند موجة الباس
  // العالية. الحدّ الأدنى 4px يبقى للحركة فقط.
  const room = Math.max(4, edge - base);
  const pts: Pt[] = [];
  let maxR = base + 4;
  let peakAmp = 0;

  for (let i = 0; i < POINTS; i += 1) {
    const theta = angleAt(i, POINTS);
    const w = weights(theta, g);
    const ampBass = p.layers.bass.enabled ? Math.pow(active ? softPeak(bands.bass[i]) : 0.008, 1.02) : 0;
    const ampMid = p.layers.mid.enabled ? Math.pow(active ? softPeak(bands.mid[i]) : 0.008, 1.04) : 0;
    const ampHigh = p.layers.high.enabled ? Math.pow(active ? softPeak(bands.high[i]) : 0.008, 1.08) : 0;

    // تدرّج ارتفاع واضح: باس (1.0) > وسط (0.58) > عالي (0.32)
    const disp = w.wBass * ampBass + w.wMid * (ampMid * 0.58) + w.wHigh * (ampHigh * 0.32);
    if (disp > peakAmp) peakAmp = disp;
    const r = base + 2 + disp * room;
    if (r > maxR) maxR = r;
    pts.push({ x: cx + Math.cos(theta) * r, y: cy + Math.sin(theta) * r, r, theta });
  }

  const colors = {
    top: roleColor(p, g.roles.top),
    flanks: roleColor(p, g.roles.flanks),
    bottom: roleColor(p, g.roles.bottom),
  };

  const outerPath = (target: CanvasRenderingContext2D): void => {
    target.beginPath();
    target.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i += 1) target.lineTo(pts[i].x, pts[i].y);
    target.closePath();
  };

  const anyFilled = (["bass", "mid", "high"] as LayerName[]).some(
    (r) => p.layers[r].enabled && p.layers[r].style === "filled-wave",
  );

  if (anyFilled) {
    const f = fill.ctx;
    f.save();
    f.setTransform(1, 0, 0, 1, 0, 0);
    f.clearRect(0, 0, fill.canvas.width, fill.canvas.height);
    f.restore();

    f.save();
    outerPath(f);
    f.arc(cx, cy, base, 0, Math.PI * 2, true);
    f.fillStyle = sectorGradient(f, cx, cy, g, colors, 0.62);
    f.fill("evenodd");

    f.globalCompositeOperation = "destination-in";
    const mask = f.createRadialGradient(cx, cy, base, cx, cy, Math.max(base + 8, maxR));
    mask.addColorStop(0, "rgba(0,0,0,0.06)");
    mask.addColorStop(0.5, "rgba(0,0,0,0.48)");
    mask.addColorStop(1, "rgba(0,0,0,0.95)");
    f.fillStyle = mask;
    f.beginPath();
    f.arc(cx, cy, maxR + 6, 0, Math.PI * 2);
    f.fill();
    f.restore();

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(fill.canvas, 0, 0);
    ctx.restore();
  }

  // أعمدة الطبقات في نمط bars: داخل الكفاف فقط
  const step = Math.max(2, Math.round(POINTS / clamp(p.barCount, 32, 160)));
  for (let i = 0; i < POINTS; i += step) {
    const pt = pts[i];
    const w = weights(pt.theta, g);
    let role: Role = "mid";
    let weight = w.wMid;
    if (w.wBass >= w.wMid && w.wBass >= w.wHigh) {
      role = "bass";
      weight = w.wBass;
    } else if (w.wHigh >= w.wMid && w.wHigh >= w.wBass) {
      role = "high";
      weight = w.wHigh;
    }
    const layer = p.layers[role];
    if (!layer.enabled || layer.style !== "bars" || weight < 0.25) continue;
    const outer = Math.max(base + 2, pt.r - 3);
    if (outer <= base + 3) continue;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(pt.theta) * (base + 1), cy + Math.sin(pt.theta) * (base + 1));
    ctx.lineTo(cx + Math.cos(pt.theta) * outer, cy + Math.sin(pt.theta) * outer);
    ctx.lineWidth = Math.min(layer.width, 3.5);
    ctx.lineCap = "butt";
    ctx.strokeStyle = rgba(layer.color, 0.7 * weight);
    ctx.shadowBlur = 0;
    ctx.stroke();
  }

  // كفاف واحد مغلق ٣٦٠° — خط واحد ملحوم
  ctx.save();
  outerPath(ctx);
  ctx.lineWidth = Math.max(2.1, p.layers.bass.width || 2.5);
  ctx.lineJoin = "miter";
  ctx.miterLimit = 10;
  ctx.lineCap = "butt";
  ctx.shadowBlur = peakAmp > 0.14 ? 14 : 4;
  ctx.shadowColor = rgba(p.layers.bass.color, 0.55);
  ctx.strokeStyle = sectorGradient(ctx, cx, cy, g, colors, 0.98);
  ctx.stroke();
  ctx.restore();
}

/** طبقة مستقلّة في التخطيط المرتّب (أعمدة · خط · موجة ممتلئة). */
export function layeredRing(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  base: number,
  edge: number,
  bands: DiscBands,
  p: DiscPrefs,
  active: boolean,
): void {
  const n = bands.count;
  const order: LayerName[] = ["high", "mid", "bass"];
  const reach: Record<LayerName, number> = { high: 0.34, mid: 0.6, bass: 1 };
  const fills: Record<LayerName, number> = { high: 0.12, mid: 0.18, bass: 0.26 };

  for (const style of ["filled-wave", "bars", "line"] as const) {
    for (const role of order) {
      const layer = p.layers[role];
      if (!layer.enabled || layer.style !== style) continue;
      const radius = base + (layer.offset || 0);
      const room = Math.max(4, edge - radius);
      const maxLen = room * reach[role];
      const bins = bands[role];

      if (layer.style === "bars") {
        const sharp = role === "bass" ? 1.18 : role === "mid" ? 1 : 0.9;
        for (let i = 0; i < n; i += 1) {
          const theta = angleAt(i, n);
          const amp = active ? softPeak(bins[i]) : 0.008;
          const shaped = Math.pow(amp, sharp);
          const len = 2 + shaped * maxLen;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(theta) * radius, cy + Math.sin(theta) * radius);
          ctx.lineTo(cx + Math.cos(theta) * (radius + len), cy + Math.sin(theta) * (radius + len));
          ctx.lineWidth = role === "bass" ? Math.max(layer.width, 3.5) : layer.width;
          ctx.lineCap = "butt";
          ctx.shadowBlur = role === "bass" && shaped > 0.18 ? 16 : role === "mid" && shaped > 0.28 ? 8 : 0;
          ctx.shadowColor = rgba(layer.color, role === "bass" ? 0.6 : 0.35);
          ctx.strokeStyle = role === "high" ? rgba(layer.color, 0.78) : layer.color;
          ctx.stroke();
        }
        continue;
      }

      const pts: Array<{ x: number; y: number }> = [];
      let peak = 0;
      let maxR = radius;
      const sharp = role === "bass" ? 1.06 : role === "mid" ? 1 : 0.94;

      for (let i = 0; i < n; i += 1) {
        const amp = active ? softPeak(bins[i]) : 0.005;
        const shaped = Math.pow(amp, sharp);
        if (shaped > peak) peak = shaped;
        const r = radius + 1.5 + shaped * maxLen;
        if (r > maxR) maxR = r;
        const theta = angleAt(i, n);
        pts.push({ x: cx + Math.cos(theta) * r, y: cy + Math.sin(theta) * r });
      }
      if (pts.length < 3) continue;

      const tierPath = (): void => {
        ctx.beginPath();
        const fmx = (pts[pts.length - 1].x + pts[0].x) * 0.5;
        const fmy = (pts[pts.length - 1].y + pts[0].y) * 0.5;
        ctx.moveTo(fmx, fmy);
        const tension = role === "bass" ? 0.8 : role === "mid" ? 0.65 : 0.5;
        for (let i = 0; i < pts.length; i += 1) {
          const next = pts[(i + 1) % pts.length];
          const midX = (pts[i].x + next.x) * 0.5;
          const midY = (pts[i].y + next.y) * 0.5;
          ctx.quadraticCurveTo(pts[i].x * tension + midX * (1 - tension), pts[i].y * tension + midY * (1 - tension), midX, midY);
        }
        ctx.closePath();
      };

      if (layer.style === "filled-wave") {
        tierPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2, true);
        const grad = ctx.createRadialGradient(cx, cy, radius, cx, cy, Math.max(radius + 4, maxR));
        grad.addColorStop(0, rgba(layer.color, 0.03));
        grad.addColorStop(0.55, rgba(layer.color, fills[role] * 0.85));
        grad.addColorStop(1, rgba(layer.color, Math.min(0.65, fills[role] * 1.65)));
        ctx.fillStyle = grad;
        ctx.shadowBlur = 0;
        ctx.fill("evenodd");
      }

      tierPath();
      ctx.lineWidth = layer.width;
      ctx.lineJoin = role === "bass" ? "miter" : "round";
      ctx.miterLimit = role === "bass" ? 10 : 4;
      ctx.shadowBlur = role === "bass" && peak > 0.16 ? 16 : role === "mid" && peak > 0.24 ? 8 : 0;
      ctx.shadowColor = rgba(layer.color, role === "bass" ? 0.65 : 0.35);
      ctx.strokeStyle = role === "high" ? rgba(layer.color, 0.78) : layer.color;
      ctx.stroke();
      ctx.shadowBlur = 0;
    }
  }
}

/** موجة زمنية رفيعة حول حافة القرص (اختيارية). */
export function edgeWave(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  base: number,
  wave: Uint8Array,
  level: number,
  color: string,
): void {
  const step = Math.max(1, Math.floor(wave.length / 128));
  const total = Math.floor(wave.length / step);
  const r0 = base - 8;
  ctx.beginPath();
  ctx.shadowBlur = 0;
  for (let i = 0; i <= total; i += 1) {
    const v = (wave[Math.min(wave.length - 1, i * step)] - 128) / 128;
    const theta = angleAt(i, total);
    const r = r0 + v * 12;
    const x = cx + Math.cos(theta) * r;
    const y = cy + Math.sin(theta) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.strokeStyle = rgba(color, 0.3 + level * 0.2);
  ctx.lineWidth = 1.25;
  ctx.stroke();
}

/** خطوة ناعمة بين حدّين — تُستخدم في قناع الباس داخل الرسم أيضاً. */
export { smoothstep };
