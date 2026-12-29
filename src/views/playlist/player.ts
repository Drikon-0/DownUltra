/**
 * DownUltra — بطاقة المشغّل في نافذة مستقلة (Tauri): إطار شفّاف بلا زخرفة،
 * دائماً فوق النوافذ، تُسحب من البطاقة نفسها بحرّية، ويتبع حجمُ النافذة
 * حجمَ البطاقة. زرّ التصغير يخفيها إلى أيقونة السشبة جنب الساعة مع بقاء
 * الصوت (طلب المالك 2026-11-21: «يجب أن تكون النافذة منفصلة تنبثق ويمكن
 * تحريكها بحرية»).
 * الأدوات: تشغيل/إيقاف · ±10 ثوانٍ · السابق/التالي · عشوائي/متسلسل ·
 * تكرار · سرعة · صوت · قفل الموضع · مظهر (شفافية) · ريسايز · ملء الشاشة.
 * ⚠️ لا منطق تشغيل هنا: كل الحالة في engine.ts وهذا الملف يرسم ويربط.
 */
import { getCurrentWindow, type Window as TauriWindow } from "@tauri-apps/api/window";
import { applyI18n, t } from "../../lib/i18n";
import { fmtDuration } from "../../components/format";
import { onPlayerShow, setPlayerTray } from "../../lib/ipc/player-tray";
import { emitPlayerState, onPlayerCmd, type PlayerCmd } from "./bus";
import { player, type PlayerState } from "./engine";
import { fitWindow, pauseFit, placeFirst, watchBounds } from "./win";
import { drawWave } from "./wave";
import { broadcastAutoLive } from "./pauto";
import { playerShell } from "./shell";
import { applyChrome, installChrome, isLocked, reloadChrome } from "./chrome";
import { applySettings } from "./setpanel";
import { reloadDiscPrefs } from "./disc-prefs";
import { hideSettingsWindow } from "./settings-window";
import { installHud } from "./hud";
import { installKeys } from "./keys";
import { marquee } from "./marquee";
import { startQuality } from "./quality";
import { installBass } from "./bass";
import { installDiscStage } from "./discstage";
import { isTopMost, readTop, setTopMost } from "./broadcast";

let root: HTMLElement | null = null;
let lastState: PlayerState | null = null;
let lastPoster: string | null = null;
let lastTitle = "";
let volBusy = false;
/** مصغّر إلى السشبة (جنب الساعة): الصوت يستمر والنافذة تختفي. */
let mini = false;
/** اسم المقطع المعروض في تلميح أيقونة السشبة (لمنع إغراق النواة). */
let trayTitle: string | null = null;
/** هل النافذة ظاهرة الآن؟ (المخفية تُترك مخفية حتى إظهار صريح). */
let windowShown = false;
/** ملء الشاشة: المسرح وحده يغطّي الشاشة والبطاقة تختفي. */
let full = false;
/** «المسرح فقط»: البطاقة تختفي فتبقى النافذة مكعّب/قرص وحده فيلتقطه برنامج
 *  تسجيل (OBS → Window Capture) بلا المشغّل، وعنوان النافذة يصير DownUltra
 *  Stage فيتعرّف عليه باسمه بسهولة. */
let solo = false;
/** آخر حالة أُرسلت للنافذة الرئيسية (لتمييز القائمة) — لا نرسل مع كل نبضة. */
let sentState = "";
let hideTimer: number | null = null;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** نافذة Tauri الحالية — null في معاينة المتصفح. */
function tauriWindow(): TauriWindow | null {
  try {
    return getCurrentWindow();
  } catch {
    return null;
  }
}

