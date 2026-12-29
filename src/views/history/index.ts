/**
 * DownUltra — عرض السجل (المرحلة 4): القائمة + إحصاء + مسح.
 * ⚠️ موديور مستقل: لا يستورد من أي عرض آخر — المشتركات من components/ و lib/.
 */

import { t } from "../../lib/i18n";
import { icons } from "../../components/icons";
import { esc } from "../../components/format";
import { listHistory, clearHistory, type HistoryEntry } from "../../lib/ipc/history";
import { analyze, openPicker } from "../../lib/ipc/download";
import { confirmDialog } from "../../components/dialog";
import { copyText } from "../../components/clipboard";

function fmtDate(at: number): string {
  const lang = document.documentElement.lang || "en";
  return new Date(at * 1000).toLocaleString(lang === "ar" ? "ar" : "en-GB");
}

export function renderHistoryView(container: HTMLElement): void {
  container.innerHTML = `
    <div class="page-view hist-view">
      <h1 data-i18n="history.title"></h1>
      <p class="page-subtitle" data-i18n="history.subtitle"></p>

      <div class="hist-bar">
        <span class="micro" id="hist-stats"></span>
        <div class="hist-actions">
          <button class="btn-quiet btn-icon" data-h-act="clear" title="${esc(t("history.clear"))}" aria-label="${esc(t("history.clear"))}">${icons.trash}</button>
        </div>
      </div>

      <div class="dl-note" id="hist-note" hidden></div>
      <div class="hist-list" id="hist-list"></div>
    </div>
  `;
  applyLocal(container);

  container.querySelectorAll<HTMLButtonElement>("[data-h-act]").forEach((btn) => {
    btn.addEventListener("click", () => void handle(btn.dataset.hAct!));
  });

  renderSkeleton();
  void load();

  /** هيكل تحميل (Skeleton): يملأ المساحة قبل وصول القائمة بلا وميض. */
  function renderSkeleton(): void {
    const list = container.querySelector<HTMLElement>("#hist-list");
    if (!list) return;
    list.innerHTML = Array.from(
      { length: 3 },
      () => `
      <article class="hist-item hist-skel" aria-hidden="true">
        <span class="skel skel-thumb"></span>
        <div class="hist-main">
          <span class="skel skel-line" style="width:64%"></span>
          <span class="skel skel-line" style="width:42%"></span>
          <span class="skel skel-line" style="width:28%"></span>
        </div>
      </article>`,
    ).join("");
  }

  async function load(): Promise<void> {
    try {
      const entries = await listHistory();
      renderList(entries);
      note("", false);
    } catch (e) {
      renderList([]);
      note(
        String(e).includes("__TAURI") ? t("history.empty") : String(e),
        !String(e).includes("__TAURI"),
      );
    }
  }

  function note(text: string, isError: boolean): void {
    const el = container.querySelector<HTMLElement>("#hist-note");
    if (!el) return;
    el.hidden = !text;
    el.textContent = text;
    el.classList.toggle("dl-note-err", isError);
  }

  function renderList(entries: HistoryEntry[]): void {
    const stats = container.querySelector<HTMLElement>("#hist-stats");
    const list = container.querySelector<HTMLElement>("#hist-list");
    if (!list) return;
    const ok = entries.filter((e) => e.ok).length;
    if (stats) {
      stats.textContent = entries.length
        ? `${entries.length} · ${t("history.ok")} ${ok} · ${t("history.fail")} ${entries.length - ok}`
        : "";
    }
    if (!entries.length) {
      list.innerHTML = `<div class="dl-note" data-i18n="history.empty"></div>`;
      applyLocal(list);
      return;
    }
    list.innerHTML = entries
      .map((e) => {
        const label = e.ok ? t("history.ok") : t("history.fail");
        const pill = e.ok ? "pill-ok" : "pill-err";
        const detail = e.ok
          ? (e.path ?? "")
          : (e.message || e.path || "");
        const thumb =
          e.thumb && /^(data:|https?:)/i.test(e.thumb)
            ? `<img class="hist-thumb" src="${esc(e.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer" />`
            : `<span class="hist-thumb hist-thumb-ph">${icons.download}</span>`;
        // أزرار الصف: إعادة التحميل (تحليل من جديد → نافذة الاختيار) ونسخ الرابط
        const redl = esc(t("queue.redownload"));
        const copy = esc(t("queue.copy"));
        return `
        <article class="hist-item ${e.ok ? "ok" : "fail"}">
          <span class="pill ${pill}">${esc(label)}</span>
          ${thumb}
          <div class="hist-main">
            <span class="hist-title">${esc(e.title ?? e.url)}</span>
            ${detail ? `<span class="hist-detail">${esc(detail)}</span>` : ""}
            <span class="hist-date">${esc(fmtDate(e.at))} · ${esc(e.url)}</span>
          </div>
          <div class="hist-row-actions">
            <button class="btn-quiet btn-icon" data-h-redl="${esc(e.url)}" title="${redl}" aria-label="${redl}">${icons.redo}</button>
            <button class="btn-quiet btn-icon" data-h-copy="${esc(e.url)}" title="${copy}" aria-label="${copy}">${icons.copy}</button>
          </div>
        </article>`;
      })
      .join("");
    list.querySelectorAll<HTMLButtonElement>("[data-h-redl]").forEach((btn) => {
      btn.addEventListener("click", () => void handleRow(btn.dataset.hRedl!, "redl"));
    });
    list.querySelectorAll<HTMLButtonElement>("[data-h-copy]").forEach((btn) => {
      btn.addEventListener("click", () => void handleRow(btn.dataset.hCopy!, "copy"));
    });
  }

  /** نسخ رابط صفّ + إعادة تحميله بنفس المسار (تحليل → نافذة الاختيار). */
  async function handleRow(url: string, act: "copy" | "redl"): Promise<void> {
    if (act === "copy") {
      note((await copyText(url)) ? t("queue.copied") : t("queue.copy.failed"), false);
      return;
    }
    note(t("queue.redownload.busy"), false);
    try {
      const meta = await analyze(url);
      await openPicker({ url, meta });
      note("", false);
    } catch (e) {
      note(`${t("queue.redownload.failed")}: ${String(e)}`, true);
    }
  }

  async function handle(act: string): Promise<void> {
    if (act !== "clear") return;
    try {
      if (!(await confirmDialog(t("history.confirm_clear"), { title: t("history.title") }))) return;
      await clearHistory();
      await load();
    } catch (e) {
      note(String(e), true);
    }
  }

  function applyLocal(root: HTMLElement): void {
    root.querySelectorAll<HTMLElement>("[data-i18n]").forEach((el) => {
      el.textContent = t(el.dataset.i18n!);
    });
  }
}
