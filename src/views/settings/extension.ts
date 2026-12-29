/**
 * DownUltra — بطاقة «إضافة المتصفح» في الإعدادات (طلب المالك 2026-11-27).
 * تكتشف المتصفحات المتاحة، ولكل متصفح زر ربط بأيقونة رابط: يعرض أولاً
 * التعليمات الخاصة به (تلقائية أو خطوات صفحة الإضافات)، وبعد موافقة المالك
 * يُفتح المتصفح وتُثبَّت الإضافة، ثم تظهر حالة «مربوط» من نبض الإضافة نفسه
 * عبر جسرها المحلي — فالحالة دليل اتصال حقيقي لا مجرّد ملفّات مكتوبة.
 * ⚠️ موديول مستقل: لا يستورد من أي عرض — المشتركات من components/ و lib/.
 */
import { applyI18n, t } from "../../lib/i18n";
import { esc } from "../../components/format";
import { icons } from "../../components/icons";
import { copyText } from "../../components/clipboard";
import { confirmDialog } from "../../components/dialog";
import {
  extensionState,
  installExtension,
  openExtensionPage,
  revealExtension,
  type BrowserInfo,
  type ExtensionState,
} from "../../lib/ipc/extension";

/** مؤقّت المراقبة (واحد لكل تركيب — إعادة الرسم تلغيه). */
let timer: number | null = null;

/** HTML البطاقة — تُدرَج قبل بطاقة اللغة. */
export function extensionCardHtml(): string {
  return `
      <section class="panel" id="ext-panel">
        <header class="panel-head">
          <h2 data-i18n="settings.ext.title"></h2>
          <span class="micro" data-i18n="settings.ext.sub"></span>
        </header>
        <div id="ext-list" class="ext-list"></div>
        <p class="ext-line">
          <span class="pill" id="ext-pill"></span>
          <span class="micro" id="ext-dir" dir="ltr"></span>
        </p>
        <p class="opt-note" data-i18n="settings.ext.note"></p>
        <div class="panel-foot">
          <span class="foot-note" id="ext-note" hidden></span>
          <span class="ext-tools">
            <button class="btn-quiet btn-icon" id="ext-copy" type="button" title="${t("settings.ext.copypath")}" aria-label="${t("settings.ext.copypath")}">${icons.copy}</button>
            <button class="btn-quiet btn-icon" id="ext-open" type="button" title="${t("settings.ext.open")}" aria-label="${t("settings.ext.open")}">${icons.expand}</button>
            <button class="btn-quiet btn-icon" id="ext-reveal" type="button" title="${t("settings.ext.reveal")}" aria-label="${t("settings.ext.reveal")}">${icons.folder}</button>
          </span>
        </div>
      </section>`;
}

/** تركيب البطاقة داخل صفحة الإعدادات (مرة واحدة لكل رسم). */
export function mountExtension(root: HTMLElement): void {
  if (timer !== null) {
    window.clearInterval(timer);
    timer = null;
  }
  const view = root.querySelector<HTMLElement>(".settings-view");
  if (!view || view.querySelector("#ext-panel")) return;
  const langPanel = view.querySelector("#set-lang")?.closest("section");
  if (langPanel) langPanel.insertAdjacentHTML("beforebegin", extensionCardHtml());
  else view.insertAdjacentHTML("beforeend", extensionCardHtml());
  applyI18n(view);
  wire(view);
}

