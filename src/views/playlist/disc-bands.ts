/**
 * DownUltra — تحليل طيف القرص: منقول حرفياً من النموذج المرجعي.
 *
 * ثلاثة نطاقات تُعاير كل واحدة من مداها الترددي (باس ٣٠..`bassMaxHz`، وسط حتى
 * ٢٤٠٠Hz، عالي حتى ٩٨٠٠Hz)، تُقسَّم على ٣٢٠ زاوية في التخطيط الملحوم (أو
 * `barCount` في المرتّب)، وتُشكَّل بوزن القطاع وحدّه، ثم تُنعَّم بصعود/هبوط
 * منفصلين. ضبط تلقائي يعدّل الحساسية/التباين/البوابة/المعايرات من المقطع
 * نفسه، ومظروف باس (pulse) بهجوم فوري وهبوط أُسّي يقود الزوم والانفصال.
 */
import { POINTS, angleAt, bassMask, clamp, geometry, smoothstep, softPeak, weights, type Role } from "./disc-geom";
import { discTuning, type DiscPrefs } from "./disc-prefs";
import { autoLive } from "./disc-live";

const MID_MAX = 2400;
const HIGH_MAX = 9800;

export type DiscBands = {
  bass: Float32Array;
  mid: Float32Array;
  high: Float32Array;
  /** عدد النقاط المرسومة. */
  readonly count: number;
  /** مظروف الكيك (0..~1.4). */
  readonly pulse: number;
  /** شدّة الانفصال اللوني المتكيّفة. */
  readonly rgb: number;
  /** طور النبضة (يتقدّم مع كل ضربة) — زاوية انزياح الانفصال اللوني. */
  readonly phase: number;
  readonly gains: { bass: number; mid: number; high: number };
  update(freq: Uint8Array, hzPerBin: number, dt: number): void;
  fromWave(wave: number[] | null, ratio: number): void;
};

function interp(freq: Uint8Array, bin: number): number {
  const max = freq.length - 1;
  const at = clamp(bin, 1, max);
  const b0 = Math.floor(at);
  const b1 = Math.min(max, b0 + 1);
  const f = at - b0;
  return (freq[b0] * (1 - f) + freq[b1] * f) / 255;
}

