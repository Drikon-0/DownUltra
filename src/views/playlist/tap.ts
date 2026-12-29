/**
 * DownUltra — الالتقاط التلقائي لصوت التشغيل الحقيقي (Web Audio).
 *
 * الطيف لا يُصنع من أرقام: يُقرأ من المسار الصوتي نفسه. الطريقة الآمنة في
 * WebView2 هي **نسخة صوتية مخفية** من الرابط نفسه (`crossOrigin=anonymous`)
 * موصولة بمحلّلين ثم بمكبّر صامت (gain 0): النسخة لا تُسمع، وصوت المشغّل لا
 * يُمسّ إطلاقاً — `createMediaElementSource` على عنصر الأصل قد يُسكته حين
 * يكون عبر أصل آخر بلا ترويسة CORS. (جُرِّب `captureStream` فخرج صامتاً.)
 *
 * لذلك: (١) المصادر المصرّح لها بـCORS تُربط مباشرةً (مكبّر سماع gain 1)،
 * (٢) googlevideo — مقيس أنه لا يرسل CORS — نطلب له **نسخة صوتية فقط**
 * بجودة منخفضة إلى ذاكرة النواة المؤقتة (‎≈0.7MB/دقيقة‎، مرة لكل رابط)،
 * ثم نحلّلها من `media://` المحلي (CORS مصرّح) بنفس المزامنة. طيف حقيقي
 * بلا تدفق فيديو ثانٍ يقطع التشغيل.
 *
 * المحلّلان: `slow` (fft 4096، تنعيم 0.55) لطاقة الباس والكيك، و`fast`
 * (fft 2048، تنعيم 0) لمستويات النطاقات. كلاهما مشترك بين الحلقة الصغيرة
 * والقرص الكبير عبر ذاكرة لكل عنصر.
 */
import { corsEligible } from "../../lib/stream";
import { playlistAudioProbe } from "../../lib/ipc/playlist";
import { mediaSrc } from "./store";

export type Tap = {
  /** محلّل الباس/الكيك (4096). */
  slow: AnalyserNode;
  /** محلّل النطاقات (2048). */
  fast: AnalyserNode;
  sampleRate: number;
  dispose: () => void;
};

type Cached = Tap & { key?: string };

/** فرق التزامن المسموح بين النسخة والمشغّل (ثانية). */
const MAX_DRIFT = 0.3;

let shared: AudioContext | null = null;
const cache = new WeakMap<HTMLMediaElement, Cached>();
/** مصدر العنصر المباشر يُنشأ مرة واحدة في عمر العنصر (المعيار يمنع التكرار). */
const direct = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>();
/** مكبّر سماع دائم لكل عنصر مربوط: يبقى موصولاً بالمخرج كي لا يصمت
 *  التشغيل حين يُفكّ المحلّل أو يُعاد بناء الرسم. */
const audible = new WeakMap<HTMLMediaElement, GainNode>();
let gestureBound = false;

function context(): AudioContext | null {
  if (shared) return shared;
  try {
    shared = new AudioContext();
  } catch {
    return null;
  }
  if (!gestureBound) {
    gestureBound = true;
    const kick = (): void => {
      if (shared?.state === "suspended") void shared.resume().catch(() => undefined);
    };
    // الأتمتة تحظر بدء الصوت بلا تفاعل: أي نقرة/مفتاح يستأنف السياق
    document.addEventListener("pointerdown", kick, true);
    document.addEventListener("keydown", kick, true);
  }
  return shared;
}

/** هل تحليل العنصر مباشرةً آمن (لن يُسكته Web Audio)؟ */
function sameOrigin(url: string): boolean {
  if (/^(blob:|data:)/i.test(url)) return true;
  try {
    return new URL(url, location.href).origin === location.origin;
  } catch {
    return false;
  }
}

/** هل يمكن ربط العنصر مباشرةً بلا إسكاته؟ (أصله نفسه أو CORS مصرّح) */
function directOk(el: HTMLMediaElement, url: string): boolean {
  return sameOrigin(url) || (el.crossOrigin === "anonymous" && corsEligible(url));
}

function sinkFor(ctx: AudioContext, slow: AnalyserNode, fast: AnalyserNode): GainNode {
  const sink = ctx.createGain();
  sink.gain.value = 0;
  slow.connect(sink);
  fast.connect(sink);
  sink.connect(ctx.destination);
  return sink;
}

