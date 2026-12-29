/**
 * DownUltra — بطاقة وظيفة واحدة في لوح الطابور (HTML صرف).
 * مُفكَّكة من `index.ts` بحدود الأسطر (AGENTS.md §3 · PLAN §9) — بلا حالة:
 * تأخذ الوظيفة وعدد الخيوط وتقطيعاتها وتُعيد وسمها.
 */
import { t } from "../../lib/i18n";
import { esc, fmtBytes } from "../../components/format";
import {
  segChipHtml,
  threadsChipHtml,
  segmentsStripHtml,
  compressBarHtml,
} from "../../components/progress";
import { icons } from "../../components/icons";
import { activityLabel } from "../../components/activity";
import type { QueueJob } from "../../lib/ipc/queue";

/** منتهية = لا عمل جارٍ عليها (تُحذف أو تُعاد). */
export function isTerminal(s: QueueJob["state"]): boolean {
  return s === "done" || s === "failed" || s === "canceled";
}

export function jobHtml(
  job: QueueJob,
  threadsN: number,
  frag: [number, number] | null,
): string {
  // الجارية تعرض نشاطها الحقيقي (تنزيل/قصّ/ضغط) لا اسماً جامعاً
  const activity = activityLabel(job);
  // إعادة محاولة تلقائية بعد خطأ شبكة عابر (403/DNS) — ليست انتظاراً عادياً
  const retrying = job.state === "queued" && job.stage === "retry";
  const label = retrying
    ? t("queue.state.retry")
    : activity || t(`queue.state.${job.state}`);
  const pillClass =
    job.state === "running"
      ? "pill-run"
      : job.state === "done"
        ? "pill-ok"
        : job.state === "failed"
          ? "pill-err"
          : "";
  const title = job.title ?? job.url;
  const pct = Math.max(0, Math.min(100, Math.floor(job.percent)));

  let body = "";
  if (job.state === "running") {
    body = `
      <div class="bar-wrap">
        <div class="bar"><i class="${pct >= 100 ? "is-full" : ""}" style="width:${pct}%"></i></div>
        ${segmentsStripHtml(job.section === null ? threadsN : 0, frag)}
        <div class="bar-stats">
          <span class="bar-pct">${pct}%</span>
          <span class="bar-meta">${esc(job.speed ?? "—")}</span>
          <span class="bar-meta">${job.eta ? `ETA ${esc(job.eta)}` : "—"}</span>
          <span class="bar-meta" data-seg>—</span>
        </div>
      </div>`;
  } else if (job.state === "done" && job.path) {
    const size = fmtBytes(job.size);
    body = `<div class="qjob-sub">${size ? `${size} · ` : ""}${esc(job.path)}</div>`;
  } else if (job.message && job.state !== "queued") {
    body = `<div class="qjob-sub${job.state === "failed" ? " qjob-err" : ""}">${esc(job.message)}</div>`;
  }

  // أزرار أيقونية (Lucide) بوسم `title` يشرح الوظيفة — طلب المالك 2026-11-10
  const iconBtn = (act: string, icon: string, text: string) =>
    `<button class="btn-quiet btn-icon" data-q-act="${act}" data-q-id="${job.id}" title="${esc(text)}" aria-label="${esc(text)}">${icon}</button>`;
  const winBtn = iconBtn("window", icons.appWindow, t("queue.win"));
  // المنتهية: إعادة التحميل · نسخ الرابط · حذف (طلب المالك 2026-11-10)
  const actions =
    winBtn +
    (isTerminal(job.state)
      ? iconBtn("redownload", icons.redo, t("queue.redownload")) +
        iconBtn("copy", icons.copy, t("queue.copy")) +
        iconBtn("remove", icons.xMark, t("queue.remove"))
      : (job.state === "paused"
          ? iconBtn("resume", icons.play, t("queue.resume"))
          : iconBtn("pause", icons.pause, t("queue.pause"))) +
        iconBtn("cancel", icons.xMark, t("queue.cancel")));

  const thumb =
    job.thumb && /^(data:|https?:)/i.test(job.thumb)
      ? `<img class="qjob-thumb" src="${esc(job.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer" />`
      : "";

  const chips =
    segChipHtml(job.section, t("pick.trim")) +
    (job.section === null && (job.state === "running" || job.state === "queued")
      ? threadsChipHtml(threadsN, t("dlwin.threads"))
      : "");

  return `
    <article class="qjob" data-job="${job.id}">
      <div class="qjob-head">
        ${thumb}
        <span class="pill ${pillClass}" data-pill>${esc(label)}</span>
        ${chips}
        <span class="qjob-title" title="${esc(job.url)}">${esc(title)}</span>
        <span class="qjob-actions">${actions}</span>
      </div>
      ${body}${compressBarHtml({
        state: job.compress_state,
        percent: job.compress_percent,
        saved: job.compress_saved,
      })}
    </article>`;
}
