/**
 * DownUltra — عرض الضاغط: اسحب فيديوهاتك (أو اخترها) فيُضغط كل ملف محلياً
 * بـ x264 عبر ffmpeg، بشرائط تقدّم ونتيجة «وفّر …» لكل ملف.
 * ⚠️ موديور مستقل: لا يستورد من أي عرض — المشتركات من components/ و lib/.
 * الحالة تبقى في الموديول، فالتنقّل بين التبويبات لا يُفقد القائمة ولا يقطع ضغطاً جارياً.
 */
import { t } from "../../lib/i18n";
import { esc, fmtBytes, fmtDuration } from "../../components/format";
import { icons } from "../../components/icons";
import {
  compressLocal,
  compressNotify,
  onCompressFile,
  probeFiles,
  type FileState,
} from "../../lib/ipc/compress";
import { overlayHtml, wireDropOverlay } from "./drop";
import {
  CODECS,
  FORMATS,
  LEVELS,
  TARGET_VMAF,
  rowHtml,
  rowPercent,
  statusText,
  subText,
  type Row,
} from "./rows";

/** الامتدادات المقبولة — مطابقة لـ`core::compress::VIDEO_EXTS`. */
const VIDEO_EXTS = [
  "mp4",
  "mkv",
  "webm",
  "mov",
  "avi",
  "flv",
  "ts",
  "m4v",
  "wmv",
];

const rows = new Map<string, Row>();
/** المختار بخانة الاختيار — فارغ يعني «ابدأ كل المنتظرة» (السلوك السابق). */
const picked = new Set<string>();
/** من ينتظر نتيجة ملف (للتشغيل التسلسلي) — المفتاح مسمّى الصف. */
const waiters = new Map<string, (state: FileState) => void>();

let seq = 0;
let quality = "high";
/** صيغة الخروج الحالية — تُطبَّق على ما يُضاف بعدها. */
let format = "mp4";
/** المُرمِّز الحالي — يُطبَّق على ما يُضاف بعده. */
let codec = "auto";
let busy = false;
let host: HTMLElement | null = null;
let unlisten: (() => void) | null = null;
let noteTimer = 0;

const q = <T extends HTMLElement>(sel: string): T | null =>
  host?.querySelector<T>(sel) ?? null;

/** إعادة رسم القائمة كاملة (إضافة/إزالة/إفراغ). */
function paintList(): void {
  const list = q<HTMLElement>("[data-list]");
  if (!list) return;
  list.innerHTML = rows.size
    ? [...rows.values()].map((r) => rowHtml(r, picked)).join("")
    : `<div class="cmp-empty">${icons.film}<span>${esc(t("cmp.empty"))}</span></div>`;
}

/** تحديث صف واحد بلا إعادة بناء (كل حدث تقدّم). */
function paintRow(id: string): void {
  const r = rows.get(id);
  const el = host?.querySelector<HTMLElement>(`[data-row="${id}"]`);
  if (!r || !el) return;
  el.dataset.state = r.state;
  const pct = Math.floor(rowPercent(r));
  const fill = el.querySelector<HTMLElement>("[data-fill]");
  if (fill) {
    fill.style.width = `${pct}%`;
    // 100% ⇒ حبر أزرق صلب: `.bar i.is-full` في components.css
    fill.classList.toggle("is-full", pct >= 100);
  }
  const chk = el.querySelector<HTMLInputElement>("[data-chk]");
  if (chk) {
    chk.checked = picked.has(r.id);
    chk.disabled =
      r.state === "running" || r.state === "done" || r.state === "skipped";
  }
  const lbl = el.querySelector<HTMLElement>("[data-lbl]");
  if (lbl) lbl.textContent = statusText(r);
  const sub = el.querySelector<HTMLElement>("[data-sub]");
  if (sub) sub.textContent = subText(r);
  el.querySelector<HTMLButtonElement>("[data-rm]")?.toggleAttribute(
    "disabled",
    r.state === "running",
  );
}

/** الصفوف التي ستبدأ فعلاً: المختارة إن وُجد اختيار، وإلا كل المنتظرة. */
function queuedRows(): Row[] {
  const pending = [...rows.values()].filter(
    (r) => r.state === "idle" || r.state === "failed",
  );
  return picked.size ? pending.filter((r) => picked.has(r.id)) : pending;
}

