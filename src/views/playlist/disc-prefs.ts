/**
 * DownUltra — تفضيلات القرص والطيف الكاملة (من نسخة المالك): الشكل، الطبقات
 * الثلاث (لون/نمط/عرض/إزاحة)، تغطية الباس، الضبط التلقائي والحساسية، الحركة
 * والانفصال اللوني. تُحفظ في localStorage وتُقرأ حيّة كل إطار (كائن واحد)
 * فلا تحتاج إعادة بناء عند أي تغيير. اللوحة في `setpanel.ts` والرسم في
 * `disc-render.ts`.
 */
export type LayerStyle = "filled-wave" | "bars" | "line";
export type RingLayout = "complementary" | "layered";
export type SectorOrder = "high-bass-mid" | "bass-mid-high" | "mid-bass-high";
export type BassCoverage = "full" | "upper-split" | "top-arc" | "sides";
export type LayerName = "bass" | "mid" | "high";
/** شكل المسرح: القرص الدوّار أو مكعّب النيون (رسم `cube.ts`). */
export type Visualizer = "disc" | "cube";

export const LAYER_STYLES: readonly LayerStyle[] = ["filled-wave", "bars", "line"];
export const RING_LAYOUTS: readonly RingLayout[] = ["complementary", "layered"];
export const SECTOR_ORDERS: readonly SectorOrder[] = ["high-bass-mid", "bass-mid-high", "mid-bass-high"];
export const BASS_COVERAGES: readonly BassCoverage[] = ["upper-split", "top-arc", "sides", "full"];
export const VISUALIZERS: readonly Visualizer[] = ["disc", "cube"];

export interface DiscLayer {
  enabled: boolean;
  style: LayerStyle;
  color: string;
  /** سُمك الخط/العمود (px). */
  width: number;
  /** إزاحة الطبقة للخارج (px) — الطبقات المرتّبة. */
  offset: number;
}

export interface DiscPrefs {
  /** شكل المسرح: القرص أم مكعّب النيون. */
  visualizer: Visualizer;
  /** سرعة لفّ المكعّب (نفس مقدار النموذج: 0.42). */
  cubeRotation: number;
  /** توهّج خطوط المكعّب (١ = افتراضي). */
  cubeGlow: number;
  /** انفصال لوني على حواف المكعّب مع الضربة. */
  cubeSplit: number;
  /** عمق نبض حجم المكعّب مع الباس. */
  cubeZoom: number;
  /** حجم المكعّب الأساسي داخل المسرح. */
  cubeScale: number;
  /** هيكل خارجي خفيف حول المكعّب. */
  cubeHalo: boolean;
  /** نجوم خلفية خلف المكعّب. */
  cubeStars: boolean;
  /** أوجه المكعّب: نيون ملوّن أو غلاف المقطع. */
  cubeFaceMode: "neon" | "thumbnail";
  /** توزيع الغلاف: شبكة 3×3 على الوجه كله أو الصورة كاملة على كل مكعّب. */
  cubeTextureMapping: "split-3x3" | "per-cubie";
  /** دوران طبقات المكعّب مع ضربات النطاقات. */
  cubeTurns: boolean;
  /** عدّادات النطاقات أسفل المسرح. */
  cubeMeters: boolean;
  /** عدد أعمدة الطيف (نمط bars) ونقاط الطبقات المرتّبة. */
  barCount: number;
  /** تخطيط الحلقة: ملحومة قطاعية أو طبقات متراكبة. */
  ringLayout: RingLayout;
  /** ترتيب الأدوار: أعلى · جانبان · أسفل. */
  sectorOrder: SectorOrder;
  /** نصف قطر القطاع الأعلى (درجات كاملة). */
  topSectorSpan: number;
  /** تلاشي حدود القطاعات (درجات). */
  sectorBlend: number;
  /** عكس النصف الثاني حول المحور (الطبقات المرتّبة). */
  mirror: boolean;
  /** موجة زمنية رفيعة عند حافة القرص. */
  showInnerWave: boolean;
  /** حزوز الفينيل الكلاسيكية على القرص. */
  showVinylGrooves: boolean;
  layers: Record<LayerName, DiscLayer>;
  /** أين يظهر الباس على الحلقة (الطبقات المرتّبة). */
  bassCoverage: BassCoverage;
  /** عدد أقواس الباس (٢ = قوسان جانبيان). */
  bassLobeCount: number;
  /** امتداد قوس الباس (درجات). */
  bassArcSpan: number;
  /** فجوة منتصف الباس (نسبة من القوس). */
  bassSplitGap: number;
  /** تدوير قطاع الباس (درجات). */
  bassRotation: number;
  /** حدّة قمة الباس. */
  bassSharpness: number;
  /** أعلى ترددات الباس (Hz). */
  bassMaxHz: number;
  /** ضبط تلقائي للحساسية/التباين/البوابة من المقطع نفسه. */
  autoTune: boolean;
  sensitivity: number;
  smoothing: number;
  contrastCurve: number;
  noiseGate: number;
  bassGain: number;
  bassDecay: number;
  midGain: number;
  highGain: number;
  /** قوة زوم القرص مع الكيك. */
  kickPulse: number;
  /** سرعة الدوران: لفة/دقيقة (0 = ساكن). */
  rpm: number;
  /** مضاعف النبض/الباس كله. */
  pulse: number;
  rgbSplitEnabled: boolean;
  rgbSplitIntensity: number;
  rgbSplitOpacity: number;
}

