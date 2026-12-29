/**
 * DownUltra — لوح القصّ الاحترافي: شريط مصغّرات الفيديو + مقاباض سحب
 * (طلب المالك 2026-10-28: شريط تقطيع يقرأ تامبلينات الفيديو عند كل تدريجة).
 * المصغّرات من `download_thumbs` (ffmpeg ‎-ss‎ قبل ‎-i‎ — بحث سريع بلا استخراج كامل)،
 * والتقاطها متسلسل بترتيب زمني تصاعدي لتملأ الشريط تدريجياً.
 * ⚠️ موديور داخل نافذة الاختيار: لا يستورد من أي عرض — المشتركات من components/ و lib/.
 *
 * الزوم (طلب المالك 2026-11-04: «الفيديوهات الطويلة تحتاج تدريجاً أدق»): الشريط
 * يعرض **نافذة** من المدة لا المدة كلها. عجلة الفأرة (أو Ctrl+عجلة) تقرّب حول
 * المؤشّر، Shift+عجلة تُزيح النافذة، والنقر المزدوج يعيد العرض الكامل. المصغّرات
 * تُجلَب للنافذة نفسها من النواة (‎from/to‎) فتكون صادقة لما تحت الشريط.
 */
import { t } from "../../lib/i18n";
import { esc, fmtClock } from "../../components/format";
import { fetchThumbs } from "../../lib/ipc/download";
import { icons } from "../../components/icons";
import { timeCells, wireTimeEdit } from "./time-edit";
import {
  isZoomed,
  MIN_CLIP,
  MIN_SPAN,
  ZOOM_STEP,
  bounds,
  clampFrom,
  frameAt,
  pctOf,
  resetWindow,
  setView,
  snap,
  spanOf,
  syncDuration,
  timeAt,
  viewDuration,
  zoomLabel,
} from "./timeline";

export interface TrimState {
  start: number;
  end: number;
}

/** مضيف يوفّره نافذة الاختيار: الحالة + التحرّك على الفيديو + عرض الأخطاء. */
export interface TrimHost {
  duration(): number;
  state(): TrimState | null;
  setSection(s: TrimState | null): void;
  seek(time: number): void;
  fail(msg: string): void;
}

/** عدد خانات الشريط — يطابق COUNT في core/thumbs.rs. */
const COUNT = 14;

/** تأجيل جلب المصغّرات حتى تستقر العجلة (كل إطار = عملية ffmpeg). */
const THUMB_DELAY = 260;

/** ذاكرة الشرائط: مفتاح = رابط + نطاق — الفيديو الكامل ونطاقات الزوم معاً. */
const stripCache = new Map<string, string[]>();
/** سقف ذاكرة الشرائط: نوافذ الزوم كثيرة، والاحتفاظ بالقديم يستهلك الرام. */
const CACHE_MAX = 12;

/** رابط المقطع الحالي في النافذة، ورابط الشريط المرسوم (جلب متأخر). */
let viewUrl = "";
let stripUrl = "";

/** إطار آخر مصغّرات مُحمَّلة — تُغذّي المعاينة العائمة فوق الشريط. */
let popFrames: string[] = [];

/** رقم الطلب الحالي: نتيجة جلب متأخرة لمقطع سبق تبديله تُنبذ ولا تُرسم. */
let loadSeq = 0;
/** مؤقّت جلب مصغّرات الزوم. */
let thumbTimer = 0;

/** بناء لوح القصّ: شريط مصغّرات + شريط توقيتات ثلاثي يحمل زرّي المعاينة
 * أيقونات على يساره بارتفاعه نفسه مع تسمية عند المرور (طلب المالك). */