/** ملء الشاشة: الفيديو وحده يغطّي الشاشة، والخروج بنفس الزر أو Esc. */
async function setFull(on: boolean): Promise<void> {
  if (full === on) return;
  // لا شيء يُعرض (المسرح مغلق): لا معنى لملء الشاشة على بطاقة فارغة
  if (on && player.state.stage === "off") return;
  full = on;
  // ملء الشاشة للفيديو = أعلى جودة عرض (1080p) تلقائياً؛ الجودة الافتراضية
  // أسرع بداية. القرص/المكعّب لا يحتاجان ترقية الجودة.
  if (on && player.state.stage === "video") void player.upgrade(1080);
  if (root) root.dataset.full = on ? "1" : "0";
  // أثناء ملء الشاشة لا يتبع حجم النافذة حجم البطاقة
  pauseFit(on);
  const btn = root?.querySelector<HTMLElement>('[data-act="full"]');
  if (btn) {
    const label = t(on ? "plp.fullExit" : "plp.full");
    btn.title = label;
    btn.setAttribute("aria-label", label);
  }
  const w = tauriWindow();
  if (w) {
    try {
      await w.setFullscreen(on);
    } catch {
      /* النافذة دُمِّرت */
    }
  }
  if (!on) fitWindow();
}

/**
 * وضع «المسرح فقط» للتسجيل: البطاقة تُخفى فيصير محتوى النافذة المكعّب/القرص
 * وحده (وقاعدة `fit` تُصغّر النافذة على مقداره)، ويتغيّر العنوان إلى
 * “DownUltra Stage” كي يلتقطه OBS كالنافذة المستقلة. الخروج بنفس الزر أو Esc.
 */
async function setSolo(on: boolean): Promise<void> {
  if (solo === on) return;
  if (on && player.state.stage === "off") return;
  solo = on;
  if (on && full) await setFull(false);
  if (root) root.dataset.solo = on ? "1" : "0";
  const btn = root?.querySelector<HTMLElement>('[data-act="solo"]');
  if (btn) {
    const label = t(on ? "plp.soloExit" : "plp.solo");
    btn.title = label;
    btn.setAttribute("aria-label", label);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  }
  const w = tauriWindow();
  if (w) {
    try {
      await w.setTitle(on ? "DownUltra Stage" : "DownUltra Player");
      // تظهر في شريط المهام/القوائم أثناء التسجيل، والمخفية عنه في الوضع العادي
      await w.setSkipTaskbar(!on);
    } catch {
      /* النافذة دُمِّرت أو الإذن غير ممنوح */
    }
  }
  fitWindow();
}

/** إظهار النافذة (الحجم/الحدود في win.ts: حجم يتبع البطاقة، حدّ سفلي ثابت،
 *  وموضع لا يخرج عن الشاشة ولا يدخل تحت شريط المهام). */
async function showWindow(): Promise<void> {
  const w = tauriWindow();
  if (!w) return;
  try {
    await w.show();
    // المكان بعد الظهور: المقاس الحقيقي معروف (المخفي عرضه صفر)
    await placeFirst();
    fitWindow();
    await w.setFocus();
    windowShown = true;
  } catch {
    /* النافذة دُمِّرت */
  }
}

async function hideWindow(): Promise<void> {
  if (!windowShown) return;
  windowShown = false;
  const w = tauriWindow();
  if (!w) return;
  try {
    await w.hide();
  } catch {
    /* النافذة دُمِّرت */
  }
}

/** مزامنة أيقونة السشبة: تظهر أثناء التصغير فقط وتحمل اسم المقطع. */
function syncTray(s: PlayerState): void {
  const want = mini && s.open ? (s.clips[s.index]?.name ?? "") : null;
  if (want === trayTitle) return;
  trayTitle = want;
  void setPlayerTray(want !== null, want ?? undefined);
}

/** تصغير/إعادة النافذة — الحالة كلها في DOM، والتشغيل لا يتوقف. */
function setMini(on: boolean): void {
  if (on && full) void setFull(false);
  mini = on;
  if (root) root.dataset.mini = on ? "1" : "0";
  if (lastState) syncTray(lastState);
  if (hideTimer !== null) {
    clearTimeout(hideTimer);
    hideTimer = null;
  }
  if (on) {
    // نترك حركة الانكماش تكتمل ثم نخفي النافذة (الصوت يعمل داخل النافذة المخفية)
    hideTimer = window.setTimeout(() => {
      hideTimer = null;
      if (mini) void hideWindow();
    }, 240);
  }
}