function build(el: HTMLMediaElement, url: string, page: string): Tap | null {
  const ctx = context();
  if (!ctx) return null;
  // سياق موقوف يعني مكبّر السماع صامتاً: لا نربط حتى يستأنف (لا نسكت المشغّل)
  if (ctx.state !== "running") {
    void ctx.resume().catch(() => undefined);
    return null;
  }

  const slow = ctx.createAnalyser();
  slow.fftSize = 4096;
  slow.smoothingTimeConstant = 0.55;
  const fast = ctx.createAnalyser();
  // 4096: دقة 11.7Hz للقناة عند 48kHz — أدق في قاع الباس (30–145Hz)
  fast.fftSize = 4096;
  fast.smoothingTimeConstant = 0.2;
  for (const a of [slow, fast]) {
    a.minDecibels = -90;
    a.maxDecibels = -12;
  }
  const sink = sinkFor(ctx, slow, fast);

  let copy: HTMLAudioElement | null = null;
  let copyNode: MediaElementAudioSourceNode | null = null;
  let guard = 0;
  const off: Array<() => void> = [];
  let disposed = false;

  const listen = <K extends keyof HTMLMediaElementEventMap>(
    target: HTMLMediaElement,
    type: K,
    fn: () => void,
  ): void => {
    target.addEventListener(type, fn);
    off.push(() => target.removeEventListener(type, fn));
  };

  /** ربط مباشر للعنصر نفسه — مرة واحدة فقط لكل عنصر. */
  const bindDirect = (): boolean => {
    if (!directOk(el, url)) return false;
    try {
      let node = direct.get(el);
      let out = audible.get(el);
      if (!node) {
        node = ctx.createMediaElementSource(el);
        direct.set(el, node);
        out = ctx.createGain();
        out.gain.value = 1;
        out.connect(ctx.destination);
        audible.set(el, out);
      }
      node.disconnect();
      node.connect(slow);
      node.connect(fast);
      if (out) node.connect(out);
      return true;
    } catch {
      return false;
    }
  };

  const startCopy = (source: string, cors: boolean): void => {
    if (copy) return;
    const c = new Audio();
    copy = c;
    if (cors) c.crossOrigin = "anonymous";
    c.preload = "auto";
    c.playbackRate = el.playbackRate;
    c.src = source;
    c.volume = 1;
    try {
      copyNode = ctx.createMediaElementSource(c);
    } catch {
      copy = null;
      return;
    }
    copyNode.connect(slow);
    copyNode.connect(fast);

    const drift = (): void => {
      if (!copy) return;
      try {
        copy.currentTime = el.currentTime;
      } catch {
        /* لم يصبح قابلاً للبحث بعد */
      }
    };
    const play = (): void => {
      if (!copy || el.paused || el.ended) return;
      drift();
      void copy.play().catch(() => undefined);
    };
    const pause = (): void => {
      copy?.pause();
    };
    const rate = (): void => {
      if (!copy) return;
      copy.playbackRate = el.playbackRate;
      drift();
    };
    const failed = (): void => {
      // CORS/فكّ ترميز: النسخة وحدها فشلت — نحاول المباشر ثم نتخلّى عنها
      if (!copyNode) return;
      try {
        copyNode.disconnect();
      } catch {
        /* مُفكّكة */
      }
      copyNode = null;
      copy?.removeAttribute("src");
      copy = null;
      bindDirect();
    };

    listen(c, "loadedmetadata", drift);
    listen(c, "canplay", play);
    c.addEventListener("error", failed);
    off.push(() => c.removeEventListener("error", failed));
    listen(el, "play", play);
    listen(el, "playing", play);
    listen(el, "pause", pause);
    listen(el, "seeking", drift);
    listen(el, "seeked", drift);
    listen(el, "ratechange", rate);
    guard = window.setInterval(() => {
      if (!copy || el.paused) return;
      if (copy.paused) {
        play();
        return;
      }
      if (Math.abs(copy.currentTime - el.currentTime) > MAX_DRIFT) drift();
    }, 800);
    drift();
    if (!el.paused) play();
  };

  // المصادر المصرّح لها بـCORS: ربط مباشر — بلا تدفق ثانٍ يزاحم التشغيل.
  // googlevideo بلا CORS (مقيس): نسخة الرابط تفشل، فننزّل صوتاً منخفض
  // الجودة مرة واحدة ونحلّله محلياً — طيف حقيقي بلا مضاعفة الفيديو.
  if (directOk(el, url)) {
    if (!bindDirect()) startCopy(url, true);
  } else if (!corsEligible(url)) {
    startCopy(url, true);
  } else if (page) {
    /** أولوية الالتقاط: نسخة التحليل تُطلب فوراً وتُعاد عند فشل عابر (≤٦).
     *  بلا الإعادة كان فشل شبكة واحد يُسكت البيتات (وضعه القرص بلا نبض)
     *  حتى تبديل المقطع — شكوى «أحياناً يظهر بلا بيتات». */
    let tries = 0;
    let probeTimer = 0;
    const startProbe = (): void => {
      if (disposed || copy) return;
      void playlistAudioProbe(page)
        .then((path) => {
          if (disposed || copy) return;
          const src = path ? mediaSrc(path) : "";
          if (src) {
            startCopy(src, true);
            return;
          }
          if (tries++ < 6) probeTimer = window.setTimeout(startProbe, RETRY_MS * 8);
        })
        .catch(() => {
          if (disposed || copy || tries++ >= 6) return;
          probeTimer = window.setTimeout(startProbe, RETRY_MS * 8);
        });
    };
    startProbe();
    off.push(() => window.clearTimeout(probeTimer));
  }

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    // المحلّل الميت لا يُخدَم من الذاكرة: `tapFor` تبني محلّلاً جديداً للمصدر التالي
    cache.delete(el);
    window.clearInterval(guard);
    for (const undo of off) undo();
    if (copy) {
      copy.pause();
      copy.removeAttribute("src");
      copy.load();
      copy = null;
    }
    try {
      copyNode?.disconnect();
      slow.disconnect();
      fast.disconnect();
      sink.disconnect();
    } catch {
      /* العقد مُفكّكة أصلاً */
    }
  };

  // تبديل المقطع يُفرّغ العنصر (`load()` بعد نزع المصدر): نُفكّ النسخة الصوتية
  // فوراً — بلا هذا كانت تبقى تعمل/تُعاد تهيئتها حتى يمرّ إطار الرسم التالي
  // فيُسمع المقطع السابق مع الجديد (تشخيص المالك 2026-11-26).
  listen(el, "emptied", dispose);

  return { slow, fast, sampleRate: ctx.sampleRate, dispose };
}

