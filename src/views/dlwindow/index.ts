/**
 * DownUltra — نافذة التحميل المنبثقة المنعزلة لكل مقطع (نمط IDM).
 * تُفتح من طبقة الأوامر بالمسمّي `dl-{id}`؛ تُعرض تقدّم وظيفة واحدة:
 * شارة حالة + شريط «أسطوانة الحبر» + نسبة/سرعة/ETA + أزرار إيقاف/استئناف/إلغاء،
 * وعند الاكتمال مسار الملف مع زر «فتح المجلد» (حوار الاكتمال في IDM).
 * ⚠️ موديور مستقل: لا يستورد من أي عرض آخر — المشتركات من components/ و lib/.
 */

import { t } from "../../lib/i18n";
import {
  listQueue,
  pauseJob,
  resumeJob,
  cancelJob,
  setJobCompress,
  type QueueJob,
  type CompressEvent,
} from "../../lib/ipc/queue";
import { revealPath } from "../../lib/ipc/download";
import { settingsGet } from "../../lib/ipc/settings";
import { esc, fmtBytes, fmtClock } from "../../components/format";
import {
  segChipHtml,
  threadsChipHtml,
  segmentsStripHtml,
  updateSegmentsStrip,
  compressBarHtml,
  updateCompressBar,
} from "../../components/progress";
import { icons } from "../../components/icons";
import { activityLabel } from "../../components/activity";

/** تقطيعات الإعدادات (تُقرأ مرة لكل نافذة) + آخر عدّاد معروف لكل وظيفة. */
let threadsN = 5;
void settingsGet()
  .then((s) => {
    threadsN = s.concurrent_fragments || 5;
  })
  .catch(() => undefined);
const frags = new Map<number, [number, number]>();

function isTerminal(s: QueueJob["state"]): boolean {
  return s === "done" || s === "failed" || s === "canceled";
}

function applyLocal(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>("[data-i18n]").forEach((el) => {
    el.textContent = t(el.dataset.i18n!);
  });
}

