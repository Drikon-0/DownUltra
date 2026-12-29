/**
 * DownUltra — مشهد مكعّب النيون (three.js): ٣×٣×٣ مكعّبات صغيرة بحوافّ
 * متوهّجة، نواة طاقة داخلية (نواة · قوقعة · قفص · هالة)، هالة سلكية خارجية،
 * نجوم خلفية، وتوهّج محيطي. القيم كلها من النموذج المرجعي كما هي:
 * حجم الضلع 0.92 والفجوة 0.055، الكاميرا 38° على مسافة 7.2.
 *
 * التحديث كل إطار في `cube-loop.ts`، والواجهة في `cube3d.ts`.
 */
import * as THREE from "three";
import { createGlowTexture, createThumbState, type ThumbState } from "./cube-media";

export type GridPos = { x: number; y: number; z: number };
export type TextureMapping = "split-3x3" | "per-cubie";
export type FaceMode = "neon" | "thumbnail";
export type StickerKey = "right" | "left" | "top" | "bottom" | "front" | "back";

export type PieceData = {
  grid: GridPos;
  originGrid: GridPos;
  baseUv: Float32Array;
  orientation: THREE.Quaternion;
};

export type Piece = THREE.Mesh<THREE.BoxGeometry, THREE.Material[]> & { userData: PieceData };

export const SIZE = 0.92;
export const GAP = 0.055;

export const STICKER_COLORS: Record<StickerKey, number> = {
  right: 0xff007f,
  left: 0xff5500,
  top: 0xd6ffff,
  bottom: 0xd9ff00,
  front: 0x00f7ff,
  back: 0x00ff77,
};

export const STICKER_ENTRIES: Array<[StickerKey, number]> = [
  ["right", STICKER_COLORS.right],
  ["left", STICKER_COLORS.left],
  ["top", STICKER_COLORS.top],
  ["bottom", STICKER_COLORS.bottom],
  ["front", STICKER_COLORS.front],
  ["back", STICKER_COLORS.back],
];

export type CoreRefs = {
  group: THREE.Group;
  nucleus: THREE.Mesh;
  shell: THREE.Mesh;
  cage: THREE.Mesh;
  sprite: THREE.Sprite;
  nucleusMat: THREE.MeshBasicMaterial;
  shellMat: THREE.MeshBasicMaterial;
  cageMat: THREE.MeshBasicMaterial;
  spriteMat: THREE.SpriteMaterial;
  light: THREE.PointLight;
};

export type CubeScene = {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  root: THREE.Group;
  cubeGroup: THREE.Group;
  pieces: Piece[];
  stickers: Record<StickerKey, THREE.MeshStandardMaterial>;
  internal: THREE.MeshStandardMaterial;
  edgeMat: THREE.LineBasicMaterial;
  core: CoreRefs;
  aura: THREE.Sprite;
  auraMat: THREE.SpriteMaterial;
  halo: THREE.Mesh;
  haloMat: THREE.MeshBasicMaterial;
  stars: THREE.Points;
  thumb: ThumbState;
  aniso: number;
  resize: (w: number, h: number) => void;
  dispose: () => void;
};

function stickerMaterial(hex: number): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(hex).multiplyScalar(0.22),
    emissive: hex,
    emissiveIntensity: 0.98,
    roughness: 0.94,
    metalness: 0,
    toneMapped: false,
  });
}