export function trimPanelHtml(
  dur: number,
  state: TrimState | null,
  cuts = "",
): string {
  // مقطع آخر (أو مدة أخرى) = نقطة بداية جديدة: لا نُبقيه مكبّراً على نافذة غريبة
  syncDuration(dur);
  const cells = Array.from({ length: COUNT }, () => `<span class="trim-cell"></span>`).join("");
  const start = state?.start ?? 0;
  const end = state?.end ?? dur;
  const aStart = esc(t("pick.start"));
  const aEnd = esc(t("pick.end"));
  const zoomHint = esc(`${t("pick.zoom")} · ${t("pick.pan")} · ${t("pick.zoomreset")}`);
  return `
    <div class="pick-panel trim-panel">
      <div class="trim-top">
        <span class="label-icon" data-i18n-title="pick.trim">${icons.scissors}</span>
        ${cuts}
      </div>
      <div class="trim-strip">
        <div class="trim-cells" data-cells dir="ltr">${cells}
          <span class="trim-dim" data-dim="s"></span>
          <span class="trim-dim" data-dim="e"></span>
          <span class="trim-handle" data-handle="start" role="slider" tabindex="0" aria-label="${aStart}"></span>
          <span class="trim-handle" data-handle="end" role="slider" tabindex="0" aria-label="${aEnd}"></span>
          <span class="trim-playhead" data-playhead></span>
          <span class="trim-pop" data-pop aria-hidden="true"><span class="trim-pop-thumb" data-pop-thumb></span><span class="trim-pop-time" data-pop-time></span></span>
        </div>
      </div>
      <div class="trim-bar">
        <span class="trim-tools">
          <button class="trim-icon" type="button" data-act="seg" data-i18n-title="pick.preview">${icons.play}</button>
          <button class="trim-icon" type="button" data-act="full" data-i18n-title="pick.full">${icons.film}</button>
          <button class="trim-icon trim-zoom" type="button" data-zoombtn title="${zoomHint}"><span data-zoomlabel>1×</span></button>
        </span>
        <span class="trim-times" data-times dir="ltr">
          ${timeCells("start", start)}
          ${timeCells("len", Math.max(0, end - start), "trim-time-len")}
          ${timeCells("end", end)}
        </span>
      </div>
    </div>`;
}