function wire(view: HTMLElement): void {
  const list = view.querySelector<HTMLElement>("#ext-list")!;
  const pill = view.querySelector<HTMLElement>("#ext-pill")!;
  const dirEl = view.querySelector<HTMLElement>("#ext-dir")!;
  const note = view.querySelector<HTMLElement>("#ext-note")!;
  const revealBtn = view.querySelector<HTMLButtonElement>("#ext-reveal")!;
  const copyBtn = view.querySelector<HTMLButtonElement>("#ext-copy")!;
  const openBtn = view.querySelector<HTMLButtonElement>("#ext-open")!;

  let state: ExtensionState | null = null;
  let browsers: BrowserInfo[] = [];
  let painted = "";
  let busy = "";

  const flash = (text: string): void => {
    note.textContent = text;
    note.hidden = false;
  };

  /** صفّ متصفح: الاسم + الإصدار + حالة الربط + زر ربط بأيقونة رابط. */
  function rowHtml(b: BrowserInfo): string {
    const on = b.connected;
    const hint = t(on ? "settings.ext.relink" : "settings.ext.link");
    return `<div class="ext-row${on ? " is-on" : ""}">
      <span class="ext-name">${esc(b.name)}</span>
      <span class="micro" dir="ltr">${b.version ? `v${esc(b.version)}` : ""}</span>
      <span class="pill${on ? " pill-ok" : ""} ext-state">${on ? icons.link : ""}<span>${esc(t(on ? "settings.ext.rowOn" : "settings.ext.rowOff"))}</span></span>
      <button class="btn-quiet btn-icon ext-link" type="button" data-link="${esc(b.id)}" title="${esc(hint)}" aria-label="${esc(hint)}"${busy ? " disabled" : ""}>${icons.link}</button>
    </div>`;
  }

  function paint(): void {
    const sig = `${busy}|${browsers.map((b) => `${b.id}:${b.version ?? ""}:${b.connected ? 1 : 0}`).join("|")}`;
    if (sig === painted) return;
    painted = sig;
    list.innerHTML = browsers.length
      ? browsers.map(rowHtml).join("")
      : `<p class="opt-note">${esc(t("settings.ext.none"))}</p>`;
  }

  /** تعليمات هذا المتصفح بعينه: تلقائي، أو خطوات صفحة الإضافات إن رفض العلم. */
  function guide(b: BrowserInfo): string {
    const lines = [`${b.name}${b.version ? ` ${b.version}` : ""}`];
    lines.push(t(b.flag_ok ? "settings.ext.dlgAuto" : "settings.ext.dlgManual"));
    if (!b.flag_ok) {
      lines.push(t("settings.ext.step1"), t("settings.ext.step2"), t("settings.ext.step3"));
    }
    lines.push(`${t("settings.ext.pathLabel")} ${state?.dir ?? ""}`);
    lines.push(t("settings.ext.dlgFooter"));
    return lines.join("\n");
  }

  /** الرابط يُفتح فقط بعد موافقة صريحة على التعليمات المعروضة. */
  async function connect(id: string): Promise<void> {
    const target = browsers.find((b) => b.id === id);
    if (!target || busy) return;
    const ok = await confirmDialog(guide(target), {
      title: t("settings.ext.title"),
      okLabel: t("settings.ext.dlgOk"),
      cancelLabel: t("settings.ext.dlgCancel"),
    });
    if (!ok) return;
    busy = id;
    paint();
    flash(t("settings.ext.busy"));
    try {
      const result = await installExtension(id);
      const copied = await copyText(result.dir);
      flash(
        copied
          ? t(result.launched ? "settings.ext.done" : "settings.ext.manual")
          : t("settings.ext.copyfail"),
      );
    } catch (e) {
      flash(`${t("settings.ext.failed")}: ${String(e)}`);
    } finally {
      busy = "";
      await refresh();
    }
  }

  /** حالة حيّة: المتصفحات + نبض الإضافة + مجلدها (بلا إعادة رسم زائدة). */
  async function refresh(): Promise<void> {
    try {
      state = await extensionState();
      browsers = state.browsers;
      paint();
      pill.className = state.connected ? "pill pill-ok" : "pill";
      pill.textContent = t(state.connected ? "settings.ext.connected" : "settings.ext.offline");
      dirEl.textContent = state.dir;
      dirEl.title = state.dir;
    } catch {
      // وضع المتصفح أو باك-إند غائب: لا فحص معلّق
      pill.className = "pill";
      pill.textContent = t("settings.ext.offline");
    }
  }

  list.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLElement>("[data-link]");
    if (btn) void connect(btn.dataset.link || "");
  });

  revealBtn.addEventListener("click", () => {
    void revealExtension().catch(() => flash(t("settings.ext.copyfail")));
  });

  // نسخ المسار يدوياً: بعض الأجهزة لا تنسخه تلقائياً بعد «ربط الإضافة»
  copyBtn.addEventListener("click", () => {
    void (async () => {
      const copied = state ? await copyText(state.dir) : false;
      flash(t(copied ? "settings.ext.copied" : "settings.ext.copyfail"));
    })();
  });

  // فتح صفحة الإضافة: يُفتح بعنصر المتصفح نفسه مع `chrome://extensions/`
  openBtn.addEventListener("click", () => {
    openBtn.disabled = true;
    void openExtensionPage()
      .then(() => flash(t("settings.ext.open")))
      .catch(() => flash(t("settings.ext.failed")))
      .finally(() => {
        openBtn.disabled = false;
      });
  });

  // نبضة كل 5 ث: «مربوط» يظهر وحده بعد تحميل الإضافة في المتصفح
  timer = window.setInterval(() => void refresh(), 5000);
  view.addEventListener(
    "du:before-dispose",
    () => {
      if (timer !== null) window.clearInterval(timer);
      timer = null;
    },
    { once: true },
  );
  void refresh();
}
