/**
 * DownUltra — بثّ الأونلاين المشترك بين نافذة الاختيار ومشغّل البلاي ليست:
 * جلب زوج الروابط (فيديو + صوت منفصل DASH) مع ذاكرة 20 دقيقة، وربط الصوت
 * بـ`<video>` واحد، ودعم `.mpd` عبر dashjs (WebView2 لا يشغّل DASH أصلاً).
 * ⚠️ مشترك في lib/: لا يستورد أي عرض (حتى لا يستورد عرضٌ عرضاً آخر).
 */
import { previewUrl, type PreviewUrls } from "./ipc/download";
import type { Player as DashPlayer } from "dashjs";

export type { PreviewUrls };

/** صلاحية رابط البثّ المخزَّن: روابط googlevideo تنتهي بعد ساعات،
 *  و‎20‎ دقيقة نافذة آمنة تفصل «تنقّل بلا انتظار» عن «رابط ميت». */
const TTL_MS = 20 * 60 * 1000;

type Hit = { urls: PreviewUrls; at: number };
const cache = new Map<string, Hit>();
const inflight = new Map<string, Promise<PreviewUrls>>();

function fresh(key: string): PreviewUrls | null {
  const hit = cache.get(key);
  return hit && Date.now() - hit.at < TTL_MS ? hit.urls : null;
}

/** إبطال كل روابط مقطع المخزَّنة: فشل التشغيل بها يعني أن صلاحيتها انتهت
 *  قبل موعدها. */
export function resetStream(url: string): void {
  for (const key of [...cache.keys()]) if (key.endsWith(`|${url}`)) cache.delete(key);
}

/** روابط بثّ لمقطع: الطلب أثناء التهيئة يركب على الوعد نفسه.
 *  `height` سقف جودة العرض و`merged` ملف واحد فيه الصوت — كلاهما جزء من مفتاح
 *  الذاكرة كي لا تختلط الجودتان/النوعان. */
export function streamUrls(
  url: string,
  height?: number,
  merged = false,
): Promise<PreviewUrls> {
  const key = `${merged ? "m" : "s"}|${height ?? 0}|${url}`;
  const known = fresh(key);
  if (known) return Promise.resolve(known);
  const running = inflight.get(key);
  if (running) return running;
  const job = previewUrl(url, height, merged).then((urls) => {
    cache.set(key, { urls, at: Date.now() });
    return urls;
  });
  inflight.set(key, job);
  return job.finally(() => inflight.delete(key));
}

let dash: DashPlayer | null = null;
let audio: HTMLAudioElement | null = null;
let owner: HTMLVideoElement | null = null;
/** بصمة المصدر المرتبط حالياً — إعادة الرسم كانت تُعيد ربط البثّ نفسه فتعيد
 *  تحميله من الصفر وتقطع التشغيل (شكوى «الاستعراض يُعاد من البداية»). */
let attachedKey = "";
/** فكّ ربط الصوت المرافق — بدونه تبقى مستمعات قديمة تُعيد تشغيل عناصر
 *  صوتية يتيمة مع كل «play» فتتراكم الأصوات (تشخيص 2026-11-21). */
let unbind: (() => void) | null = null;
/** رقم جيل الربط: كل فكّ ربط يُبطِل الطلبات المعلّقة التي بدأت قبله.
 *  بلا هذا الحاجز كان تبديل سريع لمقطعين يترك طلباً قديماً يكمل بعد
 *  `await` (فحص CORS) فيُنشئ مصدره/عنصره الصوتي فوق الجديد ⇒ صوت مقطعين
 *  متداخلين (تشخيص المالك 2026-11-26). */
let gen = 0;

/** مضيفات الوسائط التي قد نفحص CORS لها (تحليل صوت حقيقي بلا نسخة ثانية).
 *  لا نضع crossOrigin إلا بعد نجاح الفحص، وإلا فشل تحميل الوسائط كلها. */
const CORS_HOST = /(^|\.)googlevideo\.com$/i;
/** مقيس فعلياً 2026-11-23: googlevideo لا يرسل `Access-Control-Allow-Origin`
 *  حتى مع `Origin` (‎302 ثم 206 بلا الترويسة). فلا فحص ولا crossOrigin لها:
 *  الفحص كان سيؤخّر بدء البثّ بلا فائدة، والتحليل يستحيل بلا وسيط. */
const CORS_CLOSED = /(^|\.)googlevideo\.com$/i;

