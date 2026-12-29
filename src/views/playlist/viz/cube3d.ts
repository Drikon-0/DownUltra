/**
 * DownUltra — مكعّب النيون ثلاثي الأبعاد: الواجهة التي يرسمها المسرح كل إطار.
 *
 * منقول من النموذج المرجعي (`NeonCubeCanvas`) بميكانيزماته الكاملة: لفّ
 * المكعّب مع النبض، دوران طبقات كاملة مع ضربات النطاقات، تفتّح المكعّبات
 * وتوهّج النواة، هالة ونجوم، انفصال لوني، أوجه نيون أو غلاف المقطع، وعدّادات
 * النطاقات الأربعة. الأرقام والمعادلات كما في المرجع.
 */
import { buildCubeScene, STICKER_ENTRIES, type CubeScene } from "./cube-scene";
import { applyCubieMapping, refreshThumb } from "./cube-media";
import { createSpectrum } from "./analysis";
import { createTurns, maybeTurn, stepTurn } from "./turns";
import { discTuning } from "../disc-prefs";

export type CubePainter = {
  paint: (
    width: number,
    height: number,
    playing: boolean,
    dt: number,
    analyser: AnalyserNode | null,
    poster: string | null,
    title: string,
  ) => void;
  dispose: () => void;
};

const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));

/**
 * ثلاث حالات توهّج **ثابتة** بدل سلسلة `filter` تُبنى بقيم كسرية كل إطار.
 * فلتر CSS على كانفس يُعاد رستره لكل سلسلة جديدة، فكتابته 60 مرة/ث بقيم
 * مختلفة كانت تُنشئ نسخة raster بحجم الكانفس في كل إطار وتتراكم بلا سقف
 * (نموّ ~2.6 م.ب/ثانية في مشغّل المالك). الحالة تتغيّر مع الضربة فقط،
 * فعدد النسخ محصور في ثلاث.
 */
const GLOW: readonly string[] = [
  "drop-shadow(0 0 14px rgba(0,240,255,0.28))",
  "drop-shadow(0 0 14px rgba(0,240,255,0.34)) drop-shadow(3px 0 0 rgba(255,0,120,0.22)) drop-shadow(-3px 0 0 rgba(0,245,255,0.22))",
  "drop-shadow(0 0 18px rgba(0,240,255,0.40)) drop-shadow(7px 0 0 rgba(255,0,120,0.32)) drop-shadow(-7px 0 0 rgba(0,245,255,0.32))",
];

type Meters = {
  bass: HTMLElement | null;
  mids: HTMLElement | null;
  highs: HTMLElement | null;
  energy: HTMLElement | null;
  vals: HTMLElement[];
};

function meterRefs(host: HTMLElement | null): Meters {
  const at = (k: string): HTMLElement | null => host?.querySelector<HTMLElement>(`[data-band="${k}"]`) ?? null;
  return {
    bass: at("bass"),
    mids: at("mids"),
    highs: at("highs"),
    energy: at("energy"),
    vals: host ? Array.from(host.querySelectorAll<HTMLElement>("[data-val]")) : [],
  };
}

function setBar(el: HTMLElement | null, value: number): void {
  if (el) el.style.width = `${Math.min(100, value * 100).toFixed(1)}%`;
}

function setVal(el: HTMLElement | null, value: number): void {
  if (el) el.textContent = value.toFixed(2);
}

