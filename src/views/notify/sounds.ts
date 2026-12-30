/**
 * DownUltra — أصوات إشعار الاكتمال (Web Audio، بلا ملفات صوتية).
 * أربع نغمات يختار منها المستخدم، بمستوى صوت يتحكم به (0..100).
 * ⚠️ مشترك: يستورده عرض الإشعار وعرض الإعدادات (معاينة) — لا يستورد عرضاً.
 */

export const SOUND_IDS = ["chime", "bell", "pop", "alert"] as const;
export type SoundId = (typeof SOUND_IDS)[number];

type Note = {
  /** ترددات Hz */
  freq: number;
  /** بداية النغمة بالثواني من لحظة التشغيل */
  at: number;
  /** مدة النغمة */
  dur: number;
  type: OscillatorType;
  /** سعة النغمة قبل مفتاح الصوت العام */
  gain: number;
};

/** كل صوت = قائمة نغمات صغيرة؛ النغمة الأولى هي بصمتها. */
const VOICES: Record<SoundId, Note[]> = {
  // الأربع نغمات الصاعدة (نفس فكرة النسخة القديمة) لكن أعلى وأوضح
  chime: [
    { freq: 523.25, at: 0, dur: 0.34, type: "sine", gain: 0.3 },
    { freq: 659.25, at: 0.09, dur: 0.34, type: "sine", gain: 0.3 },
    { freq: 783.99, at: 0.18, dur: 0.36, type: "sine", gain: 0.3 },
    { freq: 1046.5, at: 0.27, dur: 0.5, type: "sine", gain: 0.32 },
  ],
  // جرس دافئ: نغمتان بذيل طويل
  bell: [
    { freq: 880, at: 0, dur: 0.7, type: "triangle", gain: 0.32 },
    { freq: 1320, at: 0.02, dur: 0.85, type: "sine", gain: 0.2 },
  ],
  // نبضة قصيرة حديثة
  pop: [{ freq: 660, at: 0, dur: 0.12, type: "sine", gain: 0.42 }],
  // تنبيه ثلاثي واضح
  alert: [
    { freq: 988, at: 0, dur: 0.12, type: "square", gain: 0.16 },
    { freq: 1319, at: 0.13, dur: 0.12, type: "square", gain: 0.16 },
    { freq: 988, at: 0.26, dur: 0.16, type: "square", gain: 0.16 },
  ],
};

/** الصوت المطلوب إن كان معروفاً وإلا الأول. */
export function isSoundId(v: string): v is SoundId {
  return (SOUND_IDS as readonly string[]).includes(v);
}

/**
 * تشغيل الصوت. `volume` نسبة 0..100 — كان المستوى الثابت الخافت (‎0.07‎)
 * سبباً في أن الإشعار «بلا صوت» عملياً، فصار المفتاح الرئيسي بيد المستخدم.
 */
export function playSound(voice: string, volume: number): void {
  const id: SoundId = isSoundId(voice) ? voice : "chime";
  const level = Math.max(0, Math.min(100, Math.round(volume))) / 100;
  if (level <= 0) return;
  try {
    const Ctx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    // نافذة الإشعار بلا أي نقرة: أي سياسة تشغيل قد تُبقي السياق معلّقاً.
    // resume() بعد إنشائه يضمن بدء التشغيل فور السماح به (والنغمات مجدولة
    // على currentTime، فتبقى في مكانها حتى لو تأخّر البدء).
    if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
    const master = ctx.createGain();
    // منحنى سمعي: 50% أوضح بكثير من ضعف 25%
    master.gain.value = 0.25 + 0.75 * level;
    master.connect(ctx.destination);
    const notes = VOICES[id];
    let end = 0;
    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = n.type;
      osc.frequency.value = n.freq;
      const start = ctx.currentTime + n.at;
      const stop = start + n.dur;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(n.gain, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, stop);
      osc.connect(gain);
      gain.connect(master);
      osc.start(start);
      osc.stop(stop + 0.02);
      end = Math.max(end, n.at + n.dur);
    }
    window.setTimeout(() => void ctx.close().catch(() => undefined), (end + 0.4) * 1000);
  } catch {
    /* بلا صوت: لا نُفشل الإشعار أبداً */
  }
}
