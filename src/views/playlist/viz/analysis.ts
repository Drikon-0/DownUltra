/**
 * DownUltra — تحليل الطيف لمكعّب النيون (منقول من النموذج المرجعي):
 * قياس لحظي لنطاقات (باس ٣٠..bassMaxHz · وسط ..2400 · عالي ..9800)، معايرة
 * تلقائية تتابع سقف الجهارة وأرضية الضجيج ومتوسط كل نطاق، ثم نطاقات تكيّفية
 * (أرضية/سقف لكل نطاق) وتنعيم يتبع إعداد التنعيم.
 *
 * التلقائي يعدّل الحساسية والبوابة والتباين والمعايرات وشدّة الانفصال اللوني
 * بنفس صيغ المرجع — فالمكعّب يتفاعل مع المقطع نفسه لا مع أرقام ثابتة.
 */
import { clamp } from "../disc-geom";
import type { DiscPrefs } from "../disc-prefs";

export type Eff = {
  sens: number;
  bassGain: number;
  bassDecay: number;
  midGain: number;
  highGain: number;
  gate: number;
  contrast: number;
  rgb: number;
};

export type Spectrum = {
  /** هل قُرئ طيف حقيقي هذا الإطار؟ */
  active: boolean;
  bass: number;
  mids: number;
  highs: number;
  energy: number;
  /** ضربة الباس المطبّعة (٠..~1.5). */
  beat: number;
  eff: Eff;
};

export type SpectrumReader = {
  read: (
    analyser: AnalyserNode | null,
    p: DiscPrefs,
    playing: boolean,
    dt: number,
  ) => Spectrum;
};