export function createCube3D(
  canvas: HTMLCanvasElement,
  metersHost: HTMLElement | null,
  ratio: number,
): CubePainter | null {
  const scene: CubeScene | null = buildCubeScene(canvas, "", ratio);
  if (!scene) return null;

  const spectrum = createSpectrum();
  const turns = createTurns();
  const meters = meterRefs(metersHost);

  let elapsed = 0;
  let disposed = false;
  let scale = 0.95;
  let mapping: string | null = null;
  let lastW = 0;
  let lastH = 0;
  /** آخر حالة توهّج كُتبت في CSS (‎-1‎ = لم تُضبط بعد). */
  let glowStep = -1;

  const live = (): boolean => !disposed;

  const paintFaceMode = (
    mode: "neon" | "thumbnail",
    s: { mids: number; energy: number; beat: number; highs: number },
    glow: number,
  ): void => {
    if (mode === "thumbnail") {
      const emit = clamp((0.68 + s.mids * 0.34 + s.energy * 0.24) * glow, 0.28, 1.55);
      const tex = scene.thumb.texture;
      for (const [key] of STICKER_ENTRIES) {
        const mat = scene.stickers[key];
        if (mat.map !== tex) {
          mat.color.setHex(0x2a2a35);
          mat.emissive.setHex(0xffffff);
          mat.map = tex;
          mat.emissiveMap = tex;
          mat.roughness = 0.72;
          mat.needsUpdate = true;
        }
        mat.emissiveIntensity = emit;
      }
      if (!s.beat) {
        tex.center.set(0.5, 0.5);
        tex.repeat.set(1, 1);
        tex.offset.set(0, 0);
      } else {
        const zoom = clamp(1 - s.beat * 0.12, 0.78, 1);
        tex.center.set(0.5, 0.5);
        tex.repeat.set(zoom, zoom);
        tex.offset.set(Math.sin(elapsed * 2.5) * s.highs * 0.025, Math.cos(elapsed * 2.1) * s.mids * 0.02);
      }
      return;
    }

    const emit = clamp((0.76 + s.mids * 0.45 + s.energy * 0.28) * glow, 0.25, 1.9);
    for (const [key, hex] of STICKER_ENTRIES) {
      const mat = scene.stickers[key];
      if (mat.map !== null) {
        mat.color.setHex(hex).multiplyScalar(0.22);
        mat.emissive.setHex(hex);
        mat.map = null;
        mat.emissiveMap = null;
        mat.roughness = 0.94;
        mat.needsUpdate = true;
      }
      mat.emissiveIntensity = key === "top" ? emit * 0.88 : emit;
    }
  };

  const paint: CubePainter["paint"] = (width, height, playing, dt, analyser, poster, title) => {
    if (disposed) return;
    const p = discTuning();
    elapsed += dt;

    if (width !== lastW || height !== lastH) {
      lastW = width;
      lastH = height;
      scene.resize(width, height);
    }

    if (mapping !== p.cubeTextureMapping) {
      mapping = p.cubeTextureMapping;
      applyCubieMapping(scene.pieces, p.cubeTextureMapping);
    }
    if (p.cubeFaceMode === "thumbnail") {
      refreshThumb(scene.thumb, poster ?? "", title, scene.aniso, live);
    }

    // لا تجميد تبعاً لـ«تقليل الحركة» في ويندوز (انظر `discstage.ts`):
    // كان المكعّب يبقى ساكناً بلا دوران ولا تفتّح ولا نجوم.
    const s = spectrum.read(analyser, p, playing, dt);
    const glow = p.cubeGlow;

    maybeTurn(turns, p.cubeTurns, s, dt);

    scene.root.rotation.y += (0.0018 + p.cubeRotation * 0.002 + s.beat * 0.004) * (dt * 60);
    scene.root.rotation.x = -0.12 + Math.sin(elapsed * 0.32) * 0.08 + s.beat * 0.12;
    scene.root.rotation.z = Math.sin(elapsed * 0.22) * 0.05;
    scene.cubeGroup.rotation.y = Math.sin(elapsed * 0.7) * 0.08;

    const spread = s.beat * 0.12 + s.mids * 0.018;
    const open = clamp(spread * 6.5 + s.beat * 0.35 + s.mids * 0.2, 0, 1.35);
    stepTurn(scene, turns, dt, spread, elapsed, s.highs);

    paintFaceMode(p.cubeFaceMode, s, glow);

    // النواة تشتعل من الداخل كلّما تفتّحت الفراغات
    scene.internal.emissiveIntensity = clamp((0.18 + open * 1.15) * glow, 0.1, 2.2);
    scene.core.light.intensity = clamp((1.8 + open * 18) * glow, 0.5, 36);

    const core = scene.core;
    core.group.scale.setScalar(0.72 + open * 0.72 + s.energy * 0.24);
    core.cage.rotation.y = elapsed * (1.15 + s.highs * 1.2);
    core.cage.rotation.x = elapsed * (0.75 + s.mids * 0.8);
    core.shell.rotation.y = -elapsed * (0.9 + s.bass * 0.8);
    core.nucleusMat.opacity = clamp((0.68 + open * 0.28) * Math.min(1.2, glow), 0.25, 1);
    core.shellMat.opacity = clamp((0.32 + open * 0.48) * Math.min(1.2, glow), 0.12, 0.92);
    core.cageMat.opacity = clamp((0.25 + open * 0.55) * Math.min(1.2, glow), 0.1, 0.88);
    core.spriteMat.opacity = clamp((0.38 + open * 0.58) * Math.min(1.25, glow), 0.15, 0.98);
    const spriteScale = 2.1 + open * 1.8;
    core.sprite.scale.set(spriteScale, spriteScale, 1);

    scale += (p.cubeScale - scale) * Math.min(1, dt * 10);
    const zoom = scale * (1 + s.energy * p.cubeZoom);
    scene.root.scale.setScalar(zoom);

    scene.auraMat.opacity = clamp((0.18 + s.energy * 0.28 + open * 0.16) * Math.min(1.2, glow), 0.08, 0.65);
    const auraScale = (6.2 + s.energy * 1.4 + open * 1.1) * scale;
    scene.aura.scale.set(auraScale, auraScale, 1);

    scene.halo.visible = p.cubeHalo;
    scene.halo.scale.setScalar(1 + s.energy * 0.25);
    scene.haloMat.opacity = clamp((0.03 + s.energy * 0.06) * glow, 0.02, 0.16);

    scene.stars.visible = p.cubeStars;
    scene.stars.rotation.y = elapsed * 0.006;

    scene.edgeMat.opacity = clamp((0.55 + s.mids * 0.35 + open * 0.15) * Math.min(1.2, glow), 0.25, 1);

    const splitAmt = p.cubeSplit;
    const splitPx = s.highs * splitAmt * 12;
    const step = splitPx < 0.6 ? 0 : splitPx < 2.6 ? 1 : 2;
    if (step !== glowStep) {
      glowStep = step;
      canvas.style.filter = GLOW[step];
    }

    if (metersHost) metersHost.hidden = !p.cubeMeters;
    if (p.cubeMeters) {
      setBar(meters.bass, s.bass);
      setBar(meters.mids, s.mids);
      setBar(meters.highs, s.highs);
      setBar(meters.energy, s.energy);
      const values = [s.bass, s.mids, s.highs, s.energy];
      meters.vals.forEach((el, i) => setVal(el, values[i] ?? 0));
    }

    scene.renderer.render(scene.scene, scene.camera);
  };

  const dispose = (): void => {
    disposed = true;
    scene.dispose();
  };

  return { paint, dispose };
}