/** الملخّص + عدد الأزرار: «اكتمل 2 من 3» و«اضغط (2)». */
function paintSum(): void {
  const all = [...rows.values()];
  const done = all.filter((r) => r.state === "done" || r.state === "skipped");
  const sum = q<HTMLElement>("[data-sum]");
  if (sum) {
    sum.textContent = all.length
      ? t("cmp.sum").replace("{done}", String(done.length)).replace(
          "{total}",
          String(all.length),
        )
      : "";
  }
  const n = q<HTMLElement>("[data-n]");
  const will = queuedRows().length;
  if (n) {
    n.textContent = will > 1 ? `(${will})` : "";
    n.hidden = will <= 1;
  }
  paintControls();
}

/** تعطيل الأزرار أثناء العمل + تلوين رقاقة الجودة. */
function paintControls(): void {
  const total = rows.size;
  const start = q<HTMLButtonElement>('[data-act="start"]');
  if (start) start.disabled = busy || queuedRows().length === 0;
  const clear = q<HTMLButtonElement>('[data-act="clear"]');
  if (clear) clear.disabled = busy || total === 0;
  const pick = q<HTMLButtonElement>('[data-act="pick"]');
  if (pick) pick.disabled = false;
  host?.querySelectorAll<HTMLElement>("[data-q]").forEach((chip) => {
    chip.classList.toggle("on", chip.dataset.q === quality);
  });
  host?.querySelectorAll<HTMLElement>("[data-fmt]").forEach((chip) => {
    chip.classList.toggle("on", chip.dataset.fmt === format);
  });
  host?.querySelectorAll<HTMLElement>("[data-codec]").forEach((chip) => {
    chip.classList.toggle("on", chip.dataset.codec === codec);
  });
  const drop = q<HTMLElement>("[data-drop]");
  if (drop) drop.classList.toggle("busy", busy);
}

/** تنبيه عائم قصير (ملفات غير فيديو، أخطاء ffmpeg…). */
function showNote(text: string, isError: boolean): void {
  const el = q<HTMLElement>("[data-note]");
  if (!el) return;
  el.textContent = text;
  el.classList.toggle("foot-note-err", isError);
  el.hidden = !text;
  window.clearTimeout(noteTimer);
  if (text) noteTimer = window.setTimeout(() => (el.hidden = true), 3600);
}

/** طوابير الإضافة: تُسلسَل فلا يدخل طلبان بنفس المسار فيتكرّر الصف. */
let adding: Promise<void> = Promise.resolve();

function addPaths(paths: string[]): Promise<void> {
  adding = adding.then(() => addPathsNow(paths)).catch(() => undefined);
  return adding;
}

/** إضافة مسارات (سحب أو اختيار): تهمل التكرار وغير الفيديو. */
async function addPathsNow(paths: string[]): Promise<void> {
  const known = new Set([...rows.values()].map((r) => r.path));
  const fresh = [...new Set(paths)].filter((p) => !known.has(p));
  if (!fresh.length) return;
  let infos;
  try {
    infos = await probeFiles(fresh);
  } catch (e) {
    showNote(String(e), true);
    return;
  }
  let ignored = 0;
  for (const f of infos) {
    if (!f.video) {
      ignored += 1;
      continue;
    }
    const id = `c${++seq}`;
    rows.set(id, {
      id,
      path: f.path,
      name: f.name,
      size: f.size,
      state: "idle",
      percent: 0,
      saved: null,
      message: null,
      format,
      codec,
      vmaf: null,
    });
  }
  paintList();
  paintSum();
  if (ignored) showNote(t("cmp.ignored"), true);
}

/** تشغيل ملف واحد حتى حدث انتهائه، ويعيد حالته النهائية. */
function runOne(row: Row): Promise<FileState> {
  return new Promise<FileState>((resolve) => {
    waiters.set(row.id, resolve);
    const target = quality === "auto" ? TARGET_VMAF : 0;
    void compressLocal(row.id, row.path, quality, row.format, row.codec, target)
      .then((started) => {
        if (started) return;
        // ffmpeg مفقود أو الملف ليس فيديو: الحدث يحمل السبب، وهذا احتياط
        waiters.delete(row.id);
        row.state = "failed";
        paintRow(row.id);
        paintSum();
        resolve(row.state);
      })
      .catch((e) => {
        waiters.delete(row.id);
        row.message = String(e);
        row.state = "failed";
        paintRow(row.id);
        paintSum();
        resolve(row.state);
      });
  });
}

