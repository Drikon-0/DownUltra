/**
 * DownUltra — مسرح العرض: يوصّل الصوت (التقاط تلقائي)، يشغّل حلقة الطيف،
 * يدير القرص (لفّ متسارع، نبض، انفصال لوني) أو مكعّب النيون، وينقل المسرح بين
 * نافذة العرض العائمة والفتحة الملصقة داخل البطاقة (`data-stage`).
 *
 * ثلاث حالات عرض يديرها زر الفيديو: `video` ← `disc` (قرص عائم) ←
 * `docked` (ينزلق داخل المشغّل) ← `off`. الصوت لا ينقطع بينها: عنصر واحد
 * والحالة في المحرّك. كل قيم الرسم من `disc-prefs.ts` وتُقرأ كل إطار.
 */
import type { PlayerState } from "./engine";
import { createBands } from "./disc-bands";
import { createRing } from "./disc-render";
import { createCube3D, type CubePainter } from "./viz/cube3d";
import { discTuning } from "./disc-prefs";
import { tapFor, type Tap } from "./tap";
import { streamAudioElement } from "../../lib/stream";

export function installDiscStage(el: HTMLElement, get: () => PlayerState | null): void {
  const stage = el.querySelector<HTMLElement>(".plx-dstage");
  const canvas = el.querySelector<HTMLCanvasElement>(".plx-spec");
  const cubeCanvas = el.querySelector<HTMLCanvasElement>(".plx-cube");
  const disc = el.querySelector<HTMLElement>(".plx-dbig");
  const floatHost = el.querySelector<HTMLElement>(".plx-video");
  const dockHost = el.querySelector<HTMLElement>(".plx-dock-in");
  const video = el.querySelector<HTMLVideoElement>(".plx-media");
  const meters = el.querySelector<HTMLElement>(".plx-cmeter");
  if (!stage || !canvas || !disc || !floatHost || !dockHost || !video) return;

  const ring = createRing(canvas);
  const cube: CubePainter | null = cubeCanvas
    ? createCube3D(cubeCanvas, meters, Math.min(2, window.devicePixelRatio || 1))
    : null;
  const bands = createBands();
  const main = el.querySelector<HTMLImageElement>(".plx-dcover");
  const red = el.querySelector<HTMLImageElement>(".plx-dred");
  const cyan = el.querySelector<HTMLImageElement>(".plx-dcyan");
  const fallback = el.querySelector<HTMLElement>(".plx-dfallback");
  const grooves = el.querySelector<HTMLElement>(".plx-dgrooves");
  const freq = new Uint8Array(2048);
  const wave = new Uint8Array(4096);

  let lastPoster: string | null | undefined;
  let lastTitle = "";
  let angle = 0;
  let velocity = 0;
  let lastViz = "";
  let lastDiscSize = 0;
  let groovesOn: boolean | null = null;
  let last = performance.now();
  /** آخر مستوى كُتب في CSS — نفس سبب `bass.ts`: `--plx-bass`/`--plx-split`
   *  يقودان ظلاً وفلتراً بنصف قطر متغيّر، فالتحديث 60/ث ينفخ ذاكرة WebView2.
   *  الكتابة عند تغيّر مستوى (‎1/12‎) تُبقي الحركة وتحصر نسخ الظلّ. */
  let bassLevel = -1;
  let splitLevel = -1;
  /** ⚠️ «تقليل الحركة» في ويندوز (إطفاء «مؤثرات الحركة» في الإعدادات) كان
   *  يُجمّد المسرح كله: لا لفّ للقرص ولا نبض ولا دوران للمكعّب — فيبدو
   *  المشغّل ساكناً على أي جهاز أُطفئ فيه ذاك الخيار (شكوى المالك على الجهاز
   *  الآخر 2026-11-28). المسرح هو وظيفة البرنامج وله مفاتيحه الخاصة (سرعة
   *  اللفّ · النبض · الدوران · الانفصال)، فلا يُجمَّد تبعاً لثيم النظام. */

  const covers = (poster: string | null | undefined): void => {
    if (poster === lastPoster) return;
    lastPoster = poster;
    for (const img of [main, red, cyan]) {
      if (!img) continue;
      if (poster) {
        img.src = poster;
        img.hidden = false;
      } else {
        img.removeAttribute("src");
        img.hidden = true;
      }
    }
    if (fallback) fallback.hidden = !!poster;
  };

  /** نقل المسرح إلى الفتحة النشطة بلا إعادة بناء (الكانفس والقرص نفساهما). */
  const mount = (docked: boolean): void => {
    const host = docked ? dockHost : floatHost;
    if (stage.parentElement !== host) host.appendChild(stage);
    stage.dataset.dock = docked ? "1" : "0";
  };

  const frame = (now: number): void => {
    const dt = Math.min(0.1, Math.max(0.004, (now - last) / 1000));
    last = now;
    const s = get();
    const mode = s?.stage ?? "off";
    const visible = !!s?.open && (mode === "disc" || mode === "docked");
    // ملء الشاشة: المسرح يُعرض على النافذة كلها، فحتى الوضع الملصق يُنقل إلى
    // نافذة العرض (البطاقة مخفية في ملء الشاشة فلا مكان للفتحة الملصقة).
    const isFull = el.dataset.full === "1";
    // وكذلك وضع «المسرح فقط»: البطاقة مخفية فتبقى الفتحة الملصقة بلا مساحة
    const isSolo = el.dataset.solo === "1";
    mount(mode === "docked" && !isFull && !isSolo);
    if (s) covers(s.poster);
    stage.hidden = !visible;

    if (!visible || !s) {
      requestAnimationFrame(frame);
      return;
    }

    const playing = s.playing;
    const media = streamAudioElement() ?? video;
    // المحلّل يتبع المصدر الجاري: `tapFor` تقارن (الصفحة + الرابط) كل إطار،
    // فيُعاد البناء عند تبديل المقطع بدل رسم طيف المقطع السابق في ألبوم كامل
    // ⚡ ويبدأ **قبل** «تشغيل» (المسرح ظاهر والمقطع محمّل): نسخة الصوت تُنزَّل
    // أثناء انتظار المستخدم فتبدأ البيتات مع أول ثانية بدل انتظار yt-dlp بعدها.
    const page = s.clips[s.index]?.url ?? "";
    // الملفات المحلية تبقى كما كانت (تُحلَّل عند التشغيل وحده)، والروابط تبدأ فوراً
    const tap: Tap | null = playing || /^https?:/i.test(page) ? tapFor(media, page) : null;

    let real = false;
    let live: Tap | null = null;
    if (playing && tap) {
      tap.fast.getByteFrequencyData(freq);
      let sum = 0;
      for (let i = 0; i < freq.length; i += 1) sum += freq[i];
      real = sum > 0;
      if (real) {
        tap.fast.getByteTimeDomainData(wave);
        live = tap;
      }
    }
    if (real && tap) {
      bands.update(freq, tap.sampleRate / tap.fast.fftSize, dt);
    } else if (playing) {
      bands.fromWave(s.wave, s.dur > 0 ? s.time / s.dur : 0);
    }

    const tune = discTuning();
    if (grooves && tune.showVinylGrooves !== groovesOn) {
      groovesOn = tune.showVinylGrooves;
      grooves.hidden = !groovesOn;
    }
    const on = playing && real;
    const w = canvas.clientWidth || stage.clientWidth;
    const h = canvas.clientHeight || stage.clientHeight;
    const side = Math.min(w, h);

    // إن تعذّر إنشاء سياق WebGL نرسم القرص بدل مسرح فارغ
    const wantCube = tune.visualizer === "cube" && !!cube;
    if ((wantCube ? "cube" : "disc") !== lastViz) {
      lastViz = wantCube ? "cube" : "disc";
      stage.dataset.viz = lastViz;
    }

    const title = s.clips[s.index]?.name ?? "";
    if (title !== lastTitle) lastTitle = title;
    const analyser = live ? live.fast : null;

    if (wantCube && cube) {
      cube.paint(w, h, playing, dt, analyser, s.poster, lastTitle);
    } else {
      if (meters) meters.hidden = true;
      // القرص بقدر ٣٤٪ من الجانب الأقصر، مثل النموذج المرجعي — وفي ملء الشاشة
      // يكبر ليملأ النافذة بدل أن يبقى صغيراً في وسط شاشة كبيرة.
      const size = Math.round(side * (isFull || isSolo ? 0.62 : 0.34));
      if (size !== lastDiscSize) {
        lastDiscSize = size;
        disc.style.width = `${size}px`;
        disc.style.height = `${size}px`;
      }
      // نصف قطر القرص يُمرَّر للحلقة فتبدأ الموجة من حافته — وإلا في ملء الشاشة
      // (القرص 62%) تختفي القاعدة تحته وتظهر أطراف الموجة وحدها كأجنحة بعيدة.
      if (ring && w && h) {
        ring.paint(w, h, bands, on || playing, dt, live ? wave : null, size / 2);
      }
    }

    // ── لفّ القرص: سرعة تتسارع/تتباطأ (rpm × 6 درجة/ثانية) بلا قفزات ──
    const target = playing && tune.rpm > 0 ? tune.rpm * 6 : 0;
    velocity += (target - velocity) * Math.min(1, dt * 4.5);
    if (Math.abs(velocity) > 0.05) angle = (angle + velocity * dt) % 360;

    const pulse = playing ? bands.pulse : 0;
    const zoom = 1 + pulse * 0.055 * tune.kickPulse;
    disc.style.transform = `rotate(${angle.toFixed(2)}deg) scale(${zoom.toFixed(4)})`;

    // ── الانفصال اللوني: نسختا حمراء/سماوية تنزاحان مع الضربة ──
    const active = playing && tune.rgbSplitEnabled && pulse > 0.01;
    const burst = active ? Math.min(1.2, pulse * bands.rgb * tune.rgbSplitIntensity) : 0;
    const alpha = active ? Math.min(0.9, burst * tune.rgbSplitOpacity) : 0;
    const shift = burst * 10;
    const drift = bands.phase * 0.7;
    const dx = Math.cos(drift) * shift;
    const dy = Math.sin(drift) * shift;

    if (red) {
      red.style.opacity = alpha.toFixed(3);
      red.style.transform = `translate3d(${dx.toFixed(2)}px,${(-dy).toFixed(2)}px,0) scale(${(1 + burst * 0.14).toFixed(4)})`;
    }
    if (cyan) {
      cyan.style.opacity = alpha.toFixed(3);
      cyan.style.transform = `translate3d(${(-dx).toFixed(2)}px,${dy.toFixed(2)}px,0) scale(${(1 + burst * 0.1).toFixed(4)})`;
    }
    const bassStep = Math.round(Math.max(0, Math.min(1, pulse)) * 12);
    if (bassStep !== bassLevel) {
      bassLevel = bassStep;
      el.style.setProperty("--plx-bass", (bassStep / 12).toFixed(3));
    }
    const splitStep = Math.round(Math.max(0, Math.min(1, burst)) * 12);
    if (splitStep !== splitLevel) {
      splitLevel = splitStep;
      el.style.setProperty("--plx-split", (splitStep / 12).toFixed(3));
    }

    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
