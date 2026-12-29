/**
 * DownUltra — مكعّب النيون: بديل ثلاثي الأبعاد لحلقة الطيف في مسرح المشغّل،
 * بكانفس 2D وحده (بلا WebGL ولا حزمة إضافية). مكعّب ٣×٣×٣ بشبكة خلايا مضيئة،
 * يلفّ حول محوريه بسرعة `cubeRotation`، وينبض ويتوهّج من مظروف الباس؛ لون كل
 * وجه من لون دوره (باس/وسط/عالٍ) في `disc-prefs.ts`، فتغيير الألوان في الدرج
 * يُرى هنا فوراً. عند السكون يتوقف اللفّ ويعود الحجم إلى ١ بلا طفرات.
 */
import type { DiscBands } from "./disc-bands";
import { clamp, rgba, type Role } from "./disc-geom";
import { discTuning } from "./disc-prefs";

type V3 = { x: number; y: number; z: number };
type Face = { axis: 0 | 1 | 2; sign: 1 | -1; role: Role };

/** الأوجه الستة وأدوارها: الجانبان الأمامي/الخلفي باس، الجانبان وسط، الأعلى/الأسفل عالٍ. */
const FACES: readonly Face[] = [
  { axis: 2, sign: 1, role: "bass" },
  { axis: 2, sign: -1, role: "bass" },
  { axis: 0, sign: 1, role: "mid" },
  { axis: 0, sign: -1, role: "high" },
  { axis: 1, sign: 1, role: "high" },
  { axis: 1, sign: -1, role: "mid" },
];

/** ٣ خلايا لكل ضلع (مكعّب روبيك) ونصف ضلع = ١ وحدة في فضاء النموذج. */
const CELLS = 3;
const HALF = 1;
const CELL = (HALF * 2) / CELLS;
/** فجوة الخلايا الداخلية: تجعل الشبكة تُقرأ خطوطاً لا قرصاً مصمتاً. */
const INSET = 0.045;
/** بعد الكاميرا: أكبر من حجم المكعّب فلا يتشوّه المنظور ولا ينقلب. */
const CAM = 4.6;

const fract = (v: number): number => v - Math.floor(v);
const clamp01 = (v: number): number => clamp(v, 0, 1);

/** نجوم الخلفية ثابتة بحساب بذري — لا عشوائية كل إطار. */
const STARS = Array.from({ length: 46 }, (_, i) => ({
  x: fract(Math.sin((i + 1) * 12.9898) * 43758.5453),
  y: fract(Math.sin((i + 2) * 78.233) * 12345.6789),
  r: 0.5 + fract(Math.sin((i + 3) * 4.567) * 987.6) * 1.4,
  phase: fract(Math.sin((i + 4) * 9.31) * 5555.55) * Math.PI * 2,
}));

type Projected = { x: number; y: number; z: number };

function rotate(v: V3, cy: number, sy: number, cp: number, sp: number): V3 {
  const x = v.x * cy + v.z * sy;
  const z0 = -v.x * sy + v.z * cy;
  return { x, y: v.y * cp - z0 * sp, z: v.y * sp + z0 * cp };
}

function project(v: V3, w: number, h: number, scale: number): Projected {
  const k = CAM / Math.max(1, CAM - v.z);
  return { x: w / 2 + v.x * scale * k, y: h / 2 - v.y * scale * k, z: v.z };
}

/** زوايا خلية واحدة من وجه: أربع نقاط في فضاء النموذج. */
function cellQuad(face: Face, iu: number, iv: number): V3[] {
  const u = (iu - 1) * CELL;
  const v = (iv - 1) * CELL;
  const half = CELL / 2 - INSET;
  const corners: ReadonlyArray<readonly [number, number]> = [
    [-half, -half],
    [half, -half],
    [half, half],
    [-half, half],
  ];
  return corners.map(([du, dv]) => {
    const a = u + du;
    const b = v + dv;
    if (face.axis === 0) return { x: face.sign * HALF, y: a, z: b };
    if (face.axis === 1) return { x: a, y: face.sign * HALF, z: b };
    return { x: a, y: b, z: face.sign * HALF };
  });
}

