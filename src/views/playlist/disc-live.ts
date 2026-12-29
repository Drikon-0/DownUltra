/**
 * DownUltra — قيم الضبط التلقائي **الحيّة** (لا تُحفظ): `disc-bands.ts` يكتبها
 * كل إطار، و`setpanel.ts` يقرؤها فيعرض شرائح قسم الالتقاط متحرّكةً فعلاً أثناء
 * التشغيل — كما في نسخة المالك حيث يُرى التعديل والتضخيم يعملان. التخزين يبقى
 * في `disc-prefs.ts` لقيم المستخدم اليدوية وحدها.
 */
import { DISC_DEFAULTS } from "./disc-prefs";

export type AutoLive = {
  sensitivity: number;
  smoothing: number;
  contrastCurve: number;
  noiseGate: number;
  bassGain: number;
  bassDecay: number;
  midGain: number;
  highGain: number;
  rgbSplitIntensity: number;
  /** هل التلقائي يعمل الآن؟ */
  active: boolean;
  /** مظروف الكيك الحالي (0..1). */
  pulse: number;
};

/** المفاتيح التي يعدّلها التلقائي وتُعرض حيّة في الدرج. */
export const AUTO_KEYS = [
  "sensitivity",
  "smoothing",
  "contrastCurve",
  "noiseGate",
  "bassGain",
  "bassDecay",
  "midGain",
  "highGain",
  "rgbSplitIntensity",
] as const;

export const autoLive: AutoLive = {
  sensitivity: DISC_DEFAULTS.sensitivity,
  smoothing: DISC_DEFAULTS.smoothing,
  contrastCurve: DISC_DEFAULTS.contrastCurve,
  noiseGate: DISC_DEFAULTS.noiseGate,
  bassGain: DISC_DEFAULTS.bassGain,
  bassDecay: DISC_DEFAULTS.bassDecay,
  midGain: DISC_DEFAULTS.midGain,
  highGain: DISC_DEFAULTS.highGain,
  rgbSplitIntensity: DISC_DEFAULTS.rgbSplitIntensity,
  active: DISC_DEFAULTS.autoTune,
  pulse: 0,
};

/**
 * تطبيق قيم وصلت من نافذة المشغّل: نافذة الإعدادات نافذة أخرى بنسخة
 * موديولاتها، فلا ترى `autoLive` الحيّ مباشرةً (انظر `pauto.ts`).
 */
export function applyAutoLive(patch: Partial<AutoLive>): void {
  for (const key of AUTO_KEYS) {
    const v = patch[key];
    if (typeof v === "number" && Number.isFinite(v)) autoLive[key] = v;
  }
  autoLive.active = !!patch.active;
  if (typeof patch.pulse === "number" && Number.isFinite(patch.pulse)) autoLive.pulse = patch.pulse;
}