export function createSpectrum(): SpectrumReader {
  let freq: Uint8Array<ArrayBuffer> | null = null;

  const floor = { bass: 0.04, mids: 0.03, highs: 0.02 };
  const peak = { bass: 0.55, mids: 0.42, highs: 0.3 };
  const smooth = { bass: 0, mids: 0, highs: 0, energy: 0 };

  let autoPeak = 0.55;
  let autoFloor = 0.04;
  let autoBassAvg = 0.25;
  let autoBassPeak = 0.55;
  let autoMidAvg = 0.22;
  let autoHighAvg = 0.14;
  let lastBeat = 0;
  let beatGap = 0.48;
  let above = false;

  const eff: Eff = {
    sens: 1.35,
    bassGain: 1.85,
    bassDecay: 4.6,
    midGain: 1,
    highGain: 0.75,
    gate: 0.05,
    contrast: 1.55,
    rgb: 0.95,
  };

  const adaptive = (value: number, key: "bass" | "mids" | "highs", dt: number, gain: number): number => {
    if (value > floor[key]) floor[key] += (value - floor[key]) * Math.min(1, dt * 0.72);
    else floor[key] += (value - floor[key]) * Math.min(1, dt * 0.18);
    if (value > peak[key]) peak[key] += (value - peak[key]) * Math.min(1, dt * 4.8);
    else peak[key] += (0.22 - peak[key]) * Math.min(1, dt * 0.12);
    const gate = Math.max(0.02, eff.gate * 0.5);
    const gated = Math.max(0, value - floor[key] - gate);
    const norm = gated / Math.max(0.12, peak[key] - floor[key]);
    return clamp(norm * eff.sens * gain, 0, 1.35);
  };

  const read = (analyser: AnalyserNode | null, p: DiscPrefs, playing: boolean, dt: number): Spectrum => {
    let active = false;
    let rawBass = 0;
    let rawMids = 0;
    let rawHighs = 0;
    let framePeak = 0;
    let lowFloor = 1;

    if (analyser) {
      analyser.minDecibels = -90;
      analyser.maxDecibels = -12;
      analyser.smoothingTimeConstant = clamp(p.smoothing * 0.72, 0.28, 0.84);
      if (!freq || freq.length !== analyser.frequencyBinCount) {
        freq = new Uint8Array(analyser.frequencyBinCount);
      }
      analyser.getByteFrequencyData(freq);
      const rate = analyser.context.sampleRate || 48000;
      const size = analyser.fftSize || 2048;
      const hz = rate / size;
      const data = freq;

      const bStart = Math.max(1, Math.floor(30 / hz));
      const bEnd = Math.min(data.length - 1, Math.max(bStart + 1, Math.ceil(p.bassMaxHz / hz)));
      const mEnd = Math.min(data.length - 1, Math.max(bEnd + 1, Math.ceil(2400 / hz)));
      const hEnd = Math.min(data.length - 1, Math.max(mEnd + 1, Math.ceil(9800 / hz)));

      let bSum = 0;
      let bN = 0;
      let mSum = 0;
      let mN = 0;
      let hSum = 0;
      let hN = 0;

      for (let i = bStart; i <= bEnd; i += 1) {
        const v = data[i] / 255;
        bSum += v;
        bN += 1;
        if (v > framePeak) framePeak = v;
      }
      for (let i = bEnd + 1; i <= mEnd; i += 1) {
        const v = data[i] / 255;
        mSum += v;
        mN += 1;
        if (v > framePeak) framePeak = v;
        if (v < lowFloor) lowFloor = v;
      }
      for (let i = mEnd + 1; i <= hEnd; i += 1) {
        const v = data[i] / 255;
        hSum += v;
        hN += 1;
        if (v < lowFloor) lowFloor = v;
      }

      rawBass = bN > 0 ? bSum / bN : 0;
      rawMids = mN > 0 ? mSum / mN : 0;
      rawHighs = hN > 0 ? hSum / hN : 0;
      if (lowFloor > 0.99) lowFloor = 0;
      active = true;
    }

    if (p.autoTune && active && framePeak > 0.02) {
      autoPeak += (framePeak - autoPeak) * Math.min(1, dt * (framePeak > autoPeak ? 1.8 : 0.25));
      autoFloor += (lowFloor - autoFloor) * Math.min(1, dt * (lowFloor < autoFloor ? 1.5 : 0.35));
      autoBassAvg += (rawBass - autoBassAvg) * Math.min(1, dt * 0.7);
      autoBassPeak += (rawBass - autoBassPeak) * Math.min(1, dt * (rawBass > autoBassPeak ? 2.2 : 0.22));
      autoMidAvg += (rawMids - autoMidAvg) * Math.min(1, dt * 0.7);
      autoHighAvg += (rawHighs - autoHighAvg) * Math.min(1, dt * 0.7);

      const thresh = Math.max(0.18, autoBassAvg * 1.28);
      const now = performance.now();
      if (rawBass > thresh && !above) {
        above = true;
        if (lastBeat > 0) {
          const gap = (now - lastBeat) / 1000;
          if (gap >= 0.24 && gap <= 1.2) beatGap += (gap - beatGap) * 0.22;
        }
        lastBeat = now;
      } else if (rawBass < thresh * 0.82) {
        above = false;
      }

      const crest = autoBassPeak / Math.max(0.06, autoBassAvg);
      const adapt = Math.min(1, dt * 1.4);
      eff.sens += (clamp(0.76 / Math.max(0.22, autoPeak), 0.75, 1.8) - eff.sens) * adapt;
      eff.gate += (clamp(autoFloor * 1.35 + 0.03, 0.03, 0.25) - eff.gate) * adapt;
      eff.contrast += (clamp(2.2 - (crest - 1.15) * 0.4, 1.45, 2.2) - eff.contrast) * adapt;
      eff.bassGain += (clamp(1.12 + (0.36 / Math.max(0.18, autoBassPeak)) * 0.34, 1.05, 1.68) - eff.bassGain) * adapt;
      eff.bassDecay += (clamp(2.4 / Math.max(0.28, beatGap), 2.8, 7.6) - eff.bassDecay) * adapt;
      eff.midGain += (clamp((autoBassAvg / Math.max(0.06, autoMidAvg)) * 0.38, 0.5, 1.05) - eff.midGain) * adapt;
      eff.highGain += (clamp((autoBassAvg / Math.max(0.04, autoHighAvg)) * 0.28, 0.38, 0.85) - eff.highGain) * adapt;
      eff.rgb += (clamp(0.78 + (crest - 1.1) * 0.42, 0.7, 1.4) - eff.rgb) * adapt;
    } else if (!p.autoTune) {
      eff.sens = p.sensitivity;
      eff.bassGain = p.bassGain;
      eff.bassDecay = p.bassDecay;
      eff.midGain = p.midGain;
      eff.highGain = p.highGain;
      eff.gate = p.noiseGate;
      eff.contrast = p.contrastCurve;
      eff.rgb = p.rgbSplitIntensity;
    }

    let targetBass = 0;
    let targetMids = 0;
    let targetHighs = 0;
    const elapsed = performance.now() / 1000;

    if (active) {
      targetBass = adaptive(rawBass, "bass", dt, eff.bassGain / 1.65);
      targetMids = adaptive(rawMids, "mids", dt, eff.midGain);
      targetHighs = adaptive(rawHighs, "highs", dt, eff.highGain / 0.75);
    } else if (playing) {
      targetBass = 0.34 + 0.26 * Math.pow(Math.sin(elapsed * 2.4), 8) + 0.05 * Math.sin(elapsed * 8);
      targetMids = 0.28 + 0.12 * Math.sin(elapsed * 3.7 + 1);
      targetHighs = 0.19 + 0.16 * Math.pow(Math.sin(elapsed * 7.9), 12);
    }

    const targetEnergy = Math.min(1.25, (targetBass + targetMids + targetHighs) / 3);
    const follow = clamp((1 - p.smoothing + 0.12) * (dt * 60), 0.05, 0.85);
    smooth.bass += (targetBass - smooth.bass) * follow;
    smooth.mids += (targetMids - smooth.mids) * follow;
    smooth.highs += (targetHighs - smooth.highs) * follow;
    smooth.energy += (targetEnergy - smooth.energy) * follow;

    return {
      active,
      bass: smooth.bass,
      mids: smooth.mids,
      highs: smooth.highs,
      energy: smooth.energy,
      beat: smooth.bass * eff.sens * (eff.bassGain / 1.5),
      eff,
    };
  };

  return { read };
}