export function createBands(): DiscBands {
  const bass = new Float32Array(POINTS);
  const mid = new Float32Array(POINTS);
  const high = new Float32Array(POINTS);
  const floorBass = new Float32Array(POINTS);
  const floorMid = new Float32Array(POINTS);
  const floorHigh = new Float32Array(POINTS);
  const scratch = new Float32Array(POINTS);

  const gains = { bass: 1, mid: 1, high: 1 };
  let pulse = 0;
  let bassFloor = 0.05;
  let rgb = 0.95;
  let count = POINTS;
  let phase = 0;

  const seed = discTuning();
  gains.bass = seed.bassGain;
  gains.mid = seed.midGain;
  gains.high = seed.highGain;
  let sens = seed.sensitivity;
  let bassGain = seed.bassGain;
  let bassDecay = seed.bassDecay;
  let midGain = seed.midGain;
  let highGain = seed.highGain;
  let gate = seed.noiseGate;
  let contrast = seed.contrastCurve;
  let autoPeak = 0.55;
  let autoBassAvg = 0.25;
  let autoBassPeak = 0.55;
  let autoMidAvg = 0.22;
  let autoHighAvg = 0.14;
  let autoFloor = 0.04;
  let beatAt = 0;
  let beatGap = 0.48;
  let above = false;

  /**
   * عيّنة نطاق على كل زاوية: موقع التردد من `u` داخل الدور (أُسّي)، والطاقة
   * قمة/متوسط، تُبوَّب ثم تُقارَن بأرضية النطاق (فيُبرز العابر) وتُشكَّل
   * بالتباين والمعايرة والحساسية ونبضة الباس، ثم تُنعَّم حلقيّاً.
   */
  const sample = (
    role: Role,
    freq: Uint8Array,
    hz: number,
    dt: number,
    out: Float32Array,
    floor: Float32Array,
    gain: number,
    gateNow: number,
    curve: number,
    n: number,
    geom: ReturnType<typeof geometry> | null,
    decayDown: number | undefined,
    pulseGain: number,
    p: DiscPrefs,
  ): void => {
    const half = p.mirror ? Math.floor(n / 2) : n;
    const safeMin = role === "bass" ? 30 : role === "mid" ? Math.max(25, p.bassMaxHz) : MID_MAX;
    const complement = !!geom;
    const safeMax =
      role === "bass" && complement
        ? Math.max(safeMin + 40, p.bassMaxHz * 1.45, 210)
        : role === "bass"
          ? Math.max(safeMin + 20, p.bassMaxHz)
          : role === "mid"
            ? MID_MAX
            : HIGH_MAX;
    const riseRate =
      role === "bass" ? Math.min(1, dt * 0.85) : role === "mid" ? Math.min(1, dt * 0.65) : Math.min(1, dt * 0.55);
    const fallRate = Math.min(1, dt * 11);
    const sustainMix = role === "bass" ? 0.42 : 0.46;
    const pulseMix = role === "bass" ? 1.15 : role === "mid" ? 0.82 : 0.65;
    const roleContrast = Math.max(1.05, curve * (role === "bass" ? 1.05 : role === "mid" ? 0.98 : 1.02));

    for (let i = 0; i < n; i += 1) {
      const theta = angleAt(i, n);
      let normPos: number;
      let contour = 1;

      if (complement && geom) {
        const w = weights(theta, geom);
        normPos = role === "bass" ? w.uBass : role === "mid" ? w.uMid : w.uHigh;
        if (role === "bass") {
          contour =
            geom.roles.flanks === "bass"
              ? 0.52 + 0.48 * smoothstep(0, 0.16, w.uBass) * (1 - smoothstep(0.84, 1, w.uBass))
              : 0.56 + 0.44 * (1 - smoothstep(0.78, 1, w.uBass));
        }
      } else {
        const idx = p.mirror ? (i < half ? i : n - 1 - i) : i;
        normPos = idx / Math.max(1, half);
      }

      const f0 = safeMin * Math.pow(safeMax / safeMin, clamp(normPos, 0, 0.96));
      const f1 = safeMin * Math.pow(safeMax / safeMin, clamp(normPos + 0.04, 0.04, 1));
      const bin0 = f0 / hz;
      const bin1 = f1 / hz;

      let energy = 0;
      if (bin1 - bin0 < 1.8) {
        const v0 = interp(freq, bin0);
        const vMid = interp(freq, (bin0 + bin1) * 0.5);
        const v1 = interp(freq, bin1);
        energy = Math.max(v0, vMid, v1) * 0.78 + ((v0 + vMid + v1) / 3) * 0.22;
      } else {
        const b0 = Math.max(1, Math.floor(bin0));
        const b1 = Math.min(freq.length - 1, Math.max(b0, Math.ceil(bin1)));
        let peak = 0;
        let sum = 0;
        for (let b = b0; b <= b1; b += 1) {
          const v = freq[b] / 255;
          if (v > peak) peak = v;
          sum += v;
        }
        energy = peak * 0.78 + (sum / Math.max(1, b1 - b0 + 1)) * 0.22;
      }

      const wide = gateNow * 0.65;
      const clean = Math.max(0, (energy - wide) / Math.max(0.05, 1 - wide));
      floor[i] += (clean - floor[i]) * (clean > floor[i] ? riseRate : fallRate);
      const attack = Math.max(0, clean - floor[i]);
      const signal = clean * sustainMix + attack * pulseMix;
      const raw = Math.pow(signal, roleContrast) * gain * sens * pulseGain;
      let val = Math.min(1.65, raw) * contour;
      if (!complement && role === "bass") val *= bassMask(theta, p);
      scratch[i] = val;
    }

    const attackRate = role === "bass" ? 0.9 : role === "mid" ? 0.84 : 0.8;
    const decayRate = decayDown ?? Math.max(0.08, 0.35 * (1 - p.smoothing * 0.7));
    const blend = role === "bass" ? 0.05 : role === "mid" ? 0.14 : 0.2;
    const center = 1 - blend * 2;
    for (let i = 0; i < n; i += 1) {
      const target =
        scratch[(i - 1 + n) % n] * blend + scratch[i] * center + scratch[(i + 1) % n] * blend;
      out[i] += (target - out[i]) * (target > out[i] ? attackRate : decayRate);
    }
  };

  const update = (freq: Uint8Array, hz: number, dt: number): void => {
    const p = discTuning();
    const complement = p.ringLayout === "complementary";
    const n = complement ? POINTS : clamp(Math.round(p.barCount), 32, 160);
    count = n;
    const geom = complement ? geometry(p) : null;

    const bStart = Math.max(1, Math.floor(32 / hz));
    const bSplit = Math.max(bStart + 1, Math.floor((p.bassMaxHz * 0.55) / hz));
    const bEnd = Math.min(freq.length - 1, Math.ceil(p.bassMaxHz / hz));
    const mEnd = Math.min(freq.length - 1, Math.ceil(MID_MAX / hz));
    const hEnd = Math.min(freq.length - 1, Math.ceil(HIGH_MAX / hz));
    let lowSum = 0,
      lowN = 0,
      punchSum = 0,
      punchN = 0,
      midSum = 0,
      midN = 0,
      highSum = 0,
      highN = 0;
    let peak = 0;
    let lowFloor = 1;

    for (let b = bStart; b <= bEnd; b += 1) {
      const v = freq[b] / 255;
      if (v > peak) peak = v;
      if (b <= bSplit) {
        lowSum += v;
        lowN += 1;
      } else {
        punchSum += v;
        punchN += 1;
      }
    }
    for (let b = bEnd + 1; b <= mEnd; b += 1) {
      const v = freq[b] / 255;
      if (v > peak) peak = v;
      midSum += v;
      midN += 1;
      if (v < lowFloor) lowFloor = v;
    }
    for (let b = mEnd + 1; b <= hEnd; b += 1) {
      const v = freq[b] / 255;
      highSum += v;
      highN += 1;
      if (v < lowFloor) lowFloor = v;
    }
    if (lowFloor > 0.99) lowFloor = 0;

    const sub = lowN ? lowSum / lowN : 0;
    const punch = punchN ? punchSum / punchN : 0;
    const instantBass = sub * 0.55 + punch * 0.45;
    const instantMid = midN ? midSum / midN : 0;
    const instantHigh = highN ? highSum / highN : 0;

    if (p.autoTune && peak > 0.02) {
      autoPeak += (peak - autoPeak) * Math.min(1, dt * (peak > autoPeak ? 1.8 : 0.25));
      autoFloor += (lowFloor - autoFloor) * Math.min(1, dt * (lowFloor < autoFloor ? 1.5 : 0.35));
      autoBassAvg += (instantBass - autoBassAvg) * Math.min(1, dt * 0.7);
      autoBassPeak += (instantBass - autoBassPeak) * Math.min(1, dt * (instantBass > autoBassPeak ? 2.2 : 0.22));
      autoMidAvg += (instantMid - autoMidAvg) * Math.min(1, dt * 0.7);
      autoHighAvg += (instantHigh - autoHighAvg) * Math.min(1, dt * 0.7);

      const thresh = Math.max(0.18, autoBassAvg * 1.28);
      const now = performance.now();
      if (instantBass > thresh && !above) {
        above = true;
        if (beatAt > 0) {
          const gap = (now - beatAt) / 1000;
          if (gap >= 0.24 && gap <= 1.2) beatGap += (gap - beatGap) * 0.22;
        }
        beatAt = now;
      } else if (instantBass < thresh * 0.82) {
        above = false;
      }

      const crest = autoBassPeak / Math.max(0.06, autoBassAvg);
      const adapt = Math.min(1, dt * 1.4);
      sens += (clamp(0.76 / Math.max(0.22, autoPeak), 0.75, 1.8) - sens) * adapt;
      gate += (clamp(autoFloor * 1.35 + 0.03, 0.03, 0.25) - gate) * adapt;
      contrast += (clamp(2.2 - (crest - 1.15) * 0.4, 1.45, 2.2) - contrast) * adapt;
      bassGain += (clamp(1.12 + (0.36 / Math.max(0.18, autoBassPeak)) * 0.34, 1.05, 1.68) - bassGain) * adapt;
      bassDecay += (clamp(2.4 / Math.max(0.28, beatGap), 2.8, 7.6) - bassDecay) * adapt;
      midGain += (clamp((autoBassAvg / Math.max(0.06, autoMidAvg)) * 0.38, 0.5, 1.05) - midGain) * adapt;
      highGain += (clamp((autoBassAvg / Math.max(0.04, autoHighAvg)) * 0.28, 0.38, 0.85) - highGain) * adapt;
      rgb += (clamp(0.78 + (crest - 1.1) * 0.42, 0.7, 1.4) - rgb) * adapt;
    } else if (!p.autoTune) {
      sens = p.sensitivity;
      bassGain = p.bassGain;
      bassDecay = p.bassDecay;
      midGain = p.midGain;
      highGain = p.highGain;
      gate = p.noiseGate;
      contrast = p.contrastCurve;
      rgb = p.rgbSplitIntensity;
    }

    // ٣. مظروف الباس: أرضية متكيّفة + هجوم فوري + هبوط أُسّي بسرعة الإيقاع
    if (instantBass < bassFloor) bassFloor += (instantBass - bassFloor) * Math.min(1, dt * 4.0);
    else bassFloor += (instantBass - bassFloor) * Math.min(1, dt * 1.15);

    const transient = Math.max(0, instantBass - bassFloor * 0.62);
    const gated = Math.max(0, (transient - gate * 0.5) / Math.max(0.05, 1 - gate * 0.5));
    const target = Math.min(1.25, Math.pow(gated, Math.max(1, contrast * 0.88)) * bassGain * sens * 1.4);
    if (target > pulse) {
      pulse += (target - pulse) * 0.74;
      phase = (phase + 0.55) % (Math.PI * 2);
    } else {
      pulse *= Math.exp(-dt * bassDecay);
      if (pulse < 0.002) pulse = 0;
    }

    gains.bass = bassGain;
    gains.mid = midGain;
    gains.high = highGain;

    autoLive.sensitivity = sens;
    autoLive.contrastCurve = contrast;
    autoLive.noiseGate = gate;
    autoLive.bassGain = bassGain;
    autoLive.bassDecay = bassDecay;
    autoLive.midGain = midGain;
    autoLive.highGain = highGain;
    autoLive.rgbSplitIntensity = rgb;
    autoLive.smoothing = p.smoothing;
    autoLive.active = p.autoTune;
    autoLive.pulse = pulse;

    const bassNaturalDecay = clamp(bassDecay * 0.068, 0.12, 0.42);
    const bassPulseGain = 0.74 + 0.52 * Math.min(1.1, pulse);
    sample("bass", freq, hz, dt, bass, floorBass, bassGain, gate * 0.85, contrast, n, geom, bassNaturalDecay, bassPulseGain, p);
    sample("mid", freq, hz, dt, mid, floorMid, midGain, gate, contrast, n, geom, undefined, 1, p);
    sample("high", freq, hz, dt, high, floorHigh, highGain, gate * 0.75, contrast, n, geom, undefined, 1, p);
  };

  const fromWave = (wave: number[] | null, ratio: number): void => {
    const live = discTuning();
    count = live.ringLayout === "complementary" ? POINTS : clamp(Math.round(live.barCount), 32, 160);
    if (!wave || wave.length < 8) {
      bass.fill(0);
      mid.fill(0);
      high.fill(0);
      pulse = 0;
      return;
    }
    const at = Math.round(clamp(ratio, 0, 1) * (wave.length - 1));
    let env = 0;
    for (let i = 0; i < POINTS; i += 1) {
      const back = Math.round((i / POINTS) * 26);
      const v = (wave[clamp(at - back, 0, wave.length - 1)] ?? 0) / 100;
      if (v > env) env = v;
      const shaped = smoothstep(0.18, 0.8, v);
      bass[i] = shaped;
      mid[i] = shaped * 0.75;
      high[i] = shaped * 0.55;
    }
    pulse += (clamp((env - 0.35) / 0.55, 0, 1) - pulse) * 0.35;
  };

  return {
    bass,
    mid,
    high,
    get count() {
      return count;
    },
    get pulse() {
      return pulse;
    },
    get rgb() {
      return rgb;
    },
    get phase() {
      return phase;
    },
    gains,
    update,
    fromWave,
  };
}

export { softPeak };