const KEY = "downultra.player.disc.v1";

export const DISC_DEFAULTS: DiscPrefs = {
  visualizer: "disc",
  cubeRotation: 0.42,
  cubeGlow: 1.25,
  cubeSplit: 0.42,
  cubeZoom: 0.16,
  cubeScale: 0.7,
  cubeHalo: true,
  cubeStars: true,
  cubeFaceMode: "neon",
  cubeTextureMapping: "split-3x3",
  cubeTurns: true,
  cubeMeters: false,
  barCount: 72,
  ringLayout: "complementary",
  sectorOrder: "high-bass-mid",
  topSectorSpan: 76,
  sectorBlend: 10,
  mirror: true,
  showInnerWave: false,
  showVinylGrooves: true,
  layers: {
    bass: { enabled: true, style: "filled-wave", color: "#ffffff", width: 2.5, offset: 0 },
    mid: { enabled: true, style: "filled-wave", color: "#38bdf8", width: 2.5, offset: 6 },
    high: { enabled: true, style: "line", color: "#a1a1aa", width: 1.5, offset: 10 },
  },
  bassCoverage: "upper-split",
  bassLobeCount: 2,
  bassArcSpan: 144,
  bassSplitGap: 0.28,
  bassRotation: 0,
  bassSharpness: 1.2,
  bassMaxHz: 145,
  autoTune: true,
  sensitivity: 1.35,
  smoothing: 0.78,
  contrastCurve: 1.55,
  noiseGate: 0.05,
  bassGain: 1.85,
  bassDecay: 4.6,
  midGain: 1,
  highGain: 0.75,
  kickPulse: 1.05,
  rpm: 33,
  pulse: 1,
  rgbSplitEnabled: true,
  rgbSplitIntensity: 0.95,
  rgbSplitOpacity: 0.5,
};

const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));

const num = (v: unknown, fallback: number, lo: number, hi: number): number =>
  typeof v === "number" && Number.isFinite(v) ? clamp(v, lo, hi) : fallback;

const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(v as T) ? (v as T) : fallback;

const hex = (v: unknown, fallback: string): string =>
  typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v : fallback;