/** الحالة موجزة للرئيسية: تُرسل عند تبديل المقطع/التشغيل فقط لا مع كل نبضة. */
function shareState(s: PlayerState): void {
  const key = `${s.index}|${s.playing ? 1 : 0}|${s.clips.length}`;
  if (key === sentState) return;
  sentState = key;
  emitPlayerState({ index: s.index, playing: s.playing });
}

/** إعادة قياس الاسم المارّ (يُستدعى عند تغيّره أو تغيّر عرض البطاقة). */
function reflowTitle(): void {
  const el = root;
  if (!el || !lastState) return;
  const clip = lastState.clips[lastState.index];
  const title = clip?.name ?? t("plp.none");
  const box = el.querySelector<HTMLElement>(".plx-title");
  const inner = el.querySelector<HTMLElement>(".plx-title-in");
  if (box && inner) {
    if (inner.textContent !== title) lastTitle = title;
    marquee(box, inner, title);
  }
}

function paint(s: PlayerState): void {
  lastState = s;
  const el = root;
  if (!el) return;
  el.hidden = !s.open;
  if (!s.open) {
    if (mini) setMini(false);
    void hideSettingsWindow();
    void hideWindow();
    return;
  }
  // ملء الشاشة و«المسرح فقط» يخدمان الفيديو والقرص والمكعّب؛ يُغادَران فقط
  // عند إغلاق المسرح
  if (full && s.stage === "off") void setFull(false);
  if (solo && s.stage === "off") void setSolo(false);
  const q = <T extends HTMLElement>(sel: string): T => el.querySelector<T>(sel)!;
  el.dataset.stage = s.stage;
  el.dataset.playing = s.playing ? "1" : "0";
  el.dataset.repeat = s.repeat;
  el.dataset.shuffle = s.shuffle ? "1" : "0";
  el.dataset.muted = s.muted || s.volume === 0 ? "1" : "0";

  const clip = s.clips[s.index];
  const title = clip?.name ?? t("plp.none");
  const titleEl = q(".plx-title");
  titleEl.title = title;
  if (title !== lastTitle) {
    lastTitle = title;
    reflowTitle();
  }
  q(".plx-idx").textContent = clip
    ? `${t(clip.kind === "online" ? "pl.kind.online" : "pl.kind.local")} · ${s.index + 1}/${s.clips.length}`
    : "";
  q(".plx-mode").textContent = s.shuffle ? t("plp.shuffle.on") : t("plp.seq");
  q(".plx-cur").textContent = fmtDuration(s.time);
  q(".plx-dur").textContent = fmtDuration(s.dur);
  q(".plx-rate").textContent = `${s.rate}×`;

  // زر المسرح: التلميح يقول ما ستجلبه الضغطة التالية
  const stageKey =
    s.stage === "off" ? "plp.video" : s.stage === "video" ? "plp.disc" : s.stage === "disc" ? "plp.dock" : "plp.audio";
  const stageLabel = t(stageKey);
  el.querySelectorAll<HTMLElement>('[data-act="video"]').forEach((b) => {
    b.title = stageLabel;
    b.setAttribute("aria-label", stageLabel);
  });

  const playLabel = t(s.playing ? "plp.pause" : "plp.play");
  el.querySelectorAll<HTMLElement>('[data-act="toggle"]').forEach((b) => {
    b.title = playLabel;
    b.setAttribute("aria-label", playLabel);
  });

  if (!volBusy) q<HTMLInputElement>(".plx-vol-range").value = String(Math.round((s.muted ? 0 : s.volume) * 100));

  if (s.poster !== lastPoster) {
    lastPoster = s.poster;
    const img = q<HTMLImageElement>(".plx-cover");
    const fallback = q(".plx-cover-fb");
    if (s.poster) {
      img.src = s.poster;
      img.hidden = false;
      fallback.hidden = true;
    } else {
      img.removeAttribute("src");
      img.hidden = true;
      fallback.hidden = false;
    }
  }

  const err = q(".plx-err");
  err.hidden = !s.error;
  err.textContent = s.error ? t(s.error) : "";

  drawWave(q<HTMLCanvasElement>(".plx-wave"), s.wave, s.dur > 0 ? s.time / s.dur : 0);
  syncTray(s);
  shareState(s);
  fitWindow();
}

