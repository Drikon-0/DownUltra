/**
 * DownUltra — حلقة الطيف حول القرص (منقولة من النموذج المرجعي).
 *
 * حساب واحد لكل إطار: قاعدة نصف القطر من حجم المسرح + نبضة الكيك، ثم إما
 * المسار الملحوم الواحد (`weldedRing`) أو الطبقات المستقلّة (`layeredRing`)،
 * ثم الدائرة المرجعية وموجة الحافة الاختيارية.
 */
import { clamp } from "./disc-geom";
import { discTuning } from "./disc-prefs";
import { edgeWave, layeredRing, weldedRing, type FillLayer } from "./disc-shape";
import type { DiscBands } from "./disc-bands";

export type Ring = {
  paint(
    width: number,
    height: number,
    bands: DiscBands,
    active: boolean,
    dt: number,
    wave?: Uint8Array | null,
    /** نصف قطر القرص (px): الحلقة تبدأ من حافّته. بلا تمريره تُقدَّر 18% من
     *  الجانب — صحيح للبطاقة الصغيرة، وخاطئ في ملء الشاشة حيث القرص 62%. */
    innerBase?: number,
  ): void;
};

export function createRing(canvas: HTMLCanvasElement): Ring | null {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const fillCanvas = document.createElement("canvas");
  const fillCtx = fillCanvas.getContext("2d");
  if (!fillCtx) return null;
  const fill: FillLayer = { canvas: fillCanvas, ctx: fillCtx };

  const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));

  return {
    paint(width, height, bands, active, _dt, wave, innerBase) {
      const w = Math.max(1, Math.floor(width));
      const h = Math.max(1, Math.floor(height));
      const pw = Math.round(w * dpr);
      const ph = Math.round(h * dpr);
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw;
        canvas.height = ph;
        fillCanvas.width = pw;
        fillCanvas.height = ph;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      fillCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const p = discTuning();
      const cx = w / 2;
      const cy = h / 2;
      const side = Math.min(w, h);
      const level = active ? bands.pulse : 0;
      // القاعدة = حافة القرص نفسها: في ملء الشاشة القرص 62% من الجانب، فكانت
      // القاعدة 18% **داخله** فتظهر أطراف الموجة وحدها كأجنحة منفصلة عن القرص.
      const inner = Math.min(side / 2 - 10, innerBase && innerBase > 0 ? innerBase : side * 0.18);
      const base = inner + level * side * 0.009 * p.kickPulse;
      const edge = Math.max(base + 12, side / 2 - 8);

      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, base, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255,255,255,${p.ringLayout === "complementary" ? 0.18 : 0.22})`;
      ctx.lineWidth = 1;
      ctx.shadowBlur = 0;
      ctx.stroke();
      ctx.restore();

      if (p.ringLayout === "complementary") weldedRing(ctx, fill, cx, cy, base, edge, bands, p, active);
      else layeredRing(ctx, cx, cy, base, edge, bands, p, active);

      if (p.showInnerWave && wave && wave.length > 4) {
        edgeWave(ctx, cx, cy, base, wave, clamp(level, 0, 1), p.layers.bass.color);
      }
      ctx.shadowBlur = 0;
    },
  };
}
