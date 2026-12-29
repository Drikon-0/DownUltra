/**
 * DownUltra — موادّ وأوجه مكعّب النيون: خامات التوهّج الإشعاعي، الصورة
 * البديلة حين لا يوجد غلاف، تحميل غلاف المقطع، وتوزيع UV (شبكة 3×3 على
 * الأوجه كصورة واحدة، أو الصورة كاملة على كل مكعّب صغير).
 *
 * منقول من `NeonCubeCanvas` (نسخة المالك) بقيمه كما هي.
 */
import * as THREE from "three";
import type { GridPos, Piece, TextureMapping } from "./cube-scene";

/** خامة توهّج دائرية (نواة/هالة) تُرسم مرة على كانفس ثم تُستخدم كخامة. */
export function createGlowTexture(inner: string, mid: string): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(128, 128, 2, 128, 128, 128);
    grad.addColorStop(0, inner);
    grad.addColorStop(0.28, mid);
    grad.addColorStop(0.65, "rgba(0, 210, 255, 0.14)");
    grad.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** غلاف بديل مرسوم حين يتعذّر تحميل صورة المقطع (بلا شبكة). */
export function createFallbackArt(title: string, aniso: number): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext("2d");
  if (ctx) {
    const g = ctx.createLinearGradient(0, 0, 512, 512);
    g.addColorStop(0, "#09152b");
    g.addColorStop(0.5, "#1a0a2e");
    g.addColorStop(1, "#042a38");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 512);

    ctx.strokeStyle = "rgba(0, 247, 255, 0.6)";
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(256, 256, 155, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = "rgba(255, 0, 127, 0.55)";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(256, 256, 108, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = "#e6ffff";
    ctx.font = "bold 28px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText((title || "DOWNULTRA").slice(0, 24), 256, 266);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = aniso;
  return tex;
}

/** خامة غلاف المقطع المحمّلة (تُستبدل عند وصول الصورة أو فشلها). */
export type ThumbState = {
  texture: THREE.Texture;
  src: string;
  loaded: boolean;
  image: HTMLImageElement | null;
};

export function createThumbState(title: string, aniso: number): ThumbState {
  return { texture: createFallbackArt(title, aniso), src: "", loaded: false, image: null };
}

/**
 * تحديث خامة الغلاف من رابط جديد: تُحمّل مرة واحدة ويُستبدل البديل حين تصل،
 * ويُبقى البديل عند فشل الشبكة/CORS (بلا كسر للمكعّب).
 */
export function refreshThumb(
  state: ThumbState,
  src: string,
  title: string,
  aniso: number,
  alive: () => boolean,
): void {
  if (src === state.src) return;
  state.src = src;
  state.loaded = false;
  state.image = null;
  if (!src) {
    state.texture.dispose();
    state.texture = createFallbackArt(title, aniso);
    return;
  }
  const img = new Image();
  if (!src.startsWith("blob:") && !src.startsWith("data:")) {
    img.crossOrigin = "anonymous";
    img.referrerPolicy = "no-referrer";
  }
  img.onload = () => {
    if (!alive()) return;
    const tex = new THREE.Texture(img);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = aniso;
    tex.needsUpdate = true;
    state.texture.dispose();
    state.texture = tex;
    state.image = img;
    state.loaded = true;
  };
  img.onerror = () => {
    if (!alive()) return;
    state.texture.dispose();
    state.texture = createFallbackArt(title, aniso);
    state.image = null;
    state.loaded = false;
  };
  img.src = src;
}

/** توزيع UV: الصورة شبكة 3×3 موزّعة على الأوجه، أو كاملة على كل مكعّب. */
export function applyCubieMapping(pieces: Piece[], mapping: TextureMapping): void {
  for (const piece of pieces) {
    const uvAttr = piece.geometry.attributes.uv as THREE.BufferAttribute;
    const base = piece.userData.baseUv;
    const og = piece.userData.originGrid as GridPos;

    if (mapping === "per-cubie") {
      (uvAttr.array as Float32Array).set(base);
      uvAttr.needsUpdate = true;
      continue;
    }

    // [عمود، صفّ] لكل وجه: +X · -X · +Y · -Y · +Z · -Z
    const tiles: Array<[number, number]> = [
      [1 - og.z, og.y + 1],
      [og.z + 1, og.y + 1],
      [og.x + 1, 1 - og.z],
      [og.x + 1, og.z + 1],
      [og.x + 1, og.y + 1],
      [1 - og.x, og.y + 1],
    ];

    for (let f = 0; f < 6; f += 1) {
      const [col, row] = tiles[f];
      for (let k = 0; k < 4; k += 1) {
        const vi = f * 4 + k;
        const u0 = base[vi * 2];
        const v0 = base[vi * 2 + 1];
        uvAttr.setXY(vi, (col + u0) / 3, (row + v0) / 3);
      }
    }
    uvAttr.needsUpdate = true;
  }
}