/** وضوح الأرقام يتبع الزوم: نافذة ضيّقة تُظهر أجزاء الثانية (‎mm:ss.d‎). */
function fmtAt(secs: number, dur: number): string {
  const span = spanOf(dur);
  if (span >= 30) return fmtClock(secs);
  const total = Math.max(0, secs);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = (total % 60).toFixed(1).padStart(4, "0");
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${s}`;
}

/** مزامنة الموضع المرئي: تظليل خارج النطاق + مقابض + شريط التوقيتات. */
export function syncTrim(root: ParentNode, dur: number, state: TrimState | null): void {
  const strip = root.querySelector<HTMLElement>("[data-cells]");
  if (!strip) return;
  const start = state?.start ?? 0;
  const end = state?.end ?? dur;
  const dimS = strip.querySelector<HTMLElement>('[data-dim="s"]');
  const dimE = strip.querySelector<HTMLElement>('[data-dim="e"]');
  const hS = strip.querySelector<HTMLElement>('[data-handle="start"]');
  const hE = strip.querySelector<HTMLElement>('[data-handle="end"]');
  if (dimS) dimS.style.width = pctOf(Math.min(start, end), dur);
  if (dimE) dimE.style.width = `calc(100% - ${pctOf(Math.max(start, end), dur)})`;
  if (hS) hS.style.left = pctOf(start, dur);
  if (hE) hE.style.left = pctOf(end, dur);
  // شريط التوقيتات الثلاثي: اليسار بداية · الوسط طول المقطع · اليمين نهاية
  // الحقول خانات أرقام قابلة للتعديل يدوياً: تُكتب أرقاماً فقط، لا نصاً كاملاً
  setField(root, "start", start, dur);
  setField(root, "len", Math.max(0, end - start), dur);
  setField(root, "end", end, dur);
  // تسمية الزوم (‎1×‎ = كامل المدة)
  const zl = root.querySelector<HTMLElement>("[data-zoomlabel]");
  if (zl) zl.textContent = zoomLabel(dur);
  const zb = root.querySelector<HTMLElement>("[data-zoombtn]");
  if (zb) zb.classList.toggle("is-zoomed", isZoomed());
}

/** كتابة زمن في حقل: خانات الأرقام إن وُجدت، وإلا النص الكامل (احتياطي). */
function setField(root: ParentNode, key: string, secs: number, dur: number): void {
  const el = root.querySelector<HTMLElement>(`[data-time="${key}"]`);
  if (!el) return;
  const cells = el.querySelectorAll<HTMLElement>("[data-d]");
  if (!cells.length) {
    el.textContent = fmtAt(secs, dur);
    return;
  }
  const text = fmtClock(secs);
  cells.forEach((c) => {
    const ch = text[Number(c.dataset.d)];
    if (ch && ch !== ":") c.textContent = ch;
  });
}

/** تموضع مؤشّر التشغيل على الشريط (يُحدَّث مع timeupdate). */
export function updatePlayhead(root: ParentNode, time: number, dur: number): void {
  const el = root.querySelector<HTMLElement>("[data-playhead]");
  if (!el) return;
  el.style.left = pctOf(time, dur);
}

/** جلب مصغّرات النافذة المعروضة ووَضْعها في الخانات — فشل صامت. */
export async function loadThumbs(
  root: ParentNode,
  videoUrl: string,
  dur: number,
): Promise<void> {
  if (!(dur > 0)) return;
  // فيديو آخر: الزوم لا يُورَّث من مقطع إلى مقطع
  if (videoUrl !== viewUrl) {
    viewUrl = videoUrl;
    resetWindow();
  }
  stripUrl = videoUrl;
  const mine = ++loadSeq;
  const current = (): HTMLElement[] =>
    Array.from(root.querySelectorAll<HTMLElement>(".trim-cell"));
  if (!current().length) return;
  const b = bounds(dur);
  const full = b.from <= 0.001 && b.to >= dur - 0.001;
  const key = `${videoUrl}|${b.from.toFixed(2)}|${b.to.toFixed(2)}`;
  let frames = stripCache.get(key);
  if (!frames) {
    // لا إطارات نافذة سابقة في المعاينة العائمة: كل شريط يبدأ من الصفر
    popFrames = [];
    // وميض انتظار فوري: الشريط يُظهر أنه جارٍ العمل قبل أول إطار
    const strip = root.querySelector<HTMLElement>("[data-cells]");
    strip?.classList.add("is-loading");
    current().forEach((c) => (c.style.backgroundImage = ""));
    try {
      frames = await fetchThumbs(
        videoUrl,
        dur,
        full ? undefined : b.from,
        full ? undefined : b.to,
      );
      if (stripCache.size >= CACHE_MAX) {
        const oldest = stripCache.keys().next().value;
        if (oldest) stripCache.delete(oldest);
      }
      stripCache.set(key, frames);
    } catch {
      return; /* بلا ffmpeg أو فشل الالتقاط — الشريط يبقى بخلفية محايدة */
    } finally {
      strip?.classList.remove("is-loading");
    }
    // تُبدِّل المقطع أو النافذة أثناء الجلب: الإطارات محفوظة لكنها لا تُنسب للشريط الحالي
    if (mine !== loadSeq) return;
  }
  popFrames = frames;
  // عقد **حالية**: إعادة الرسم أثناء الجلب تُبطل الخانات القديمة (شريط فارغ)
  const cells = current();
  frames.forEach((src, k) => {
    if (cells[k]) cells[k].style.backgroundImage = `url("${src}")`;
  });
}

/** إعادة جلب مصغّرات النافذة بعد استقرار الزوم (كل إطار = عملية ffmpeg). */
function scheduleThumbs(root: ParentNode): void {
  window.clearTimeout(thumbTimer);
  thumbTimer = window.setTimeout(() => {
    const dur = viewDuration();
    if (!stripUrl || !(dur > 0)) return;
    void loadThumbs(root, stripUrl, dur);
  }, THUMB_DELAY);
}

/** إظهار/إخفاء المعاينة العائمة — تظهر أثناء سحب المقابض فقط. */
function setPop(root: ParentNode, on: boolean): void {
  root.querySelector<HTMLElement>("[data-pop]")?.classList.toggle("on", on);
}

/**
 * تحديث المعاينة العائمة: أقرب إطار زمني (خانات النافذة المعروضة) + توقيت
 * الحالة، ووضعها تحت المؤشّر محصوراً حتى لا تخرج من طرف الشريط.
 */
function movePop(root: ParentNode, time: number, dur: number, x: number): void {
  const pop = root.querySelector<HTMLElement>("[data-pop]");
  if (!pop) return;
  const label = pop.querySelector<HTMLElement>("[data-pop-time]");
  if (label) label.textContent = fmtAt(Math.max(0, Math.min(dur, time)), dur);
  const thumb = pop.querySelector<HTMLElement>("[data-pop-thumb]");
  if (thumb) {
    const src = popFrames[frameAt(time, dur, COUNT)];
    thumb.style.backgroundImage = src ? `url("${src}")` : "";
    thumb.style.display = src ? "block" : "none"; /* بلا مصغّرات: التوقيت فقط */
  }
  const strip = pop.parentElement;
  if (strip) {
    const w = strip.getBoundingClientRect().width;
    const half = 62; /* نصف عرض البطاقة تقريباً */
    pop.style.left = `${Math.max(half, Math.min(w - half, x))}px`;
  }
}

/** قشرة النافذة: الفيديو + حالة المقطع + عرض الخطأ — يركّبها المضيف. */
export interface TrimShell {
  video(): HTMLVideoElement | null;
  getSection(): TrimState | null;
  setSection(s: TrimState | null): void;
  fail(msg: string): void;
}

/** مضيف مبني من قشرة النافذة + مدة الهدف (تفكيك index.ts — منطق واحد). */
export function makeTrimHost(dur: number, shell: TrimShell): TrimHost {
  return {
    duration: () => dur,
    state: shell.getSection,
    setSection: shell.setSection,
    seek: (time) => {
      const v = shell.video();
      if (v) v.currentTime = time;
    },
    fail: shell.fail,
  };
}

undefined/** ربط الشريط: سحب المقابض + نقرة تنقّل + معاينة + زوم بالعجلة. */
export function wireTrim(root: ParentNode, host: TrimHost): void {
  const strip = root.querySelector<HTMLElement>("[data-cells]");
  if (!strip) return;
  /** سحب مقبض جارٍ — معاينة السحب تتفوّق على معاينة التمرير. */
  let dragging = false;

  /** بعد أي تغيير في النافذة: أعد رسم المواضع ثم اطلب مصغّرات النافذة. */
  const applyView = (dur: number): void => {
    syncTrim(root, dur, host.state());
    scheduleThumbs(root);
  };

  strip.querySelectorAll<HTMLElement>("[data-handle]").forEach((handle) => {
    handle.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const which = handle.dataset.handle as "start" | "end";
      const rect = strip.getBoundingClientRect();
      const dur = host.duration();
      const span = spanOf(dur);
      // أقل طول مقطع = MIN_CLIP (قياس 2026-11-11: دونها غالب الملف ما قبل البداية)
      const gap = Math.min(MIN_CLIP, dur);
      let next: TrimState = host.state() ?? { start: 0, end: dur };
      // معاينة عائمة تتبع المؤشّر أثناء السحب — تظهر الآن وتختفي عند الفكّ
      dragging = true;
      setPop(root, true);
      movePop(root, which === "start" ? next.start : next.end, dur, ev.clientX - rect.left);
      const move = (e: PointerEvent): void => {
        const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        const time = snap(timeAt(ratio, dur), span);
        movePop(root, time, dur, e.clientX - rect.left);
        if (which === "start") next = { start: Math.min(time, next.end - gap), end: next.end };
        else next = { start: next.start, end: Math.max(time, next.start + gap) };
        next.start = Math.max(0, next.start);
        next.end = Math.min(Math.max(gap, dur), next.end);
        const full = next.start <= 0.001 && next.end >= dur - 0.001;
        host.setSection(full ? null : next);
        syncTrim(root, dur, full ? null : next);
      };
      const up = (): void => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        dragging = false;
        setPop(root, false);
        host.seek(host.state()?.start ?? 0);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
    });
  });

  /** تحريك النافذة بزر الفأرة الأوسط جارٍ — يمنع معاينة التمرير فوقه. */
  let panning = false;

  // تمرير المؤشّر فوق الشريط (بلا سحب) = نفس المعاينة تتبعه حتى يخرج
  strip.addEventListener("pointermove", (ev) => {
    if (dragging || panning || ev.pointerType === "touch") return;
    const rect = strip.getBoundingClientRect();
    const dur = host.duration();
    const x = ev.clientX - rect.left;
    const ratio = Math.max(0, Math.min(1, rect.width ? x / rect.width : 0));
    setPop(root, true);
    movePop(root, timeAt(ratio, dur), dur, x);
  });
  strip.addEventListener("pointerleave", () => {
    if (!dragging) setPop(root, false);
  });

  // ضغط مطوّل بزر الفأرة **الأوسط** على الشريط = تحريك النافذة المكبّرة
  // يميناً/يساراً (نمط برامج المونتاج — طلب المالك 2026-11-05)، فتصنع نافذة
  // تبدأ من الوسط أو من أي طرف ثم تسحب المقبض من الجهة الأخرى.
  // الزر الأيسر يبقى: نقرة = تنقّل · المقابض = قصّ.
  strip.addEventListener("pointerdown", (ev) => {
    if ((ev.target as HTMLElement).closest("[data-handle]")) return;
    const rect = strip.getBoundingClientRect();
    const dur = host.duration();

    if (ev.button === 1) {
      // زر الوسط: نمنع التمرير التلقائي للمتصفح ونبدأ التحريك
      ev.preventDefault();
      if (!(rect.width > 0) || !(dur > 0)) return;
      const b = bounds(dur);
      const x0 = ev.clientX;
      panning = true;
      strip.classList.add("is-panning");
      setPop(root, false);
      const move = (e: PointerEvent): void => {
        // خريطة مطلقة من نقطة الضغط: لا انزياح يتراكم مع الحركة
        const span = b.to - b.from;
        const shift = ((x0 - e.clientX) / rect.width) * span;
        const from = clampFrom(b.from + shift, span, dur, host.state());
        setView(from, from + span, dur);
        syncTrim(root, dur, host.state());
      };
      const up = (): void => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        panning = false;
        strip.classList.remove("is-panning");
        // المصغّرات تُجلب مرة واحدة بعد استقرار النافذة (كل إطار = عملية ffmpeg)
        scheduleThumbs(root);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
      return;
    }

    // الزر الأيسر: نقرة = تنقّل الفيديو لذلك الوقت (بلا تغيير النطاق)
    const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
    host.seek(timeAt(ratio, dur));
  });

  // قائمة سياق/تمرير تلقائي لزر الوسط لا تُفتح فوق الشريط
  strip.addEventListener("auxclick", (ev) => ev.preventDefault());

  // عجلة الفأرة: تقريب/تبعيد حول المؤشّر · Shift أو زر الوسط = إزاحة النافذة.
  // ‎preventDefault‎ يمنع تكبير صفحة WebView نفسها (سلوك المتصفح الافتراضي).
  strip.addEventListener(
    "wheel",
    (ev: WheelEvent) => {
      const dur = host.duration();
      if (!(dur > 0)) return;
      ev.preventDefault();
      const rect = strip.getBoundingClientRect();
      if (!(rect.width > 0)) return;
      const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
      const b = bounds(dur);
      const span = b.to - b.from;
      const delta = ev.deltaY !== 0 ? ev.deltaY : ev.deltaX;
      if (!delta) return;
      if (ev.shiftKey) {
        const shift = (delta / rect.width) * span * 1.2;
        const from = clampFrom(b.from + shift, span, dur, host.state());
        setView(from, from + span, dur);
      } else {
        const factor = delta < 0 ? 1 / ZOOM_STEP : ZOOM_STEP;
        const next = Math.max(Math.min(MIN_SPAN, dur), Math.min(dur, span * factor));
        // النافذة الجديدة تُحصر بنفس القاعدة: القصّة لا تُدفع خارج العرض
        const from = clampFrom(b.from + ratio * (span - next), next, dur, host.state());
        setView(from, from + next, dur);
      }
      applyView(dur);
    },
    { passive: false },
  );

  // نقرة مزدوجة = عرض كامل (إرجاع الزوم)، وزر التسمية يفعل الشيء نفسه
  const reset = (): void => {
    const dur = host.duration();
    resetWindow(dur);
    applyView(dur);
  };
  strip.addEventListener("dblclick", (ev) => {
    if ((ev.target as HTMLElement).closest("[data-handle]")) return;
    reset();
  });
  root.querySelector<HTMLElement>("[data-zoombtn]")?.addEventListener("click", reset);

  // حقول التوقيت: تعديل رقم برقم بلا محو الحقل + الطول من الحد الأيسر الثابت
  wireTimeEdit(root, {
    duration: host.duration,
    state: host.state,
    setSection: (s) => {
      host.setSection(s);
      applyView(host.duration());
    },
    sync: () => syncTrim(root, host.duration(), host.state()),
    reveal: (time) => {
      const dur = host.duration();
      const b = bounds(dur);
      if (!(dur > 0) || (time >= b.from && time <= b.to)) return;
      const span = b.to - b.from;
      const from = clampFrom(time - span / 2, span, dur, host.state());
      setView(from, from + span, dur);
      applyView(dur);
    },
    fail: host.fail,
  });
}