/** بدء الضغط التسلسلي: ملف واحد في كل مرة فلا يتنازع المعالج. */
async function start(): Promise<void> {
  if (busy) return;
  const queue = queuedRows();
  if (!queue.length) return;
  busy = true;
  paintControls();
  const t0 = Date.now();
  let done = 0;
  let saved = 0;
  let failed = 0;
  let last = "";
  for (const row of queue) {
    row.state = "running";
    row.percent = 0;
    row.saved = null;
    row.message = null;
    row.vmaf = null;
    paintRow(row.id);
    paintSum();
    const state = await runOne(row);
    picked.delete(row.id);
    if (state === "done" || state === "skipped") {
      done += 1;
      saved += row.saved ?? 0;
      last = row.path;
    } else {
      failed += 1;
    }
  }
  busy = false;
  paintList();
  paintControls();
  paintSum();
  // ملخّص في الصفحة + بطاقة منبثقة فوق النوافذ (فيديو طويل يُترك في الخلفية)
  const secs = Math.max(1, Math.round((Date.now() - t0) / 1000));
  const size = fmtBytes(saved);
  if (done) {
    showNote(
      t("cmp.done.sum")
        .replace("{n}", String(done))
        .replace("{size}", size)
        .replace("{time}", fmtDuration(secs)),
      false,
    );
    if (last) {
      const title = t("cmp.done.title")
        .replace("{n}", String(done))
        .replace("{size}", size);
      void compressNotify(title, last).catch(() => undefined);
    }
  } else if (failed) {
    showNote(t("cmp.done.failed").replace("{n}", String(failed)), true);
  }
}

/** متابعة أحداث الضغط — تُثبَّت مرة واحدة وتظل بعد تبديل التبويبات. */
async function listen(): Promise<void> {
  if (unlisten) return;
  unlisten = await onCompressFile((e) => {
    const row = rows.get(e.id);
    if (!row) return;
    row.state = e.state;
    row.percent = e.percent;
    if (e.saved != null) row.saved = e.saved;
    if (e.vmaf != null) row.vmaf = e.vmaf;
    // الملف صار mp4 (قد يتغيّر الامتداد) ⇒ الصف يعرض المسار والحجم الحقّيق
    if (e.path && e.path !== row.path) {
      row.path = e.path;
      row.name = e.path.split(/[\\/]/).pop() || row.name;
    }
    if (e.after != null) row.size = e.after;
    row.message = e.message;
    // التقدّم يحرّك صفاً واحداً؛ النتيجة النهائية قد تغيّر الاسم (mp4) فتُعاد القائمة
    if (e.state === "running") paintRow(e.id);
    else paintList();
    paintSum();
    if (e.state !== "running") {
      waiters.get(e.id)?.(e.state);
      waiters.delete(e.id);
    }
  });
}

/** اختيار يدوي عبر حوار النظام (نفس امتدادات `VIDEO_EXTS`). */
async function pick(): Promise<void> {
  try {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const files = await open({
      multiple: true,
      directory: false,
      filters: [{ name: "Video", extensions: VIDEO_EXTS }],
    });
    if (Array.isArray(files)) await addPaths(files);
  } catch (e) {
    showNote(String(e), true);
  }
}