export function corsEligible(url: string): boolean {
  try {
    return CORS_HOST.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** فحص CORS قبل ربط المصدر: طلب بايت واحد. لا نضع `crossOrigin` إلا إذا
 *  نجح، وإلا فشل تحميل الوسائط كلها (سبب «تعذّر تشغيل الملف» سابقاً).
 *  النتيجة مخزّنة لكل رابط. */
const probes = new Map<string, Promise<boolean>>();
function corsProbe(url: string): Promise<boolean> {
  if (!corsEligible(url) || CORS_CLOSED.test(url)) return Promise.resolve(false);
  const hit = probes.get(url);
  if (hit) return hit;
  // HEAD طلب بسيط (بلا preflight) ولا ينزّل الجسد: يكفي لمعرفة وجود ACAO.
  // مهلة قصيرة: لا نؤخّر بدء التشغيل إن كان المصدر بطيئاً في الرد.
  const ac = new AbortController();
  const timer = window.setTimeout(() => ac.abort(), 700);
  const job = fetch(url, { method: "HEAD", mode: "cors", cache: "no-store", signal: ac.signal })
    .then(() => true)
    .catch(() => false)
    .finally(() => window.clearTimeout(timer));
  probes.set(url, job);
  return job;
}

/** إيقاف البثّ الحالي: dash + الصوت المرافق (لا يمسّ `<video>` نفسه). */
export function detachStream(): void {
  gen += 1;
  if (dash) {
    try {
      dash.destroy();
    } catch {
      /* المشغّل انتهى أصلاً */
    }
    dash = null;
  }
  if (unbind) {
    unbind();
    unbind = null;
  }
  if (audio) {
    audio.pause();
    audio.remove();
    audio = null;
  }
  owner = null;
  attachedKey = "";
}

/** زوج الصوت: عنصر audio مخفي يتبع `<video>` (DASH يفصل الصوت عن الفيديو). */
function pairAudio(video: HTMLVideoElement, url: string, cors: boolean): void {
  // عنصر صوت واحد فقط في عمر النافذة: أي زوج سابق يُفكّ قبل إنشاء الجديد،
  // فلا يبقى عنصر يتيم يواصل تشغيل المقطع السابق فوق الجاري.
  if (unbind) {
    unbind();
    unbind = null;
  }
  if (audio) {
    audio.pause();
    audio.remove();
    audio = null;
  }
  const el = document.createElement("audio");
  el.hidden = true;
  el.preload = "auto";
  if (cors) el.crossOrigin = "anonymous";
  el.src = url;
  video.parentElement?.appendChild(el);
  audio = el;
  /** فرق أقل من نصف ثانية غير محسوس؛ ما فوقه يُعاد ضبطه — لكن ليس أثناء
   *  التخزين المؤقت (القفز حينها يقطع الصوت بدل أن يصلحه). */
  const MAX_DRIFT = 0.8;
  const alive = (): boolean => el.isConnected && video.isConnected;
  /** السرعة على عنصر الفيديو وحده لا تصل للصوت المنفصل — فتسريع الفيديو
   *  كان يسبق صوتاً على 1× (طلب المالك 2026-11-21). */
  const syncRate = (): void => {
    if (el.playbackRate !== video.playbackRate) el.playbackRate = video.playbackRate;
  };
  /** إعادة الصوت إلى موضع الفيديو (بالقفز لا بالانتظار). */
  const align = (force = false): void => {
    // قبل البيانات الوصفية لا موضع معروف: الضبط يرمي أو يُجعَل معلّقاً
    if (el.readyState < 2) return;
    if (!force && (el.seeking || el.readyState < 3)) return;
    if (!force && Math.abs(el.currentTime - video.currentTime) < MAX_DRIFT) return;
    try {
      el.currentTime = video.currentTime;
    } catch {
      /* لم يصبح قابلاً للبحث بعد */
    }
  };
  /** تشغيل الصوت المرافق **مع إعادة المحاولة**: محاولة واحدة مرفوضة (سياسة
   *  التشغيل التلقائي) كانت تُسكت المقطع إلى الأبد لأن الحارس كان يتخطّى
   *  صوتاً متوقفاً — وهو سبب «الاستعراض بلا صوت» في نافذة الاختيار.
   *  ⚠️ القفز (`force`) للتشغيل الأول فقط: كان كل حدث `playing` بعد كل
   *  تخزين مؤقت يعيد ضبط موضع الصوت فيبدأ تحميله من جديد — سبب «يتقطع». */
  const resume = (force = false): void => {
    if (!alive() || video.paused || video.ended) return;
    if (force) align(true);
    else align();
    if (el.paused) void el.play().catch(() => undefined);
  };
  const onPlay = (): void => resume(true);
  /** استئناف بلا قفز: بعد انقطاع التخزين المؤقت يكفي التشغيل. */
  const onPlaying = (): void => resume();
  const onPause = (): void => el.pause();
  const onSeek = (): void => {
    align(true);
    resume();
  };
  const onRate = (): void => {
    syncRate();
    align();
  };
  const onVolume = (): void => {
    el.volume = video.volume;
    el.muted = video.muted;
  };
  const onMeta = (): void => align(true);
  const onGesture = (): void => resume();
  syncRate();
  onVolume();
  el.addEventListener("loadedmetadata", onMeta);
  el.addEventListener("canplay", onGesture);
  // أي تفاعل في النافذة يمنح تصريح التشغيل المرفوض سابقاً
  document.addEventListener("pointerdown", onGesture, true);
  document.addEventListener("keydown", onGesture, true);
  video.addEventListener("play", onPlay);
  video.addEventListener("playing", onPlaying);
  video.addEventListener("pause", onPause);
  video.addEventListener("seeking", onSeek);
  video.addEventListener("seeked", onSeek);
  video.addEventListener("ended", onPause);
  video.addEventListener("emptied", onPause);
  video.addEventListener("ratechange", onRate);
  video.addEventListener("volumechange", onVolume);
  /** حارس الانجراف: يصحّح التأخير المتراكم **ويُعيد تشغيل صوتاً توقّف** —
   *  لا صمت دائم بعد محاولة تشغيل واحدة فاشلة. */
  const guard = window.setInterval(() => {
    if (!alive()) {
      stop();
      return;
    }
    if (video.paused) return;
    if (el.paused) {
      resume();
      return;
    }
    // تخزين مؤقت جارٍ: لا نقفز فوقه فيبدو الصوت متقطعاً
    if (el.seeking || el.readyState < 3) return;
    syncRate();
    align();
  }, 1200);
  // كل مستمع يُفكّ عند تبديل المقطع/البثّ: لا عنصر صوتي يتيم يستأنف التشغيل
  const stop = (): void => {
    window.clearInterval(guard);
    el.removeEventListener("loadedmetadata", onMeta);
    el.removeEventListener("canplay", onGesture);
    document.removeEventListener("pointerdown", onGesture, true);
    document.removeEventListener("keydown", onGesture, true);
    video.removeEventListener("play", onPlay);
    video.removeEventListener("playing", onPlaying);
    video.removeEventListener("pause", onPause);
    video.removeEventListener("seeking", onSeek);
    video.removeEventListener("seeked", onSeek);
    video.removeEventListener("ended", onPause);
    video.removeEventListener("emptied", onPause);
    video.removeEventListener("ratechange", onRate);
    video.removeEventListener("volumechange", onVolume);
    el.pause();
    el.removeAttribute("src");
    el.load();
    el.remove();
  };
  unbind = stop;
}

/** هل الصوت المرافق يعمل الآن؟ (مسار الفيديو قد يفشل وحده فلا خطأ كاذب). */
export function streamAudioLive(): boolean {
  return !!audio && !audio.paused && audio.currentTime > 0.1;
}

/** عنصر الصوت المرافق للبثّ الحالي (للطيف) أو null إن كان الصوت في الفيديو. */
export function streamAudioElement(): HTMLAudioElement | null {
  return audio;
}

/** إرسال البثّ: مباشر في `<video>`، أو زوج متزامن، أو dashjs لبيان `.mpd`.
 *  الربط نفسه مرّتين لنفس العنصر يُتجاهل — إعادة الرسم كانت تُعيد تحميل
 *  المصدر من الصفر وتقطع التشغيل بدل أن تكمله. */
export async function attachStream(
  video: HTMLVideoElement,
  p: PreviewUrls,
  analyze = false,
): Promise<void> {
  const key = `${p.video}\n${p.audio ?? ""}`;
  if (owner === video && key === attachedKey) {
    if (!video.paused) video.preload = "auto";
    return;
  }
  detachStream();
  /** جيل هذا الربط: أي فكّ/ربط أحدث يُلغي ما بعده من خطوات. */
  const mine = gen;
  attachedKey = key;
  owner = video;
  if (/\.mpd([?#]|$)/i.test(p.video)) {
    try {
      const mod = await import("dashjs");
      if (mine !== gen || owner !== video) return; /* تبديل مقطع أثناء الجلب */
      dash = mod.MediaPlayer().create();
      dash.initialize(video, p.video, false);
    } catch {
      /* الفشل يُبلَّغ عنه عبر فشل المعاينة الظاهر */
    }
    return;
  }
  const cors = analyze ? await corsProbe(p.video) : false;
  // انتهى دور هذا الربط أثناء انتظار فحص CORS: مقطع آخر صار هو الجاري.
  if (mine !== gen) return;
  if (p.audio) {
    // تحليل الصوت يستهدف عنصر الصوت المنفصل: فحص CORS له وحده (ملف صغير)
    const audioCors = analyze ? await corsProbe(p.audio) : false;
    if (mine !== gen) return;
    pairAudio(video, p.audio, audioCors);
    video.removeAttribute("crossorigin");
    video.src = p.video;
    return;
  }
  // ملف مدموج: crossOrigin (عند نجاح الفحص) يجعل تحليل صوته مباشراً بلا
  // نسخة ثانية تزاحم الشبكة؛ وفشل الفحص ⇒ تشغيل عادي بلا تحليل إضافي.
  if (cors) video.crossOrigin = "anonymous";
  else video.removeAttribute("crossorigin");
  video.src = p.video;
}
