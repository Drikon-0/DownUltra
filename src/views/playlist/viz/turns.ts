/**
 * DownUltra — ميكانيزم لفّ طبقات المكعّب (توقيع المكعّب الحقيقي): حين ترتفع
 * نبضة نطاق (باس/وسط/عالي) تنقلب طبقة كاملة من ٩ مكعّبات حول محورها بتسارع
 * ثم تباطؤ، وتُثبَّت شبكتها الجديدة بعد الاكتمال — بلا أي انقطاع في الرسم.
 *
 * الأرقام من النموذج المرجعي: عتبات 0.045 للارتفاع و0.38/0.29/0.22 لشدّة
 * النطاق، ومدة اللفّة 0.72/(1+band*2.4) محصورة بين 0.23 و0.68 ثانية.
 */
import * as THREE from "three";
import { SIZE, type CubeScene, type GridPos } from "./cube-scene";

export type Axis = "x" | "y" | "z";

export type Turn = {
  axis: Axis;
  layer: number;
  dir: number;
  progress: number;
  duration: number;
};

export type TurnState = {
  active: Turn | null;
  cooldown: number;
  lastBass: number;
  lastMids: number;
  lastHighs: number;
  sequence: number;
};

const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));

const axisVec = new THREE.Vector3();
const baseVec = new THREE.Vector3();
const partialQuat = new THREE.Quaternion();
const finalQuat = new THREE.Quaternion();

export function createTurns(): TurnState {
  return { active: null, cooldown: 0, lastBass: 0, lastMids: 0, lastHighs: 0, sequence: 0 };
}

function rotateGrid(g: GridPos, axis: Axis, dir: number): GridPos {
  const { x, y, z } = g;
  if (axis === "x") return { x, y: -dir * z, z: dir * y };
  if (axis === "y") return { x: dir * z, y, z: -dir * x };
  return { x: -dir * y, y: dir * x, z };
}

function startTurn(t: TurnState, axis: Axis, layer: number, dir: number, bandVal: number): void {
  t.active = {
    axis,
    layer,
    dir,
    progress: 0,
    duration: clamp(0.72 / (1 + bandVal * 2.4), 0.23, 0.68),
  };
  t.cooldown = t.active.duration * 0.72;
  t.sequence += 1;
}

export type Bands = { bass: number; mids: number; highs: number };

/**
 * قرار اللفّة: النطاق الذي ارتفع أكثر يقودها، وكل نطاق له محوره وطبقاته
 * بالتناوب. تُستدعى كل إطار حتى في وضع السكون لتحديث المراجع.
 */
export function maybeTurn(t: TurnState, enabled: boolean, bands: Bands, dt: number): void {
  t.cooldown = Math.max(0, t.cooldown - dt);
  const { bass, mids, highs } = bands;

  if (enabled && !t.active && t.cooldown <= 0) {
    const riseBass = bass - t.lastBass;
    const riseMids = mids - t.lastMids;
    const riseHighs = highs - t.lastHighs;

    let kind: "bass" | "mids" | "highs" = "bass";
    let rise = riseBass;
    let bandVal = bass;
    if (riseMids > rise) {
      kind = "mids";
      rise = riseMids;
      bandVal = mids;
    }
    if (riseHighs > rise) {
      kind = "highs";
      rise = riseHighs;
      bandVal = highs;
    }

    if (rise >= 0.045) {
      const s = t.sequence;
      if (kind === "bass" && bandVal > 0.38) {
        startTurn(t, "y", [-1, 0, 1][s % 3], s % 2 ? 1 : -1, bandVal);
      } else if (kind === "mids" && bandVal > 0.29) {
        startTurn(t, "x", [1, 0, -1][s % 3], s % 2 ? -1 : 1, bandVal);
      } else if (kind === "highs" && bandVal > 0.22) {
        startTurn(t, "z", [1, -1, 0][s % 3], s % 2 ? 1 : -1, bandVal);
      }
    }
  }

  t.lastBass += (bass - t.lastBass) * 0.08;
  t.lastMids += (mids - t.lastMids) * 0.08;
  t.lastHighs += (highs - t.lastHighs) * 0.08;
}

/**
 * مواضع المكعّبات ودورانها لهذا الإطار: اللفّة النشطة تُدوّر طبقتها بتسارع ثم
 * تباطؤ، وتُثبَّت شبكتها بعد الاكتمال؛ `spread` يفتح الفراغات مع الضربة.
 */
export function stepTurn(scene: CubeScene, t: TurnState, dt: number, spread: number, elapsed: number, highs: number): void {
  const active = t.active;
  if (active) {
    axisVec.set(active.axis === "x" ? 1 : 0, active.axis === "y" ? 1 : 0, active.axis === "z" ? 1 : 0);
    active.progress = Math.min(1, active.progress + dt / active.duration);
    const eased =
      active.progress < 0.5
        ? 2 * active.progress * active.progress
        : 1 - Math.pow(-2 * active.progress + 2, 2) / 2;
    const angle = active.dir * (Math.PI / 2) * eased;
    partialQuat.setFromAxisAngle(axisVec, angle);

    for (const piece of scene.pieces) {
      const p = piece.userData.grid;
      const ori = piece.userData.orientation;
      baseVec.set(p.x * SIZE, p.y * SIZE, p.z * SIZE);
      if (p[active.axis] === active.layer) {
        baseVec.applyQuaternion(partialQuat);
        piece.quaternion.copy(partialQuat).multiply(ori);
      } else {
        piece.quaternion.copy(ori);
      }
      piece.position.set(baseVec.x * (1 + spread), baseVec.y * (1 + spread), baseVec.z * (1 + spread));
      const wobble = 1 + highs * 0.018 * Math.sin(elapsed * 10 + p.x * 2 + p.y);
      piece.scale.setScalar(wobble);
    }

    if (active.progress >= 1) {
      finalQuat.setFromAxisAngle(axisVec, active.dir * (Math.PI / 2));
      for (const piece of scene.pieces) {
        const p = piece.userData.grid;
        if (p[active.axis] === active.layer) {
          piece.userData.grid = rotateGrid(p, active.axis, active.dir);
          piece.userData.orientation.premultiply(finalQuat);
        }
      }
      t.active = null;
    }
    return;
  }

  for (const piece of scene.pieces) {
    const p = piece.userData.grid;
    piece.quaternion.copy(piece.userData.orientation);
    piece.position.set(p.x * SIZE * (1 + spread), p.y * SIZE * (1 + spread), p.z * SIZE * (1 + spread));
    const wobble = 1 + highs * 0.018 * Math.sin(elapsed * 10 + p.x * 2 + p.y);
    piece.scale.setScalar(wobble);
  }
}