export function renderCompressorView(container: HTMLElement): void {
  if (host !== container) host = container;
  container.innerHTML = `
    <div class="page-view cmp-view">
      <h1 data-i18n="cmp.title"></h1>
      <p class="page-subtitle" data-i18n="cmp.sub"></p>

      <section class="cmp-drop" data-drop>
        <span class="cmp-drop-mark">${icons.compressor}</span>
        <div class="cmp-drop-body">
          <strong data-i18n="cmp.drop"></strong>
          <span class="micro" data-i18n="cmp.drop.sub"></span>
        </div>
        <button class="btn-quiet btn-icon" data-act="pick" title="${esc(t("cmp.pick"))}" aria-label="${esc(t("cmp.pick"))}">${icons.plus}</button>
      </section>

      <div class="cmp-ctl">
        <span class="label-icon" data-i18n-title="cmp.quality" title="${esc(
          t("cmp.quality"),
        )}">${icons.sliders}</span>
        <div class="qchips" data-qchips role="group" aria-label="${esc(
          t("cmp.quality"),
        )}">
          ${LEVELS.map(
            (l) =>
              `<button class="qchip avail" type="button" data-q="${l.id}"${
                l.note ? ` title="${esc(t(l.note))}"` : ""
              } data-i18n="${l.key}"></button>`,
          ).join("")}
        </div>
        <span class="cmp-fmt-label micro" data-i18n="cmp.format"></span>
        <div class="qchips cmp-formats" role="group" aria-label="${esc(t("cmp.format"))}">
          ${FORMATS.map(
            (f) =>
              `<button class="qchip avail" type="button" data-fmt="${f.id}" title="${esc(
                t(f.note),
              )}">${f.label}</button>`,
          ).join("")}
        </div>
        <span class="cmp-fmt-label micro" data-i18n="cmp.codec"></span>
        <div class="qchips cmp-formats" role="group" aria-label="${esc(t("cmp.codec"))}">
          ${CODECS.map(
            (c) =>
              `<button class="qchip avail" type="button" data-codec="${c.id}" title="${esc(
                t(c.note),
              )}">${
                c.id === "auto" ? esc(t(c.label)) : c.label
              }</button>`,
          ).join("")}
        </div>
        <span class="micro cmp-sum" data-sum></span>
        <button class="btn-quiet btn-icon" data-act="clear" title="${esc(t("cmp.clear"))}" aria-label="${esc(t("cmp.clear"))}">${icons.trash}</button>
        <button class="btn-primary btn-icon" data-act="start" title="${esc(t("cmp.start"))}" aria-label="${esc(t("cmp.start"))}">
          ${icons.play}
          <span class="micro" data-n hidden></span>
        </button>
      </div>

      <div class="dl-note cmp-note" data-note hidden></div>
      <div class="cmp-list" data-list></div>
      ${overlayHtml()}
    </div>`;

  // نصوص الترجمة (main.ts يترجم الشريط فقط عند التبديل)
  container
    .querySelectorAll<HTMLElement>("[data-i18n]")
    .forEach((el) => (el.textContent = t(el.dataset.i18n!)));

  paintList();
  paintSum();

  container.querySelectorAll<HTMLButtonElement>("[data-act]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const act = btn.dataset.act;
      if (act === "pick") void pick();
      else if (act === "start") void start();
      else if (act === "clear") {
        rows.clear();
        picked.clear();
        paintList();
        paintSum();
      }
    });
  });

  container.querySelectorAll<HTMLElement>("[data-q]").forEach((chip) => {
    chip.addEventListener("click", () => {
      quality = chip.dataset.q || "high";
      paintControls();
    });
  });

  // صيغة الخروج: تُطبَّق على ما يُضاف بعدها (والافتراضي mp4)
  container.querySelectorAll<HTMLElement>("[data-fmt]").forEach((chip) => {
    chip.addEventListener("click", () => {
      format = chip.dataset.fmt || "mp4";
      paintControls();
    });
  });

  // المُرمِّز: يُطبَّق على ما يُضاف بعده (والافتراضي auto = أفضل ما يدعمه الجهاز)
  container.querySelectorAll<HTMLElement>("[data-codec]").forEach((chip) => {
    chip.addEventListener("click", () => {
      codec = chip.dataset.codec || "auto";
      paintControls();
    });
  });

  container.querySelector<HTMLElement>("[data-list]")?.addEventListener(
    "click",
    (ev) => {
      const id = (ev.target as HTMLElement).closest<HTMLElement>("[data-rm]")
        ?.dataset.rm;
      if (!id) return;
      const row = rows.get(id);
      if (!row || row.state === "running") return;
      rows.delete(id);
      picked.delete(id);
      paintList();
      paintSum();
    },
  );

  // خانة الاختيار: تحديد المقاطع التي ستبدأ في هذه الدفعة
  container
    .querySelector<HTMLElement>("[data-list]")
    ?.addEventListener("change", (ev) => {
      const input = ev.target as HTMLInputElement;
      const id = input.dataset.chk;
      if (!id) return;
      if (input.checked) picked.add(id);
      else picked.delete(id);
      paintSum();
      paintControls();
    });

  // إفلات ملف من سطح المكتب قد يفتح الصفحة في المتصفح — يُمنع دائماً
  container.addEventListener("dragover", (ev) => ev.preventDefault());
  container.addEventListener("drop", (ev) => ev.preventDefault());

  void listen();
  void wireDropOverlay(addPaths);
}