/** قصّ كل الحقول على حدودها — التخزين القديم أو المدخلات اليدوية لا تكسر الرسم. */
function normalize(raw: Partial<DiscPrefs> | null): DiscPrefs {
  const d = DISC_DEFAULTS;
  const r = raw ?? {};
  const lr = (r.layers ?? {}) as Partial<Record<LayerName, Partial<DiscLayer>>>;
  const layer = (n: LayerName): DiscLayer => {
    const got = lr[n] ?? {};
    const def = d.layers[n];
    return {
      enabled: got.enabled === undefined ? def.enabled : !!got.enabled,
      style: pick(got.style, LAYER_STYLES, def.style),
      color: hex(got.color, def.color),
      width: num(got.width, def.width, 0.5, 8),
      offset: num(got.offset, def.offset, -6, 28),
    };
  };
  return {
    visualizer: pick(r.visualizer, VISUALIZERS, d.visualizer),
    cubeRotation: num(r.cubeRotation, d.cubeRotation, 0, 1.4),
    cubeGlow: num(r.cubeGlow, d.cubeGlow, 0.3, 2.5),
    cubeSplit: num(r.cubeSplit, d.cubeSplit, 0, 1),
    cubeZoom: num(r.cubeZoom, d.cubeZoom, 0, 0.5),
    cubeScale: num(r.cubeScale, d.cubeScale, 0.6, 1.4),
    cubeHalo: r.cubeHalo === undefined ? d.cubeHalo : !!r.cubeHalo,
    cubeStars: r.cubeStars === undefined ? d.cubeStars : !!r.cubeStars,
    cubeFaceMode: pick(r.cubeFaceMode, ["neon", "thumbnail"] as const, d.cubeFaceMode),
    cubeTextureMapping: pick(
      r.cubeTextureMapping,
      ["split-3x3", "per-cubie"] as const,
      d.cubeTextureMapping,
    ),
    cubeTurns: r.cubeTurns === undefined ? d.cubeTurns : !!r.cubeTurns,
    cubeMeters: r.cubeMeters === undefined ? d.cubeMeters : !!r.cubeMeters,
    barCount: Math.round(num(r.barCount, d.barCount, 32, 160)),
    ringLayout: pick(r.ringLayout, RING_LAYOUTS, d.ringLayout),
    sectorOrder: pick(r.sectorOrder, SECTOR_ORDERS, d.sectorOrder),
    topSectorSpan: num(r.topSectorSpan, d.topSectorSpan, 30, 130),
    sectorBlend: num(r.sectorBlend, d.sectorBlend, 0, 30),
    mirror: r.mirror === undefined ? d.mirror : !!r.mirror,
    showInnerWave: r.showInnerWave === undefined ? d.showInnerWave : !!r.showInnerWave,
    showVinylGrooves: r.showVinylGrooves === undefined ? d.showVinylGrooves : !!r.showVinylGrooves,
    layers: { bass: layer("bass"), mid: layer("mid"), high: layer("high") },
    bassCoverage: pick(r.bassCoverage, BASS_COVERAGES, d.bassCoverage),
    bassLobeCount: Math.round(num(r.bassLobeCount, d.bassLobeCount, 2, 8)),
    bassArcSpan: num(r.bassArcSpan, d.bassArcSpan, 40, 330),
    bassSplitGap: num(r.bassSplitGap, d.bassSplitGap, 0, 0.82),
    bassRotation: num(r.bassRotation, d.bassRotation, -180, 180),
    bassSharpness: num(r.bassSharpness, d.bassSharpness, 1, 3),
    bassMaxHz: num(r.bassMaxHz, d.bassMaxHz, 60, 300),
    autoTune: r.autoTune === undefined ? d.autoTune : !!r.autoTune,
    sensitivity: num(r.sensitivity, d.sensitivity, 0.4, 3),
    smoothing: num(r.smoothing, d.smoothing, 0, 0.95),
    contrastCurve: num(r.contrastCurve, d.contrastCurve, 1, 3.2),
    noiseGate: num(r.noiseGate, d.noiseGate, 0, 0.3),
    bassGain: num(r.bassGain, d.bassGain, 0.5, 3.5),
    bassDecay: num(r.bassDecay, d.bassDecay, 1, 10),
    midGain: num(r.midGain, d.midGain, 0.3, 2.5),
    highGain: num(r.highGain, d.highGain, 0.3, 2.5),
    kickPulse: num(r.kickPulse, d.kickPulse, 0, 2.5),
    rpm: num(r.rpm, d.rpm, 0, 60),
    pulse: num(r.pulse, d.pulse, 0, 2),
    rgbSplitEnabled: r.rgbSplitEnabled === undefined ? d.rgbSplitEnabled : !!r.rgbSplitEnabled,
    rgbSplitIntensity: num(r.rgbSplitIntensity, d.rgbSplitIntensity, 0, 2),
    rgbSplitOpacity: num(r.rgbSplitOpacity, d.rgbSplitOpacity, 0, 1),
  };
}

/** ترحيل تفضيلات الإصدار السابق (نبض/دوران/انفصال في chrome.ts). */
function legacy(): Partial<DiscPrefs> {
  const out: Partial<DiscPrefs> = {};
  try {
    const raw = localStorage.getItem("downultra.player.chrome.v1");
    if (!raw) return out;
    const s = JSON.parse(raw) as { pulse?: number; rpm?: number; rgb?: boolean };
    if (typeof s.pulse === "number") out.pulse = s.pulse;
    if (typeof s.rpm === "number") out.rpm = s.rpm;
    if (typeof s.rgb === "boolean") out.rgbSplitEnabled = s.rgb;
  } catch {
    /* تخزين تالف — الافتراضات */
  }
  return out;
}

function load(): DiscPrefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return normalize(JSON.parse(raw) as Partial<DiscPrefs>);
  } catch {
    /* تخزين تالف — نجرّب الترحيل ثم الافتراضات */
  }
  return normalize(legacy());
}

let prefs = load();

function save(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    /* تخزين ممتلئ — التفضيل لهذه الجلسة */
  }
}

/** الإعدادات الحيّة — يقرأها الرسم كل إطار. */
export function discTuning(): DiscPrefs {
  return prefs;
}

/**
 * إعادة قراءة التفضيلات من التخزين — تُستدعى في نافذة المشغّل حين تكتب
 * نافذة الإعدادات المنفصلة تفضيلاً جديداً (كل نافذة لها نسخة في الذاكرة).
 */
export function reloadDiscPrefs(): void {
  prefs = load();
}

export function setDiscPrefs(patch: Partial<DiscPrefs>): void {
  prefs = normalize({ ...prefs, ...patch });
  save();
}

export function setDiscLayer(name: LayerName, patch: Partial<DiscLayer>): void {
  prefs = normalize({
    ...prefs,
    layers: { ...prefs.layers, [name]: { ...prefs.layers[name], ...patch } },
  });
  save();
}

export function resetDiscPrefs(): void {
  prefs = normalize(null);
  save();
}