/** محاولة بناء فاشلة لنفس المصدر: ننتظر قبل إعادة المحاولة (لا كل إطار). */
const attempts = new WeakMap<HTMLMediaElement, { key: string; at: number }>();
const RETRY_MS = 1100;

/**
 * محلّل صوت العنصر الجاري — **يُستدعى كل إطار**.
 *
 * يقارن مفتاح (الصفحة + المصدر): يعيد المحلّل نفسه ما دام المقطع مطابقاً،
 * ويُفكّ القديم ويبني جديداً عند تبديل المصدر على العنصر نفسه. بهذا يتبع
 * الطيفُ المقطعَ الجاري في ألبوم كامل بدل أن يبقى على أول مقطع (كان أثراً
 * لبناء المحلّل مرة واحدة: `discstage` لا يقارن الرابط، فتبقى بيانات المقطع
 * الأول تُرسم مع كل مقطع تالٍ، وحتى بعد أن يفكّ `bass` المحلّل يبقى مرجع
 * مفكوك في المسرح فيُرسم مغلّف الموجة).
 */
export function tapFor(el: HTMLMediaElement | null, page = ""): Tap | null {
  if (!el) return null;
  const url = el.currentSrc || el.src;
  if (!url) return null;
  const key = `${page}\n${url}`;
  const known = cache.get(el);
  if (known && known.key === key) return known;
  // مصدر جديد: محلّل المصدر السابق لا يخدم شيئاً (نسخته ما زالت تصدح صامتة)
  if (known) {
    known.dispose();
    cache.delete(el);
  }
  if (el.readyState < 1) return null;
  const now = performance.now();
  const tried = attempts.get(el);
  if (tried && tried.key === key && now - tried.at < RETRY_MS) return null;
  attempts.set(el, { key, at: now });
  const made = build(el, url, page);
  if (!made) return null;
  const cached = made as Cached;
  cached.key = key;
  cache.set(el, cached);
  return made;
}