/** متوسط النطاق عبر عدد محدود من العينات (لا نمرّ على ٣٢٠ نقطة كل إطار). */
function energy(arr: Float32Array, n: number): number {
  if (n <= 0) return 0;
  const step = Math.max(1, Math.floor(n / 24));
  let sum = 0;
  let count = 0;
  for (let i = 0; i < n; i += step) {
    sum += arr[i];
    count += 1;
  }
  return clamp(sum / Math.max(1, count), 0, 1.4);
}

export type Cube = {
  paint(
    width: number,
    height: number,
    bands: DiscBands,
    active: boolean,
    dt: number,
  ): void;
};

export function createCube(canvas: HTMLCanvasElement): Cube | null {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let yaw = -0.62;
  let pitch = -0.42;
  let velocity = 0;
  let twinkle = 0;

  const paint = (width: number, height: number, bands: DiscBands, active: boolean, dt: number): void => {
    if (width < 8 || height < 8) return;
    const pw = Math.round(width * dpr);
    const ph = Math.round(height * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const tune = discTuning();
    const glow = Math.max(0, tune.cubeGlow);
    const split = clamp(tune.cubeSplit, 0, 1);
    const n = bands.count;
    const bass = energy(bands.bass, n);
    const mid = energy(bands.mid, n);
    const high = energy(bands.high, n);
    const pulse = active ? Math.min(1.4, bands.pulse) : 0;
    // عمق النبض من إعداد المكعّب نفسه (`cubeZoom`)، لا من زوم القرص
    const zoom = reduced ? 1 : 1 + pulse * Math.max(0, tune.cubeZoom) * 2;

    // لون كل دور من الدرج (الطبقة المطفأة تبقى رمادية باهتة)
    const color = (role: Role): string => {
      const layer = tune.layers[role];
      return layer.enabled ? layer.color : "#52525b";
    };
    const colors: Record<Role, string> = {
      bass: color("bass"),
      mid: color("mid"),
      high: color("high"),
    };
    const live: Record<Role, number> = { bass, mid, high };

    // ١) هالة خلفية من الباس: عمق بصري قبل المكعّب
    const radius = Math.min(width, height) * 0.44;
    const halo = ctx.createRadialGradient(width / 2, height / 2, 0, width / 2, height / 2, radius);
    const haloAlpha = active ? 0.06 + clamp01(bass) * 0.2 : 0.03;
    halo.addColorStop(0, rgba(colors.bass, haloAlpha));
    halo.addColorStop(1, rgba(colors.bass, 0));
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, width, height);

    // ٢) نجوم خلفية تلمع مع العالي (خفيفة: ٤٦ نقطة)
    twinkle += dt * (active ? 1.6 : 0.6);
    if (tune.cubeStars) {
      for (const star of STARS) {
        const a = 0.1 + 0.28 * (0.5 + 0.5 * Math.sin(twinkle + star.phase)) * (0.35 + clamp01(high) * 0.9);
        ctx.fillStyle = `rgba(226,232,240,${a.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(star.x * width, star.y * height, star.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // ٣) الدوران: مقدار `cubeRotation` (نفس مقدار النموذج) بلا لفّ عند السكون
    const target = active && !reduced ? Math.min(1.4, tune.cubeRotation) * 2.2 : 0;
    velocity += (target - velocity) * Math.min(1, dt * 3.2);
    yaw += velocity * dt;
    pitch = -0.42 + (reduced ? 0 : Math.sin(yaw * 1.3) * 0.05);

    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const scale = Math.min(width, height) * 0.225 * zoom * tune.cubeScale;

    const toScreen = (v: V3): Projected => project(rotate(v, cy, sy, cp, sp), width, height, scale);

    // ٤) هيكل خارجي خفيف أكبر قليلاً: قراءة المكعّب قبل خلاياه
    const corners: V3[] = [];
    for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) corners.push({ x, y, z });
    const edges: ReadonlyArray<readonly [number, number]> = [
      [0, 1], [0, 2], [0, 4], [1, 3], [1, 5], [2, 3],
      [2, 6], [3, 7], [4, 5], [4, 6], [5, 7], [6, 7],
    ];
    const cubePts = corners.map(toScreen);
    const edgeLine = (pts: Projected[], a: number, b: number): void => {
      ctx.beginPath();
      ctx.moveTo(pts[a].x, pts[a].y);
      ctx.lineTo(pts[b].x, pts[b].y);
      ctx.stroke();
    };
    if (tune.cubeHalo) {
      const ghost = 1.14;
      const ghostPts = corners.map((c) => toScreen({ x: c.x * ghost, y: c.y * ghost, z: c.z * ghost }));
      ctx.strokeStyle = rgba(colors.mid, 0.14);
      ctx.lineWidth = 1;
      ctx.shadowBlur = 0;
      for (const [a, b] of edges) edgeLine(ghostPts, a, b);
    }

    // ٥) الأوجه المرئية فقط، مرتّبة من الأبعد للأقرب
    const visible: Array<{ face: Face; z: number }> = [];
    for (const face of FACES) {
      const normal = rotate(
        face.axis === 0 ? { x: face.sign, y: 0, z: 0 } : face.axis === 1 ? { x: 0, y: face.sign, z: 0 } : { x: 0, y: 0, z: face.sign },
        cy,
        sy,
        cp,
        sp,
      );
      if (normal.z <= 0.02) continue;
      const center = rotate(
        face.axis === 0 ? { x: face.sign * HALF, y: 0, z: 0 } : face.axis === 1 ? { x: 0, y: face.sign * HALF, z: 0 } : { x: 0, y: 0, z: face.sign * HALF },
        cy,
        sy,
        cp,
        sp,
      );
      visible.push({ face, z: center.z });
    }
    visible.sort((a, b) => a.z - b.z);

    visible.forEach((item, faceIndex) => {
      const band = bands[item.face.role];
      const faceEnergy = live[item.face.role];
      const faceColor = colors[item.face.role];
      const depth = clamp01((item.z + 1.4) / 2.8);
      for (let iu = 0; iu < CELLS; iu += 1) {
        for (let iv = 0; iv < CELLS; iv += 1) {
          const index = (iu * CELLS + iv + faceIndex * 4) % Math.max(1, n);
          const e = clamp01(band[index] ?? 0);
          const fill = 0.03 + e * 0.15 + faceEnergy * 0.05;
          const stroke = 0.26 + e * 0.62 + depth * 0.1;
          const quad = cellQuad(item.face, iu, iv).map(toScreen);
          ctx.beginPath();
          ctx.moveTo(quad[0].x, quad[0].y);
          for (let k = 1; k < quad.length; k += 1) ctx.lineTo(quad[k].x, quad[k].y);
          ctx.closePath();
          ctx.fillStyle = rgba(faceColor, Math.min(0.4, fill));
          ctx.fill();
          ctx.lineWidth = 0.8 + e * 1.1;
          ctx.strokeStyle = rgba(faceColor, Math.min(1, stroke));
          ctx.shadowBlur = e > 0.08 ? (5 + e * 16) * glow : 0;
          ctx.shadowColor = rgba(faceColor, 0.55);
          ctx.stroke();
        }
      }
    });

    // ٦) انفصال لوني على إطار المكعّب مع الضربة (`cubeSplit`)
    const burst = active ? Math.min(1.2, pulse * split) : 0;
    if (burst > 0.01) {
      const shift = burst * 3.2;
      const alpha = Math.min(0.55, burst * 0.5);
      ctx.shadowBlur = 0;
      ctx.lineWidth = 1.1;
      for (const [dx, color] of [[shift, "#ff2442"], [-shift, "#00e5ff"]] as const) {
        ctx.save();
        ctx.translate(dx, -dx * 0.6);
        ctx.strokeStyle = rgba(color, alpha);
        for (const [a, b] of edges) edgeLine(cubePts, a, b);
        ctx.restore();
      }
    }
    ctx.shadowBlur = 0;
  };

  return { paint };
}