/** يبني المشهد كاملاً على كانفس موجود ويعيد مراجعه. */
export function buildCubeScene(
  canvas: HTMLCanvasElement,
  title: string,
  ratio: number,
): CubeScene | null {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
  camera.position.set(0, 0.2, 7.2);

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  } catch {
    return null;
  }
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.setPixelRatio(Math.min(2, Math.max(1, ratio)));
  renderer.setClearColor(0x000000, 0);

  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy?.() || 1);
  const onLost = (e: Event): void => e.preventDefault();
  canvas.addEventListener("webglcontextlost", onLost);

  const root = new THREE.Group();
  root.rotation.set(-0.12, 0.3, 0);
  scene.add(root);

  // إضاءة فضائية خافتة فقط: المكعّب ونواته هما مصدر الضوء
  scene.add(new THREE.AmbientLight(0x101428, 0.28));

  const coreLight = new THREE.PointLight(0x00f5ff, 4, 9, 1.5);
  coreLight.position.set(0, 0, 0);

  const stickers = {
    right: stickerMaterial(STICKER_COLORS.right),
    left: stickerMaterial(STICKER_COLORS.left),
    top: stickerMaterial(STICKER_COLORS.top),
    bottom: stickerMaterial(STICKER_COLORS.bottom),
    front: stickerMaterial(STICKER_COLORS.front),
    back: stickerMaterial(STICKER_COLORS.back),
  } as Record<StickerKey, THREE.MeshStandardMaterial>;

  const internal = new THREE.MeshStandardMaterial({
    color: 0x060a18,
    emissive: 0x00e5ff,
    emissiveIntensity: 0.25,
    roughness: 0.85,
    metalness: 0.05,
    toneMapped: false,
  });

  const edgeGeoBox = new THREE.BoxGeometry(SIZE - GAP, SIZE - GAP, SIZE - GAP);
  const edgesGeo = new THREE.EdgesGeometry(edgeGeoBox);
  edgeGeoBox.dispose();
  const edgeMat = new THREE.LineBasicMaterial({
    color: 0xb8fdff,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });

  const cubeGroup = new THREE.Group();
  const pieces: Piece[] = [];

  for (let x = -1; x <= 1; x += 1) {
    for (let y = -1; y <= 1; y += 1) {
      for (let z = -1; z <= 1; z += 1) {
        const geo = new THREE.BoxGeometry(SIZE - GAP, SIZE - GAP, SIZE - GAP);
        const baseUv = new Float32Array(geo.attributes.uv.array as Float32Array);
        const mats: THREE.Material[] = [
          x === 1 ? stickers.right : internal,
          x === -1 ? stickers.left : internal,
          y === 1 ? stickers.top : internal,
          y === -1 ? stickers.bottom : internal,
          z === 1 ? stickers.front : internal,
          z === -1 ? stickers.back : internal,
        ];
        const piece = new THREE.Mesh(geo, mats) as unknown as Piece;
        piece.position.set(x * SIZE, y * SIZE, z * SIZE);
        piece.userData = {
          grid: { x, y, z },
          originGrid: { x, y, z },
          baseUv,
          orientation: new THREE.Quaternion(),
        };
        piece.add(new THREE.LineSegments(edgesGeo, edgeMat));
        cubeGroup.add(piece);
        pieces.push(piece);
      }
    }
  }

  // النواة المتوهّجة داخل مركز ٣×٣×٣
  const coreGroup = new THREE.Group();
  coreGroup.add(coreLight);

  const nucleusGeo = new THREE.IcosahedronGeometry(0.42, 3);
  const nucleusMat = new THREE.MeshBasicMaterial({
    color: 0xe6ffff,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const nucleus = new THREE.Mesh(nucleusGeo, nucleusMat);
  coreGroup.add(nucleus);

  const shellGeo = new THREE.IcosahedronGeometry(0.76, 2);
  const shellMat = new THREE.MeshBasicMaterial({
    color: 0x00f7ff,
    transparent: true,
    opacity: 0.5,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const shell = new THREE.Mesh(shellGeo, shellMat);
  coreGroup.add(shell);

  const cageGeo = new THREE.IcosahedronGeometry(1.06, 1);
  const cageMat = new THREE.MeshBasicMaterial({
    color: 0xff00aa,
    wireframe: true,
    transparent: true,
    opacity: 0.42,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const cage = new THREE.Mesh(cageGeo, cageMat);
  coreGroup.add(cage);

  const coreGlowTex = createGlowTexture("rgba(255, 255, 255, 1)", "rgba(0, 247, 255, 0.88)");
  const spriteMat = new THREE.SpriteMaterial({
    map: coreGlowTex,
    color: 0xffffff,
    transparent: true,
    opacity: 0.75,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    toneMapped: false,
  });
  const sprite = new THREE.Sprite(spriteMat);
  sprite.scale.set(2.4, 2.4, 1);
  coreGroup.add(sprite);

  cubeGroup.add(coreGroup);
  root.add(cubeGroup);

  // توهّج خارجي واسع خلف المكعّب
  const auraTex = createGlowTexture("rgba(0, 245, 255, 0.52)", "rgba(255, 0, 140, 0.18)");
  const auraMat = new THREE.SpriteMaterial({
    map: auraTex,
    color: 0x00f0ff,
    transparent: true,
    opacity: 0.34,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: false,
    toneMapped: false,
  });
  const aura = new THREE.Sprite(auraMat);
  aura.position.set(0, 0, -1.6);
  aura.scale.set(6.8, 6.8, 1);
  scene.add(aura);

  // هالة سلكية كروية تكبر مع حجم العرض
  const haloGeo = new THREE.IcosahedronGeometry(2.45, 2);
  const haloMat = new THREE.MeshBasicMaterial({
    color: 0x00e5ff,
    transparent: true,
    opacity: 0.05,
    wireframe: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const halo = new THREE.Mesh(haloGeo, haloMat);
  root.add(halo);

  // نجوم خلفية
  const starCount = 450;
  const starGeo = new THREE.BufferGeometry();
  const starPos = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i += 1) {
    starPos[i * 3] = (Math.random() - 0.5) * 16;
    starPos[i * 3 + 1] = (Math.random() - 0.5) * 9;
    starPos[i * 3 + 2] = (Math.random() - 0.5) * 7 - 1;
  }
  starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
  const starMat = new THREE.PointsMaterial({
    color: 0x8dbdff,
    size: 0.022,
    transparent: true,
    opacity: 0.65,
  });
  const stars = new THREE.Points(starGeo, starMat);
  stars.frustumCulled = false;
  scene.add(stars);

  const resize = (w: number, h: number): void => {
    const width = Math.max(1, w);
    const height = Math.max(1, h);
    renderer.setSize(width, height, false);
    const aspect = width / height;
    camera.aspect = aspect;
    // سحب الكاميرا برفق في النافذة الطويلة كي لا يُقتطع المكعّب
    camera.position.z = aspect < 1 ? 7.2 / Math.max(0.45, aspect) : 7.2;
    camera.updateProjectionMatrix();
  };

  const thumb = createThumbState(title, aniso);

  const dispose = (): void => {
    canvas.removeEventListener("webglcontextlost", onLost);
    thumb.texture.dispose();
    edgesGeo.dispose();
    edgeMat.dispose();
    internal.dispose();
    for (const m of Object.values(stickers)) m.dispose();
    for (const p of pieces) p.geometry.dispose();
    nucleusGeo.dispose();
    nucleusMat.dispose();
    shellGeo.dispose();
    shellMat.dispose();
    cageGeo.dispose();
    cageMat.dispose();
    spriteMat.dispose();
    coreGlowTex.dispose();
    auraMat.dispose();
    auraTex.dispose();
    haloGeo.dispose();
    haloMat.dispose();
    starGeo.dispose();
    starMat.dispose();
    renderer.dispose();
  };

  return {
    renderer,
    scene,
    camera,
    root,
    cubeGroup,
    pieces,
    stickers,
    internal,
    edgeMat,
    core: { group: coreGroup, nucleus, shell, cage, sprite, nucleusMat, shellMat, cageMat, spriteMat, light: coreLight },
    aura,
    auraMat,
    halo,
    haloMat,
    stars,
    thumb,
    aniso,
    resize,
    dispose,
  };
}
