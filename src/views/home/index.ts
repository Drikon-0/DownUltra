/**
 * DownUltra — العرض الرئيسي (Home)
 * المرحلة 4: تحليل الرابط → اختيار الجودة/الصوت → إضافة إلى طابور التحميل،
 * مع لوح الطابور الحيّ (إيقاف/استئناف/إلغاء/حذف) أسفل النتيجة.
 * التصميم المعتمد: «ريزوغراف حبران» (جلسة Impeccable 38b76dc3).
 * ⚠️ موديور مستقل: لا يستورد من أي عرض آخر — المشتركات من components/ و lib/.
 */

import { t } from "../../lib/i18n";
import { esc } from "../../components/format";
import { statusMarkup } from "../../components/status";
import {
  updateSegmentsStrip,
  updateCompressBar,
} from "../../components/progress";
import { getAppInfo } from "../../lib/ipc/app";
import { analyze, downloadWindow, openPicker } from "../../lib/ipc/download";
import { settingsGet } from "../../lib/ipc/settings";
import { extractSteam, isSteamUrl } from "../../lib/ipc/steam";
import {
  listQueue,
  addToQueue,
  pauseJob,
  resumeJob,
  cancelJob,
  removeJob,
  clearFinished,
  type QueueJob,
  type CompressEvent,
} from "../../lib/ipc/queue";
import { icons } from "../../components/icons";
import { copyText } from "../../components/clipboard";
import { isTerminal, jobHtml } from "./job-row";
import { activityLabel } from "../../components/activity";
import { alertDialog, confirmDialog } from "../../components/dialog";

type Phase = "idle" | "analyzing";

/** رابط صفحة موقع عامة بلا محتوى (‎https://www.youtube.com/‎ وأمثالها)؟
 *  مسار فارغ = لا فيديو ولا قائمة ولا قناة داخله، فلا معنى لإرساله للمحرك. */
function isSiteHome(link: string): boolean {
  try {
    const u = new URL(link);
    return u.pathname.replace(/\/+$/, "") === "";
  } catch {
    return true; /* رابط غير قابل للقراءة أصلاً */
  }
}

/** تنبيه داخلي بثيم البرنامج: يُطلب رابط صالح بدل الصفحة الرئيسية. */
function warnInvalidLink(): Promise<void> {
  return alertDialog(t("home.invalid.link"));
}

/** الحالة module-level: تبديل اللغة يعيد تركيب العرض ولا يفقد الجولة. */
let cleanups: Array<() => void> = [];
let phase: Phase = "idle";
let note: { text: string; isError: boolean } | null = null;
let noBackend = false;
let queueJobs: QueueJob[] = [];
/** تقطيعات الإعدادات + آخر عدّاد معروف لكل وظيفة (شريط الأجزاء نمط IDM). */
let threadsN = 5;
const frags = new Map<number, [number, number]>();

function dispose(): void {
  while (cleanups.length) {
    const fn = cleanups.pop();
    fn?.();
  }
}

function detectNoBackend(e: unknown): boolean {
  return String(e).includes("__TAURI");
}