function action(name: string): void {
  switch (name) {
    case "toggle":
      player.toggle();
      break;
    case "prev":
      player.prev();
      break;
    case "next":
      player.next();
      break;
    case "back":
      player.seekBy(-10);
      break;
    case "fwd":
      player.seekBy(10);
      break;
    case "shuffle":
      player.toggleShuffle();
      break;
    case "repeat":
      player.cycleRepeat();
      break;
    case "mute":
      player.toggleMute();
      break;
    case "speed":
      player.cycleRate();
      break;
    case "video":
      player.cycleStage();
      break;
    case "stageOff":
      player.setStage("off");
      break;
    case "full":
      void setFull(!full);
      break;
    case "solo":
      void setSolo(!solo);
      break;
    case "top":
      void setTopMost(!isTopMost(), root);
      break;
    case "mini":
      setMini(true);
      break;
    case "close":
      player.close();
      break;
    default:
      break;
  }
}

/** أمر من النافذة الرئيسية: إظهار النافذة ثم تشغيل ما طُلب. */
async function runCommand(cmd: PlayerCmd): Promise<void> {
  if (cmd.type === "refresh") {
    await player.refresh();
    return;
  }
  setMini(false);
  await showWindow();
  await player.refresh();
  if (cmd.type === "playAll") player.playAll();
  else player.playAt(cmd.index ?? 0);
}

function wire(el: HTMLElement, media: HTMLVideoElement): void {
  el.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>("[data-act]");
    if (!btn) return;
    const act = btn.dataset.act ?? "";
    if (act === "seek" || act === "drag" || act === "lock" || act === "set") return;
    action(act);
    // نُخرج التركيز من الزر كي لا تبتلع المسافة/الأسهم الاختصارات
    btn.blur();
  });

  // تحريك النافذة: سحب البطاقة نفسها (ما عدا الأزرار والموجة وشريط الصوت)
  const card = el.querySelector<HTMLElement>(".plx-card")!;
  card.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || isLocked()) return;
    const target = e.target as HTMLElement;
    if (target.closest("button, input, textarea, canvas, a, .plx-set") && !target.closest(".plx-grip")) return;
    const w = tauriWindow();
    if (!w) return;
    e.preventDefault();
    void w.startDragging().catch(() => undefined);
  });

  // «المسرح فقط»: البطاقة مخفية فيُسحب المشغّل من المسرح نفسه (الأزرار تنفّذ
  // أوامرها والفيديو يبدّل التشغيل، فلا يُسحبان)
  const stageBox = el.querySelector<HTMLElement>(".plx-video")!;
  stageBox.addEventListener("pointerdown", (e) => {
    if (el.dataset.solo !== "1" || el.dataset.full === "1") return;
    if (e.button !== 0 || isLocked()) return;
    if ((e.target as HTMLElement).closest("button, video, input")) return;
    const w = tauriWindow();
    if (!w) return;
    e.preventDefault();
    void w.startDragging().catch(() => undefined);
  });

  // الموجة = شريط تقدّم قابل للسحب
  const canvas = el.querySelector<HTMLCanvasElement>(".plx-wave")!;
  let scrubbing = false;
  const seekFrom = (clientX: number): void => {
    const rect = canvas.getBoundingClientRect();
    const dur = player.state.dur;
    if (dur <= 0) return;
    const frac = clamp((clientX - rect.left) / rect.width, 0, 1);
    player.seek(frac * dur);
  };
  canvas.addEventListener("pointerdown", (e) => {
    scrubbing = true;
    canvas.setPointerCapture(e.pointerId);
    seekFrom(e.clientX);
    e.preventDefault();
  });
  canvas.addEventListener("pointermove", (e) => {
    if (scrubbing) seekFrom(e.clientX);
  });
  const stopSeek = (): void => {
    scrubbing = false;
  };
  canvas.addEventListener("pointerup", stopSeek);
  canvas.addEventListener("pointercancel", stopSeek);

  const vol = el.querySelector<HTMLInputElement>(".plx-vol-range")!;
  vol.addEventListener("pointerdown", () => {
    volBusy = true;
  });
  const releaseVol = (): void => {
    volBusy = false;
  };
  vol.addEventListener("pointerup", releaseVol);
  vol.addEventListener("pointercancel", releaseVol);
  vol.addEventListener("change", releaseVol);
  vol.addEventListener("input", () => player.setVolume(Number(vol.value) / 100));

  // النقر على الفيديو نفسه = تشغيل/إيقاف
  media.addEventListener("click", () => player.toggle());

  installHud(el);
  installChrome(el, () => {
    fitWindow();
    reflowTitle();
  });
  installKeys({
    isFull: () => full,
    setFull: (on) => void setFull(on),
    isSolo: () => solo,
    setSolo: (on) => void setSolo(on),
  });
  window.addEventListener("resize", reflowTitle);
}