export function renderDownloadWindow(container: HTMLElement, jobId: number): void {
  const cleanups: Array<() => void> = [];
  let job: QueueJob | null = null;
  /** أقصى عرض بلغته هذه النافذة — لا تعود أصغر منه بعدها (طلب المالك). */
  let winW = 480;
  /** لحظة فتح النافذة — مصدر الزمن المنقضي حين لا تُطبع yt-dlp نسبة للقصّ. */
  const openedAt = Date.now();
  // نبض المنقضي: في وضع القصّ بلا نسبة تُعرض المدة المنقضية مكان النسبة
  const tick = window.setInterval(() => {
    const el = container.querySelector<HTMLElement>("[data-pct][data-tick]");
    if (el) el.textContent = fmtClock((Date.now() - openedAt) / 1000);
  }, 1000);
  cleanups.push(() => window.clearInterval(tick));

  container.innerHTML = `<div class="dlw" id="dlw"></div>`;
  void load();

  container.addEventListener(
    "du:before-dispose",
    () => {
      while (cleanups.length) cleanups.pop()?.();
    },
    { once: true },
  );

  // أحداث الطابور: تغيّر الحالة → إعادة رسم؛ تقدّم هذه الوظيفة → تحديث مكاني
  void (async () => {
    try {
      const { listen } = await import("@tauri-apps/api/event");
      const un1 = await listen("queue://changed", () => void load());
      const un2 = await listen("download://progress", (e) => {
        const p = e.payload as {
          job_id: number;
          percent: number;
          speed: string | null;
          eta: string | null;
          frag: [number, number] | null;
          stage: string | null;
        };
        if (p.job_id !== jobId) return;
        if (!job) {
          void load();
          return;
        }
        job.percent = p.percent;
        job.speed = p.speed;
        job.eta = p.eta;
        // مرحلة جديدة (تحليل/تنزيل/معالجة) تستدعي رسم الشارة — بلاها تحديث مكاني
        if (p.stage && p.stage !== job.stage) {
          job.stage = p.stage;
          paint();
          return;
        }
        paintProgress(p);
      });
      cleanups.push(un1, un2);
      const un3 = await listen<CompressEvent>("download://compress", (e) => {
        const p = e.payload;
        if (p.job_id !== jobId) return;
        if (!job) {
          void load();
          return;
        }
        job.compress_percent = p.percent;
        job.compress_state = p.state;
        job.compress_saved = p.saved;
        const root = container.querySelector<HTMLElement>("#dlw");
        if (!root) return;
        // أول حدث يرسم الشريط (كان التحميل قد اكتمل قبل الضغط) وإلا تحديث مكاني
        if (!root.querySelector("[data-cbar]")) paint();
        else
          updateCompressBar(root, {
            state: p.state,
            percent: p.percent,
            saved: p.saved,
          });
        // شارة النشاط تقول «جارٍ الضغط» فور بدء الضغط
        const actEl = root.querySelector<HTMLElement>("[data-act-chip]");
        if (actEl && job) {
          const act = activityLabel(job);
          if (act) actEl.textContent = act;
        }
      });
      cleanups.push(un3);
    } catch {
      /* وضع المتصفح: بلا أحداث */
    }
  })();

  async function load(): Promise<void> {
    try {
      const jobs = await listQueue();
      job = jobs.find((j) => j.id === jobId) ?? null;
    } catch {
      job = null;
    }
    paint();
  }

  function paintProgress(p: {
    percent: number;
    speed: string | null;
    eta: string | null;
    frag: [number, number] | null;
  }): void {
    const root = container.querySelector<HTMLElement>("#dlw");
    const fill = root?.querySelector<HTMLElement>("[data-fill]");
    const pctEl = root?.querySelector<HTMLElement>("[data-pct]");
    if (!root || !fill || !pctEl) {
      paint(); /* الشريط لم يُرسم بعد (انتقال إلى running) */
      return;
    }
    const pct = Math.max(0, Math.min(100, Math.floor(p.percent)));
    // القصّ لا يطبع نسبة حتى آخر سطر: شريط حيّ + زمن منقضي بدل 0% ثم قفزة 100%
    const unknown = pct <= 0 && job?.section != null;
    fill.closest(".bar")?.classList.toggle("is-unknown", unknown);
    if (unknown) {
      pctEl.textContent = fmtClock((Date.now() - openedAt) / 1000);
    } else {
      fill.style.width = `${pct}%`;
      fill.classList.toggle("is-full", pct >= 100);
      pctEl.textContent = `${pct}%`;
    }
    // الخانات الثلاث: سرعة · ETA · تقطيعات — تُملأ بما هو معروف فقط،
    // والفارغة تُخفى بالـCSS (`.bar-meta:empty`) بدل شرطات «—» بلا معنى.
    const meta = (k: string): HTMLElement | null =>
      root.querySelector<HTMLElement>(`.bar-meta[data-meta="${k}"]`);
    const sp = meta("speed");
    if (sp) sp.textContent = p.speed ?? "";
    const eta = meta("eta");
    if (eta) eta.textContent = p.eta ? `ETA ${p.eta}` : "";
    const seg = meta("seg");
    if (seg) seg.textContent = p.frag ? `${p.frag[0]}/${p.frag[1]}` : fragLabel(jobId);
    if (p.frag) frags.set(jobId, p.frag);
    // أول عدّاد يتلفّ → رسم كامل يضيف شريط التقطيعات ثم يستأنف التحديث المكاني
    if (p.frag && !root.querySelector("[data-strip]")) {
      paint();
      return;
    }
    updateSegmentsStrip(root, p.frag, p.percent);
  }

  /** تقطيعات هذه الوظيفة «a/b» أو "" (الفارغ يُخفى) — بدل شرطة «—». */
  function fragLabel(id: number): string {
    const f = frags.get(id);
    return f ? `${f[0]}/${f[1]}` : "";
  }

  function paint(): void {
    const root = container.querySelector<HTMLElement>("#dlw");
    if (!root) return;

    if (!job) {
      root.innerHTML = `<div class="dl-note" data-i18n="dlwin.missing"></div>`;
      applyLocal(root);
      return;
    }

    const pct = Math.max(0, Math.min(100, Math.floor(job.percent)));
    const title = job.title ?? job.url;
    // الضغط الجاري يُعلن نفسه في الشارة: compressing بدل done حتى ينتهي
    const compressing = job.compress_state === "running";
    const stateLabel = compressing
      ? t("queue.state.compressing")
      : t(`queue.state.${job.state}`);
    const pillClass =
      job.state === "running" || compressing
        ? "pill-run"
        : job.state === "done"
          ? "pill-ok"
          : job.state === "failed"
            ? "pill-err"
            : "";
    const showBar =
      job.state === "running" || job.state === "paused" || job.state === "done";
    // وضع القصّ بلا نسبة: شريط حيّ وزمن منقضي حتى وصول 100% (طلب المالك)
    const unknown =
      job.section !== null && job.state === "running" && job.percent <= 0;

    let detail = "";
    if (job.state === "done" && job.path) {
      // المسار الكامل كما حُفظ (الاسم يُعدَّل في نافذة الاختيار قبل التحميل)
      const size = fmtBytes(job.size);
      detail = `<div class="dlw-done">
        <div class="qjob-sub" title="${esc(job.path)}">${esc(job.path)}</div>
        <div class="qjob-sub">${size ? esc(size) : ""}</div>
      </div>`;
    } else if (job.message && (job.state === "failed" || job.state === "canceled")) {
      detail = `<div class="qjob-sub${job.state === "failed" ? " qjob-err" : ""}">${esc(job.message)}</div>`;
    }

    // أزرار أيقونية (Lucide) بدل النصّ — مع tooltip وaria للتسمية
    const icoBtn = (act: string, icon: string, label: string, extra = ""): string =>
      `<button class="dlw-ico${extra}" data-act="${act}" title="${esc(label)}" aria-label="${esc(label)}">${icon}</button>`;
    const pauseResume =
      job.state === "paused"
        ? icoBtn("resume", icons.play, t("queue.resume"))
        : job.state === "running" || job.state === "queued"
          ? icoBtn("pause", icons.pause, t("queue.pause"))
          : "";
    const cancelBtn = isTerminal(job.state)
      ? ""
      : icoBtn("cancel", icons.cancelX, t("queue.cancel"), " is-danger");
    const folderBtn =
      job.state === "done" && job.path
        ? `<button class="btn-primary btn-icon" data-act="folder" title="${esc(t("dlwin.folder"))}" aria-label="${esc(t("dlwin.folder"))}">${icons.folder}</button>`
        : "";

    const chips =
      segChipHtml(job.section, t("pick.trim")) +
      (job.section === null &&
      (job.state === "running" || job.state === "queued")
        ? threadsChipHtml(threadsN, t("dlwin.threads"))
        : "");
    // شارة النشاط الحقيقي: قصّ · ضغط · معالجة · تنزيل (طلب المالك)
    const activity = activityLabel(job);
    const actChip = activity
      ? `<span class="meta-chip meta-chip-act" data-act-chip>${esc(activity)}</span>`
      : "";
    // عرض المقطع بالثواني بجانب نطاقه (معلومة كاملة لا تُقرأ من الساعة)
    const clipLen = job.section
      ? Math.max(1, Math.round(job.section[1] - job.section[0]))
      : 0;
    const lenChip = clipLen ? `<span class="meta-chip">${clipLen}s</span>` : "";
    const subsChip = job.subs
      ? `<span class="meta-chip">${esc(t("dlwin.subs"))}: ${esc(job.subs)}</span>`
      : "";
    // مصغّر هذا التحميل من الميتاداتا — data-URL أو https فقط (بلا عنوان وهمي)
    // اتجاه التمرير يتبع لغة بداية الاسم: عربي ⇒ يمين→يسار، غيره ⇒ يسار→يمين
    const first = title.trimStart().charAt(0);
    const nameDir = /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/.test(first)
      ? "rtl"
      : "ltr";
    // مدة واحدة لكل نسخة: تتناسب مع الطول كي لا يصير التمرير صاروخاً
    const nameDur = Math.max(7, Math.min(28, Math.round(title.length * 0.42)));
    const nameLine = `<div class="dlw-name" data-name title="${esc(job.url)}">
      <div class="dlw-name-track" data-dir="${nameDir}" dir="${nameDir}" style="--dur:${nameDur}s">
        <span>${esc(title)}</span><span class="dlw-name-dup" aria-hidden="true">${esc(title)}</span>
      </div>
    </div>`;
    const thumb =
      job.thumb && /^(data:|https?:)/i.test(job.thumb)
        ? `<img class="dlw-thumb" src="${esc(job.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer" />`
        : "";
    // الضغط لكل مهمة: مُعلَّم افتراضياً إن كان مُفعّلاً في الإعدادات،
    // ويمكن إلغاؤه من هنا فيتجاوزه مسار الضغط بعد التحميل.
    const canCompress =
      !job.audio_only && job.state !== "failed" && job.state !== "canceled";
    const compressLocked = job.compress_state === "running";
    // كلمة «compress» قبل المربع (طلب المالك) ثم اسم المشفّر x264،
    // وبعده اختيار المحرّك CPU/GPU/Auto — يظهر عند التشاك فقط (طلب المالك).
    const engine = job.compress_engine ?? "auto";
    const engBtn = (key: string, label: string): string =>
      `<button class="dlw-eng${engine === key ? " on" : ""}" data-eng="${key}"${compressLocked ? " disabled" : ""}>${label}</button>`;
    const enginePick =
      job.compress_wanted && canCompress
        ? `<span class="dlw-engine" title="${esc(t("queue.compress.engine"))}">${engBtn("cpu", "CPU")}${engBtn("gpu", "GPU")}${engBtn("auto", "auto")}</span>`
        : "";
    const compressCheck = canCompress
      ? `<div class="dlw-check-row">
          <label class="dlw-check" title="${esc(t("dlwin.compress"))}">
            <span class="dlw-check-verb">${esc(t("queue.compress.verb"))}</span>
            <input type="checkbox" data-compress${job.compress_wanted ? " checked" : ""}${compressLocked ? " disabled" : ""} />
            <span>${esc(t("queue.compress"))}</span>
          </label>
          ${enginePick}
        </div>`
      : "";
    const strip =
      job.state === "running" && job.section === null
        ? segmentsStripHtml(threadsN, frags.get(jobId) ?? null)
        : "";

    root.innerHTML = `
      <div class="dlw-bar" data-tauri-drag-region>
        <span class="dlw-bar-brand" data-tauri-drag-region>Down<span class="dlw-bar-brand-u">Ultra</span></span>
        <span class="dlw-bar-fill" data-tauri-drag-region></span>
        <button class="dlw-wbtn" data-act="hide" title="${esc(t("dlwin.hide"))}" aria-label="${esc(t("dlwin.hide"))}">${icons.trayDown}</button>
        <button class="dlw-wbtn" data-act="wmin" title="${esc(t("dlwin.min"))}" aria-label="${esc(t("dlwin.min"))}">${icons.winMin}</button>
        <button class="dlw-wbtn" data-act="wmax" title="${esc(t("dlwin.max"))}" aria-label="${esc(t("dlwin.max"))}">${icons.winMax}</button>
        <button class="dlw-wbtn is-close" data-act="wclose" title="${esc(t("dlwin.close"))}" aria-label="${esc(t("dlwin.close"))}">${icons.winClose}</button>
      </div>

      <header class="dlw-head">
        ${thumb}
        <span class="pill ${pillClass}">${esc(stateLabel)}</span>
        ${chips}${lenChip}${subsChip}${actChip}
      </header>

      ${
        showBar
          ? `<div class="bar-wrap">
        <div class="bar${unknown ? " is-unknown" : ""}"><i data-fill class="${pct >= 100 ? "is-full" : ""}" style="width:${unknown ? 40 : pct}%"></i></div>
        ${strip}
        <div class="bar-stats">
          <span class="bar-pct" data-pct${unknown ? " data-tick" : ""}>${unknown ? fmtClock(0) : `${pct}%`}</span>
          <span class="bar-meta" data-meta="speed">${esc(job.speed ?? "")}</span>
          <span class="bar-meta" data-meta="eta">${job.eta ? `ETA ${esc(job.eta)}` : ""}</span>
          <span class="bar-meta" data-meta="seg" data-seg>${fragLabel(jobId)}</span>
        </div>
      </div>`
          : job.state === "queued"
            ? `<div class="dl-note dlw-idle" data-i18n="dlwin.queued"></div>`
            : ""
      }

      ${nameLine}

      ${compressCheck}

      ${compressBarHtml({
        state: job.compress_state,
        percent: job.compress_percent,
        saved: job.compress_saved,
      })}

      ${detail}

      <footer class="dlw-foot">
        ${folderBtn}${pauseResume}${cancelBtn}
      </footer>
    `;
    applyLocal(root);

    // اسم يدخل كاملاً في السطر = بلا تمرير (لا حركة بلا فائدة)
    const nameBox = root.querySelector<HTMLElement>("[data-name]");
    const nameTrack = nameBox?.querySelector<HTMLElement>(".dlw-name-track");
    if (nameBox && nameTrack) {
      const half = nameTrack.scrollWidth / 2;
      if (half <= nameBox.clientWidth + 6) nameBox.classList.add("is-fit");
    }

    root.querySelectorAll<HTMLButtonElement>("[data-act]").forEach((btn) => {
      btn.addEventListener("click", () => void act(btn.dataset.act!));
    });
    // الضغط: تغيير فوري محفوظ في الطابور ثم إعادة رسم (المربع يعكس الحقيقة)
    // اختيار المحرّك: يُحفظ على المهمة نفسها ويُعاد الرسم (يبدأ الضغط فوراً إن دعت الحاجة)
    root.querySelectorAll<HTMLButtonElement>("[data-eng]").forEach((btn) => {
      btn.addEventListener("click", () => {
        void (async () => {
          const eng = btn.dataset.eng as "cpu" | "gpu" | "auto";
          try {
            await setJobCompress(jobId, true, eng);
          } catch {
            /* وضع المتصفح: بلا باك-إند */
          }
          await load();
        })();
      });
    });
    root.querySelector<HTMLInputElement>("[data-compress]")?.addEventListener("change", (e) => {
      const box = e.currentTarget as HTMLInputElement;
      void (async () => {
        try {
          await setJobCompress(jobId, box.checked);
        } catch {
          /* وضع المتصفح: بلا باك-إند */
        }
        await load();
      })();
    });
    fitWindowSoon();
  }

  /**
   * أقلّ عرض يكفي لأوسع صفّ فعلي في النافذة (صفّ الرأس/الأرقام) — يُحسب من
   * المحتوى الحقيقي لا من رقم ثابت، فتُترك هوامش متساوية يميناً ويساراً بلا قصّ
   * (طلب المالك 2026-11-06: «أضف بقدر الفراغ الذي في اليسار إلى جهة اليمين»).
   */
  function fitWidth(root: HTMLElement): number {
    let need = 0;
    root.querySelectorAll<HTMLElement>(".dlw-head, .bar-stats").forEach((row) => {
      const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
      const kids = [...row.children] as HTMLElement[];
      const sum =
        kids.reduce((acc, el) => acc + Math.max(el.offsetWidth, el.scrollWidth), 0) +
        gap * Math.max(0, kids.length - 1);
      need = Math.max(need, sum);
    });
    // هامش .dlw الأفقي 16+16 وحافة 1+1
    return Math.max(480, Math.min(720, Math.ceil(need) + 34));
  }

  /** مقياس النافذة على قدر محتواها (طلب المالك) — بعد استقرار الرسم. */
  function fitWindowSoon(): void {
    window.setTimeout(() => {
      void (async () => {
        try {
          const { getCurrentWindow } = await import("@tauri-apps/api/window");
          const { LogicalSize } = await import("@tauri-apps/api/dpi");
          const el = container.querySelector<HTMLElement>(".dlw");
          if (!el) return;
          const h = Math.round(Math.min(760, Math.max(190, el.scrollHeight + 2)));
          // يبقى على أقصى عرض بلغه، والعناصر وحدها تتباعد داخله
          winW = Math.max(winW, fitWidth(el));
          await getCurrentWindow().setSize(new LogicalSize({ width: winW, height: h }));
        } catch {
          /* وضع المتصفح أو رفض — الحجم الحالي يبقى */
        }
      })();
    }, 40);
  }


  async function act(action: string): Promise<void> {
    try {
      if (action === "pause") await pauseJob(jobId);
      else if (action === "resume") await resumeJob(jobId);
      else if (action === "cancel") await cancelJob(jobId);
      else if (action === "wmin") {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        await getCurrentWindow().minimize();
        return;
      } else if (action === "wmax") {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        await getCurrentWindow().toggleMaximize();
        return;
      } else if (action === "wclose") {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        await getCurrentWindow().close();
        return;
      } else if (action === "hide") {
        // إخفاء إلى السشبة: التحميل يكمل في الخلفية — تُستعاد النافذة من قائمة السشبة
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        await getCurrentWindow().hide();
        return;
      } else if (action === "folder") {
        if (job?.path) await revealPath(job.path);
        return;
      }
    } catch {
      return; /* وضع المتصفح */
    }
    await load();
  }
}