export function renderHome(container: HTMLElement): void {
  dispose();
  void settingsGet()
    .then((s) => {
      threadsN = s.concurrent_fragments || 5;
    })
    .catch(() => undefined);
  container.innerHTML = `
    <div class="hero">
      <span class="hero-slab" aria-hidden="true"></span>
      <span class="hero-halftone" aria-hidden="true"></span>

      <div class="hero-lock-wrap">
        <div class="hero-lock">
          <img class="hero-logo" src="/icon.svg" alt="" />
          <div class="hero-name">
            <span class="brand-down" data-i18n="app.name.down">Down</span><span class="brand-ultra" data-i18n="app.name.ultra">Ultra</span>
          </div>
        </div>
      </div>

      <h1 class="hero-title" data-i18n="home.title"></h1>
      <p class="hero-sub" data-i18n="home.subtitle"></p>

      <div class="cmd">
        <input id="url-input" class="cmd-input" type="url" data-i18n-placeholder="home.url.placeholder" spellcheck="false" autocomplete="off" autocapitalize="off" />
        <button id="analyze-btn" class="cmd-btn" title="${esc(t("home.paste"))}" aria-label="${esc(t("home.paste"))}">${icons.paste}</button>
      </div>

      <div class="dl-result" id="dl-result"></div>

      <div class="hero-foot">
        <div id="app-status"></div>
      </div>
    </div>

    <div class="queue-panel" id="queue-panel"></div>
  `;

  container.querySelectorAll<HTMLElement>("[data-i18n]").forEach((el) => {
    el.textContent = t(el.dataset.i18n!);
  });
  container.querySelectorAll<HTMLInputElement>("[data-i18n-placeholder]").forEach((el) => {
    el.placeholder = t(el.dataset.i18nPlaceholder!);
  });

  const urlInput = container.querySelector<HTMLInputElement>("#url-input")!;
  const analyzeBtn = container.querySelector<HTMLButtonElement>("#analyze-btn")!;

  function syncAnalyzeBtn(): void {
    // زر «لصق» يعمل ولو كان الحقل فارغاً — يُعطَّل أثناء الجلب فقط
    analyzeBtn.disabled = phase === "analyzing";
    // حركة البطل: الشريط يستوي ويصعد مع النص عند وجود رابط (طلب المالك)
    container
      .querySelector(".hero")
      ?.classList.toggle("has-url", urlInput.value.trim() !== "");
  }

  urlInput.addEventListener("input", syncAnalyzeBtn);
  urlInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && urlInput.value.trim() && phase !== "analyzing") void runAnalyze();
  });
  // لصق يدوي (Ctrl+V) داخل الحقل → جلب فوري مباشرة
  urlInput.addEventListener("paste", () => {
    window.setTimeout(() => {
      if (urlInput.value.trim() && phase === "idle") void runAnalyze();
    }, 0);
  });

  analyzeBtn.addEventListener("click", () => void runPaste());

  const paintStatus = (markup: string): void => {
    const el = container.querySelector<HTMLElement>("#app-status");
    if (el) el.innerHTML = markup;
  };
  getAppInfo()
    // النجاح صامت تماماً: لا نقطة خضراء ولا نص أسفل الواجهة (طلب المالك 2026-10-27)
    .then(() => paintStatus(""))
    .catch(() => paintStatus(statusMarkup("warn", t("home.status.nobackend"))));

  // أحداث الطابور والتقدّم من Rust
  void (async () => {
    try {
      const { listen } = await import("@tauri-apps/api/event");
      const un1 = await listen("queue://changed", () => void refreshQueue());
      const un2 = await listen("download://progress", (e) => {
        paintJobProgress(
          e.payload as {
            job_id: number;
            percent: number;
            speed: string | null;
            eta: string | null;
            frag: [number, number] | null;
            stage: string | null;
          },
        );
      });
      const un3 = await listen<CompressEvent>("download://compress", (e) => {
        paintJobCompress(e.payload);
      });
      cleanups.push(un1, un2, un3);
    } catch {
      /* وضع المتصفح: بلا أحداث */
    }
  })();

  container.addEventListener("du:before-dispose", dispose, { once: true });
  renderNote();
  syncAnalyzeBtn();
  void refreshQueue();

  /** زر «لصق»: يلتقط الرابط من الحافظة ويجلبه فوراً (فيديو أو قائمة). */
  async function runPaste(): Promise<void> {
    if (phase === "analyzing") return;
    let text = "";
    try {
      text = (await navigator.clipboard.readText()).trim();
    } catch {
      text = "";
    }
    if (!/^https?:\/\//i.test(text)) {
      // حافظة فيها نص ليس رابطاً: تنبيه منبثق بدل سطر صغير يُفوَّت (طلب المالك)
      if (text) void warnInvalidLink();
      note = { text: t("home.paste.failed"), isError: false };
      phase = "idle";
      renderNote();
      return;
    }
    if (isSiteHome(text)) {
      void warnInvalidLink();
      return;
    }
    urlInput.value = text;
    syncAnalyzeBtn();
    await runAnalyze();
  }

  /** خيط التحليل المتوهّج حول حدّ شريط الأمر — يختفي مع فتح نافذة التحميلات. */
  function setBusy(on: boolean): void {
    container.querySelector(".cmd")?.classList.toggle("is-busy", on);
  }

  async function runAnalyze(): Promise<void> {
    const url = urlInput.value.trim();
    if (!url || phase === "analyzing") return;
    // الصفحة الرئيسية للموقع (‎youtube.com/‎) ليست رابطاً قابلاً للتحليل
    if (isSiteHome(url)) {
      void warnInvalidLink();
      return;
    }
    phase = "analyzing";
    note = null;
    renderNote();
    syncAnalyzeBtn();
    setBusy(true);
    try {
      // Steam له مستخرجه الخاص (yt-dlp لا يقرأ صفحات المتجر) — بطاقة اللعبة + مقاطعها
      const steam = isSteamUrl(url) ? await extractSteam(url) : null;
      const meta = steam ? steam.meta : await analyze(url);
      noBackend = false;
      // لا بطاقة خيارات في الرئيسية — كل الخيارات في نافذة الاختيار (طلب المالك)
      // الخيط يستمر حتى فتح النافذة ثم يختفي (تعطّل صامتاً في وضع المتصفح)
      await openPicker({ url, meta, game: steam?.game ?? null }).catch(() => {});
    } catch (e) {
      noBackend = detectNoBackend(e);
      note = {
        text: noBackend
          ? t("home.dl.nobackend")
          : `${t("home.analyze.failed")}: ${String(e)}`,
        isError: !noBackend,
      };
    } finally {
      phase = "idle";
      setBusy(false);
      renderNote();
      syncAnalyzeBtn();
    }
  }

  /** مساحة النائبات وحدها: لا بطاقة خيارات في الرئيسية — الكل في نافذة الاختيار. */
  /** رسالة عابرة (نسخ/فشل إضافة) تختفي وحدها — لا تُلتصق تحت الشريط. */
  function flashNote(text: string, isError = false): void {
    note = { text, isError };
    renderNote();
    window.setTimeout(() => {
      if (note?.text === text) {
        note = null;
        renderNote();
      }
    }, 2600);
  }

  function renderNote(): void {
    const root = container.querySelector<HTMLElement>("#dl-result");
    if (!root) return;
    if (phase === "analyzing") {
      // الكلمة استُبدلت بخيط متوهّج على حدّ الحقل (طلب المالك 2026-10-28)
      root.innerHTML = "";
      return;
    }
    root.innerHTML = note
      ? `<div class="dl-note ${note.isError ? "dl-note-err" : ""}">${esc(note.text)}</div>`
      : "";
  }


  /* ── لوح الطابور ── */

  async function refreshQueue(): Promise<void> {
    try {
      queueJobs = await listQueue();
    } catch {
      return; /* وضع المتصفح */
    }
    paintQueue();
  }

  function paintQueue(): void {
    const root = container.querySelector<HTMLElement>("#queue-panel");
    if (!root) return;
    if (!queueJobs.length) {
      root.innerHTML = "";
      return;
    }
    frags.clear();
    const hasFinished = queueJobs.some((j) => isTerminal(j.state));
    root.innerHTML = `
      <div class="queue-head">
        <h2 data-i18n="queue.title"></h2>
        ${
          hasFinished
            ? `<button class="btn-ghost btn-icon" data-q-act="clear" title="${esc(t("queue.clear"))}" aria-label="${esc(t("queue.clear"))}">${icons.trash}</button>`
            : ""
        }
      </div>
      ${queueJobs.map((j) => jobHtml(j, threadsN, frags.get(j.id) ?? null)).join("")}
    `;
    applyLocal(root);
    root.querySelectorAll<HTMLButtonElement>("[data-q-act]").forEach((btn) => {
      btn.addEventListener("click", () =>
        void handleQueueAct(btn.dataset.qAct!, Number(btn.dataset.qId)),
      );
    });
  }

  async function handleQueueAct(act: string, id: number): Promise<void> {
    const job = queueJobs.find((j) => j.id === id);
    if (act === "copy") {
      flashNote(job && (await copyText(job.url)) ? t("queue.copied") : t("queue.copy.failed"));
      return;
    }
    // إعادة التحميل: نفس الرابط وبنفس الاختيار والقصّة والاسم — بلا تحليل جديد
    if (act === "redownload") {
      if (job) {
        try {
          await addToQueue({
            url: job.url,
            selector: job.selector,
            audioOnly: job.audio_only,
            title: job.title ?? undefined,
            name: job.name,
            part: job.part,
            thumb: job.thumb,
            subs: job.subs,
            section: job.section,
          });
        } catch (e) {
          flashNote(
            String(e).includes("duplicate")
              ? t("queue.redownload.dup")
              : `${t("queue.redownload.failed")}: ${String(e)}`,
            true,
          );
        }
      }
      await refreshQueue();
      return;
    }
    try {
      if (act === "pause") await pauseJob(id);
      else if (act === "resume") await resumeJob(id);
      else if (act === "cancel") await cancelJob(id);
      else if (act === "remove") await removeJob(id);
      else if (act === "window") await downloadWindow(id, true);
      else if (act === "clear") {
        // المسح صار يحذف الملفات المحمّلة من القرص — تأكيد قبل حذف نهائي
        const ok = await confirmDialog(t("queue.clear_confirm"), { title: t("queue.title") });
        if (!ok) return;
        await clearFinished();
      }
    } catch {
      return; /* وضع المتصفح */
    }
    await refreshQueue();
  }

  /** تحديث مكان للوظيفة الجارية دون إعادة رسم اللوح كاملاً (كل تick). */
  function paintJobProgress(p: {
    job_id: number;
    percent: number;
    speed: string | null;
    eta: string | null;
    frag: [number, number] | null;
    stage?: string | null;
  }): void {
    const job = queueJobs.find((j) => j.id === p.job_id);
    if (!job) {
      void refreshQueue();
      return;
    }
    job.percent = p.percent;
    job.speed = p.speed;
    job.eta = p.eta;
    if (p.stage) job.stage = p.stage;
    const el = container.querySelector<HTMLElement>(
      `#queue-panel .qjob[data-job="${p.job_id}"]`,
    );
    const fill = el?.querySelector<HTMLElement>(".bar i");
    const pctEl = el?.querySelector<HTMLElement>(".bar-pct");
    if (!el || !fill || !pctEl) {
      paintQueue(); /* الشريط لم يُرسم بعد (انتقال إلى running) */
      return;
    }
    const pct = Math.max(0, Math.min(100, Math.floor(p.percent)));
    fill.style.width = `${pct}%`;
    fill.classList.toggle("is-full", pct >= 100);
    pctEl.textContent = `${pct}%`;
    // الشارة تتبدّل حيّاً مع المرحلة (تنزيل ← معالجة ← ضغط)
    const pillEl = el.querySelector<HTMLElement>("[data-pill]");
    const act = activityLabel(job);
    if (pillEl && act) pillEl.textContent = act;
    const metas = el.querySelectorAll<HTMLElement>(".bar-meta");
    if (metas[0]) metas[0].textContent = p.speed ?? "—";
    if (metas[1]) metas[1].textContent = p.eta ? `ETA ${p.eta}` : "—";
    if (metas[2]) metas[2].textContent = p.frag ? `${p.frag[0]}/${p.frag[1]}` : "—";
    if (p.frag) frags.set(p.job_id, p.frag);
    // أول عدّاد يتلفّ → رسم كامل يضيف شريط التقطيعات ثم يستأنف التحديث المكاني
    if (p.frag && !el.querySelector("[data-strip]")) {
      paintQueue();
      return;
    }
    updateSegmentsStrip(el, p.frag, p.percent);
  }

  /** شريط الضغط الأصفر: أول حدث يرسمه، وما بعده تحديث مكاني بلا إعادة رسم. */
  function paintJobCompress(p: CompressEvent): void {
    const job = queueJobs.find((j) => j.id === p.job_id);
    if (job) {
      job.compress_percent = p.percent;
      job.compress_state = p.state;
      job.compress_saved = p.saved;
    }
    const el = container.querySelector<HTMLElement>(
      `#queue-panel .qjob[data-job="${p.job_id}"]`,
    );
    if (!el) return;
    if (!el.querySelector("[data-cbar]")) {
      paintQueue(); /* الشريط لم يُرسم بعد (الضغط بدأ للتوّ) */
      return;
    }
    updateCompressBar(el, {
      state: p.state,
      percent: p.percent,
      saved: p.saved,
    });
    // الشارة تقول «جارٍ الضغط» ما دام الضغط جارياً (قد تكون الحالة منجزة)
    const pillEl = el.querySelector<HTMLElement>("[data-pill]");
    const act = activityLabel(job ?? { state: "running", stage: null, section: null, audio_only: false, compress_state: p.state });
    if (pillEl && act) pillEl.textContent = act;
  }

  function applyLocal(root: HTMLElement): void {
    root.querySelectorAll<HTMLElement>("[data-i18n]").forEach((el) => {
      el.textContent = t(el.dataset.i18n!);
    });
  }
}
