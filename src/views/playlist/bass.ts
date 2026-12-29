/**
 * DownUltra — الحلقة الصغيرة فوق قرص البطاقة (بجانب الاسم): صارت **نفس** رسم
 * القرص الكبير لا رسماً ثانياً. نفس `disc-bands.ts` (٣٢٠ نقطة، باس/وسط/عالٍ،
 * ضبط تلقائي) ونفس `disc-render.ts` (المسار الملحوم والتدرّج القطاعي والتعبئة
 * والأنماط واللون) — فتغيير أي إعداد في الدرج يُرى على القرصين معاً.
 *
 * المصدر: طيف حقيقي من `tap.ts`، وإن تعذّر فمغلّف الموجة الحقيقية من النواة
 * (`PlayerState.wave`) — لا أرقام عشوائية.
 */
import type { PlayerState } from "./engine";
import { createBands } from "./disc-bands";
import { createRing } from "./disc-render";
import { discTuning } from "./disc-prefs";
import { tapFor } from "./tap";
import { streamAudioElement } from "../../lib/stream";

/** لوحة الحلقة (px) — تطابق `.plx-ring` في `player-extras.css`.
 *  76 لا 64: الرسم كان يبلغ حدّ اللوحة عند أقوى ضربة باس فيبدو مقطوعاً
 *  مستقيماً؛ الـ12px الإضافية تُبقي الذروة **والهالة** داخل اللوحة. */
const SIZE = 76;

export function installBass(el: HTMLElement, get: () => PlayerState | null): void {
  // لا تجميد تبعاً لـ«تقليل الحركة» في ويندوز: الحلقة جزء من المسرح (انظر
  // التعليق في `discstage.ts`) — كانت لا تُركَّب أصلاً فتبدو البطاقة ميتة.
  const canvas = el.querySelector<HTMLCanvasElement>(".plx-ring");
  const ring = canvas ? createRing(canvas) : null;
  const video = el.querySelector<HTMLVideoElement>(".plx-media");
  const bands = createBands();
  const freq = new Uint8Array(2048);

  let last = performance.now();
  /** آخر مستوى كُتب في CSS: `--plx-bass` يقود box-shadow/فلتراً نصف قطرهما
   *  يتغيّر مع القيمة، فكتابته كل إطار (60/ث) تُنتج نسخة ظلّ جديدة في كل
   *  إطار ولا تُحرَّر ⇒ نموّ ذاكرة WebView2 بلا سقف. نكتب عند تغيّر مستوى
   *  محسوس فقط (‎1/12‎) فيصير عدد نسخ الظلّ محدوداً والحركة نفسها كما هي. */
  let level = -1;

  /** العنصر الذي يحمل الصوت فعلاً: صوت البثّ المنفصل إن وُجد وإلا الفيديو. */
  const activeMedia = (): HTMLMediaElement | null => streamAudioElement() ?? video;

  const frame = (now: number): void => {
    requestAnimationFrame(frame);
    // الحلقة 64px لا تحتاج 60 إطاراً: 30 تكفي وتنصّف تخصيصات الرسم. والبطاقة
    // المغلقة لا ترسم شيئاً إطلاقاً (كانت ترسم حلقة مخفية 60 مرة/ثانية).
    if (now - last < 33) return;
    const dt = Math.min(0.1, Math.max(0.004, (now - last) / 1000));
    last = now;
    const s = get();
    if (!s?.open) return;
    const on = s.playing;
    const m = activeMedia();
    const page = s?.clips[s.index]?.url ?? "";
    // `tapFor` تقارن المصدر كل إطار وتُعيد المحلّل للمقطع الجاري وحده.
    // ⚡ الالتقاط يبدأ **قبل** الضغط على «تشغيل» (البطاقة مفتوحة والمقطع
    // محمّل): نسخة الصوت تُنزَّل في أثناء انتظار المستخدم فتصير البيتات
    // جاهزة مع أول ثانية — كانت تنتظر بدء الصوت ثم تنتظر yt-dlp والتنزيل
    // فيبقى القرص ساكناً ثواني (شكوى «يأخذ فترة ليظهر»).
    const tap = m && (on || /^https?:/i.test(page)) ? tapFor(m, page) : null;

    let real = false;
    if (on && tap) {
      tap.fast.getByteFrequencyData(freq);
      let sum = 0;
      for (let i = 0; i < freq.length; i += 1) sum += freq[i];
      real = sum > 0;
      if (real) bands.update(freq, tap.sampleRate / tap.fast.fftSize, dt);
    }
    if (!real) {
      if (on && s) bands.fromWave(s.wave, s.dur > 0 ? s.time / s.dur : 0);
      else bands.fromWave(null, 0);
    }

    const shown = Math.max(0, Math.min(1, bands.pulse * Math.max(0, discTuning().pulse)));
    const step = Math.round(shown * 12);
    if (step !== level) {
      level = step;
      el.style.setProperty("--plx-bass", (step / 12).toFixed(3));
    }
    const w = canvas?.clientWidth || SIZE;
    ring?.paint(w, w, bands, on, dt, null);
  };
  requestAnimationFrame(frame);
}