/** تركيب نافذة المشغّل (مسمّى النافذة `player` في main.ts). */
export function renderPlayerWindow(app: HTMLElement): void {
  if (root) return;
  document.documentElement.dataset.win = "player";
  document.body.dataset.win = "player";
  app.innerHTML = "";
  const el = document.createElement("div");
  el.className = "plx";
  el.hidden = true;
  el.dataset.stage = "off";
  el.dataset.mini = "0";
  el.innerHTML = playerShell();
  document.body.appendChild(el);
  root = el;
  const media = el.querySelector<HTMLVideoElement>(".plx-media")!;
  player.attach(media);
  applyI18n(el);
  applyChrome(el);
  wire(el, media);
  // الطبقة الفعلية للنافذة (تُنشأ دائماً فوق كل البرامج في tray.rs)
  readTop(el);
  // نافذة الإعدادات المنفصلة تكتب التفضيلات في نافذتها: نعيد قراءتها هنا
  // ونُطبّقها فوراً (كل نافذة تحتفظ بنسخة من التفضيلات في ذاكرتها).
  void import("@tauri-apps/api/event")
    .then(({ listen }) =>
      listen("plx:prefs", () => {
        reloadChrome();
        reloadDiscPrefs();
        if (!root) return;
        applyChrome(root);
        applySettings(root);
        window.dispatchEvent(new Event("plx:fit"));
      }),
    )
    .catch(() => undefined);
  // حجم النافذة يتبع البطاقة (نافذة الفيديو تغيّر الارتفاع)
  new ResizeObserver(() => {
    fitWindow();
    if (lastState) paint(lastState);
  }).observe(el);
  player.subscribe(paint);
  startQuality(el, () => lastState);
  installBass(el, () => lastState);
  installDiscStage(el, () => lastState);
  // نافذة الإعدادات المنفصلة تستقبل قيم الضبط التلقائي الحيّة من هنا
  broadcastAutoLive();
  // نقر أيقونة السشبة → تظهر النافذة وتعود البطاقة
  onPlayerShow(() => {
    setMini(false);
    void showWindow();
  });
  onPlayerCmd((cmd) => void runCommand(cmd));
  void watchBounds();
  fitWindow();
}
