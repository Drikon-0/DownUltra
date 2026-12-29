/**
 * DownUltra — لوح المقاطع في نافذة الاختيار: صناديق تحديد **قبل** التحميل +
 * عدّاد ومحدّد الكل/الإلغاء، وتنزيل المحدّد دفعة واحدة (طلب المالك نمط IDM).
 * مُفكَّك من `index.ts` بحدود الأسطر (PLAN §9 — `clips-panel`).
 * ⚠️ موديور مستقل: لا يستورد من أي عرض — المشتركات من components/ و lib/.
 */
import { t } from "../../lib/i18n";
import { esc, fmtDuration } from "../../components/format";
import { icons } from "../../components/icons";
import { cachedThumb, watchThumbs } from "./thumb";
import { syncPickCount } from "./quality";
import { analyzePage } from "../../lib/ipc/download";
import { playlistButtonHtml } from "./toplaylist";
import type { PlaylistEntry, VideoMeta } from "../../lib/ipc/download";

/** مجموعة التحديد بمفتاح `url` المقطع — افتراضياً الكل محدّد (دفعة واحدة). */
export type Checked = Set<string>;

/** حجم الدفعة التي يجلبها yt-dlp — مطابق لـ`core::analyze::PAGE_SIZE`. */
const PAGE = 100;

/** تحديد/إلغاء **الصفحة الظاهرة** فقط — ما اختير في صفحة أخرى يبقى كما هو
 *  (طلب المالك 2026-11-07: «يختار فقط الظاهر وليس كل 100»). */
export function togglePage(m: VideoMeta, checked: Checked, on: boolean): Checked {
  const [from, to] = pageRange(m.entries.length);
  const next = new Set(checked);
  for (const e of m.entries.slice(from, to)) {
    if (on) next.add(e.url);
    else next.delete(e.url);
  }
  return next;
}

/** التحديد الافتراضي عند فتح القائمة: **المقطع الأول وحده** (طلب المالك
 *  2026-11-01) — تنزيل القائمة كاملة يبقى قراراً صريحاً لا افتراضاً. */
export function firstOnly(m: VideoMeta): Checked {
  const first = m.entries[0];
  return new Set(first ? [first.url] : []);
}

/** رابط يحمل `list=` لكن التحليل أعاد مقطعاً واحداً/عنصراً واحداً (يوتيوب قد
 *  يرفض تعداد مزيج RD): ننبّه المالك بدل أن يظن أن الرابط فيه فيديو واحد. */
export function listLinkIncomplete(m: VideoMeta, url: string): boolean {
  if (m.kind === "playlist" && m.entries.length > 1) return false;
  try {
    return new URL(url).searchParams.has("list");
  } catch {
    return false;
  }
}

/** المقاطع المحدّدة بترتيب ظهورها. */
export function selectedEntries(m: VideoMeta, checked: Checked): PlaylistEntry[] {
  return m.entries.filter((e) => checked.has(e.url));
}

/** إجمالي القناة/القائمة (`playlist_count`) لا حجم ما حُمِّل منها فقط. */
const totalOf = (m: VideoMeta): number =>
  Math.max(m.entries.length, m.playlist_count || 0);

/** ترويسة اللوحة: العنوان + عدّاد المحدّد من القائمة كلها (الزر انتقل إلى شريط
 *  الترقيم بجانب حجم الصفحة — طلب المالك 2026-11-07). */
function headInner(m: VideoMeta, checked: Checked): string {
  return `
    <span class="micro" data-i18n="pick.clips"></span>
    <span class="micro" data-sel-count>${selectedEntries(m, checked).length}/${totalOf(m)}</span>`;
}

/** صفوف القائمة وحدها (تُعاد عند جلب دفعة جديدة بلا إعادة رسم اللوحة). */
function rowsHtml(
  m: VideoMeta,
  entry: PlaylistEntry | null,
  checked: Checked,
  cutUrls: Set<string>,
): string {
  return m.entries
    .map((e, i) => {
      const pic = e.thumb
        ? `<img class="pl-thumb" data-thumb="${esc(e.thumb)}" alt="" />`
        : `<span class="pl-thumb pl-thumb-ph">${icons.playlist}</span>`;
      return `
          <div class="pick-clip ${entry?.url === e.url ? "on" : ""}" data-clip="${i}">
            ${playlistButtonHtml(e.url)}
            <input class="pick-chk" type="checkbox" data-clip-chk="${i}"${
              checked.has(e.url) ? " checked" : ""
            } aria-label="${esc(e.title)}" />
            ${pic}
            <span class="pl-body">
              <span class="pl-title" title="${esc(e.title)}">${esc(e.title)}</span>
              <span class="pl-meta">
                <span class="pl-idx">#${i + 1}</span>
                <span class="pl-cut" data-cut data-i18n-title="pick.cut"${cutUrls.has(e.url) ? "" : " hidden"}>${icons.scissors}</span>
                <span class="pl-dur">${
                  e.duration_secs != null ? fmtDuration(e.duration_secs) : "—"
                }</span>
              </span>
            </span>
          </div>`;
    })
    .join("");
}

/* ===== ترقيم القائمة (طلب المالك 2026-11-06) =====
   حجم الصفحة من منسدلة 10/20/50/100، ورقم الصفحة مع زرّي يمين/يسار.
   الصفحات تُطبَّق بإخفاء الصفوف (`hidden`) لا بإعادة بنائها، فيبقى الربط
   والتحديد كما هما. «التالي» على آخر صفحة محمّلة **يجلب دفعة جديدة من
   القناة** (بلا حذف ما حُمِّل) بدل أن يتوقّف. */
const SIZES = [10, 20, 50, 100];
const pageState = { size: 10, page: 0 };
let lastMeta: VideoMeta | null = null;
/** هل نفدت القناة فعلاً (جلب أخير لم يُضف شيئاً)؟ */
let exhausted = false;
let loading = false;

/** الحالة التي يملكها index (فتح صف/تحديده) — تُستعمل عند إعادة بناء الصفوف. */
type Wiring = {
  open: (e: PlaylistEntry) => void;
  toggle: (e: PlaylistEntry, on: boolean) => void;
};
/** رابط المصدر الذي جُلبت منه القائمة — تُطلب منه الدفعات التالية. */
let source = "";
let wiring: Wiring | null = null;
let paint: { entry: PlaylistEntry | null; checked: Checked; cutUrls: Set<string> } = {
  entry: null,
  checked: new Set(),
  cutUrls: new Set(),
};

const pageCount = (loaded: number): number =>
  Math.max(1, Math.ceil(loaded / pageState.size));

/** هل يمكن طلب دفعة أخرى؟ (عدّاد القناة قد يكون مجهولاً ⇒ نجرّب آخر دفعة كاملة). */
function canFetchMore(m: VideoMeta): boolean {
  if (exhausted) return false;
  if (m.playlist_count > m.entries.length) return true;
  return m.entries.length > 0 && m.entries.length % PAGE === 0;
}

/* ===== تحديد صفحة واحدة =====
   زر التحديد يجلس بجانب منسدلة حجم الصفحة، ويخصّ الصفوف الظاهرة فقط
   (طلب المالك 2026-11-07): نقره يحدّد صفحته أو يلغيها بلا مسّ غيرها. */

/** مدى الصفحة الحالية في مصفوفة المقاطع: [from, to). */
function pageRange(total: number): [number, number] {
  const from = pageState.page * pageState.size;
  return [from, Math.min(total, from + pageState.size)];
}

/** حالة الزر: ممتلئ = كل الظاهر محدّد (نقره يلغي)، شرطة = بعضه، فارغ = لا شيء. */
function selState(
  m: VideoMeta,
  checked: Checked,
): { n: number; all: boolean; key: string } {
  const [from, to] = pageRange(m.entries.length);
  const n = m.entries.slice(from, to).filter((e) => checked.has(e.url)).length;
  const all = n > 0 && n === to - from;
  return { n, all, key: all ? "pick.none" : "pick.all" };
}

const selIcon = (n: number, all: boolean): string =>
  n === 0 ? icons.emptySquare : all ? icons.checkSquare : icons.halfSquare;

/** زر التحديد داخل شريط الترقيم (HTML). */
function selBtnHtml(m: VideoMeta, checked: Checked): string {
  const { n, all, key } = selState(m, checked);
  return `<button class="pick-selall" type="button" data-act="${
    all ? "selnone" : "selall"
  }" data-i18n-title="${key}" aria-label="${esc(t(key))}" title="${esc(
    t(key),
  )}">${selIcon(n, all)}</button>`;
}

/** تحديث الزر **بلا استبدال العقدة** فيبقى مستمع النقر — بعد كل تحديد/تنقّل. */
function paintSelBtn(root: ParentNode, m: VideoMeta, checked: Checked): void {
  const btn = root.querySelector<HTMLButtonElement>("[data-selbtn] [data-act]");
  if (!btn) return;
  const { n, all, key } = selState(m, checked);
  btn.dataset.act = all ? "selnone" : "selall";
  btn.dataset.i18nTitle = key;
  btn.title = t(key);
  btn.setAttribute("aria-label", t(key));
  btn.innerHTML = selIcon(n, all);
}

/** شريط الترقيم: السابق ← رقم الصفحة ← التالي، ثم حجم الصفحة وزر تحديدها. */
function pagerHtml(m: VideoMeta, checked: Checked): string {
  const opts = SIZES.map(
    (n) => `<option value="${n}"${n === pageState.size ? " selected" : ""}>${n}</option>`,
  ).join("");
  const prev = esc(t("pick.page.prev"));
  const next = esc(t("pick.page.next"));
  const size = esc(t("pick.page.size"));
  return `
    <div class="pick-pager" data-pager>
      <button class="pick-pg" type="button" data-page="prev" aria-label="${prev}" title="${prev}">${icons.chevronLeft}</button>
      <span class="pick-pg-n" data-page-n>${pageState.page + 1} / ${pageCount(m.entries.length)}</span>
      <button class="pick-pg" type="button" data-page="next" aria-label="${next}" title="${next}">${icons.chevronRight}</button>
      <select class="pick-pg-size" data-page-size aria-label="${size}" title="${size}">${opts}</select>
      <span class="pick-sel" data-selbtn>${selBtnHtml(m, checked)}</span>
    </div>`;
}

/** إظهار صفحة واحدة من الصفوف وتحديث الرقم/تعطيل الأطراف. */
function applyPage(root: ParentNode, m: VideoMeta): void {
  const pages = pageCount(m.entries.length);
  pageState.page = Math.max(0, Math.min(pageState.page, pages - 1));
  const from = pageState.page * pageState.size;
  root.querySelectorAll<HTMLElement>("[data-clip]").forEach((row) => {
    const i = Number(row.dataset.clip);
    row.hidden = i < from || i >= from + pageState.size;
  });
  const label = root.querySelector<HTMLElement>("[data-page-n]");
  if (label) label.textContent = `${pageState.page + 1} / ${pages}`;
  const prev = root.querySelector<HTMLButtonElement>('[data-page="prev"]');
  const next = root.querySelector<HTMLButtonElement>('[data-page="next"]');
  if (prev) prev.disabled = pageState.page === 0;
  // «التالي» يبقى فعّالاً على آخر صفحة ما دام في القناة مزيد
  if (next) next.disabled = pageState.page >= pages - 1 && !canFetchMore(m);
  // زر التحديد يتبع الصفحة الظاهرة (لا كل القائمة)
  paintSelBtn(root, m, paint.checked);
}

/** إعادة بناء الصفوف بعد إضافة دفعة + تحديث العدّاد (بلا إعادة رسم اللوحة). */
function repaint(root: ParentNode, m: VideoMeta): void {
  const list = root.querySelector<HTMLElement>(".pick-clips");
  if (list) {
    list.innerHTML = rowsHtml(m, paint.entry, paint.checked, paint.cutUrls);
    bindRows(list, m);
    watchThumbs(list);
  }
  const cnt = root.querySelector<HTMLElement>("[data-sel-count]");
  if (cnt) cnt.textContent = `${selectedEntries(m, paint.checked).length}/${totalOf(m)}`;
}

/** جلب الدفعة التالية من المصدر ولصقها بعد المحمّل — `true` إن أُضيف جديد. */
async function loadMore(root: ParentNode, m: VideoMeta): Promise<boolean> {
  const url = source || m.webpage_url;
  if (!url || loading) return false;
  loading = true;
  const start = m.entries.length + 1;
  try {
    const res = await analyzePage(url, start, start + PAGE - 1);
    if (res.playlist_count > m.playlist_count) m.playlist_count = res.playlist_count;
    const known = new Set(m.entries.map((e) => e.url));
    const fresh = res.entries.filter((e) => !known.has(e.url));
    if (!fresh.length) {
      exhausted = true;
      return false;
    }
    m.entries.push(...fresh);
    repaint(root, m);
    return true;
  } catch {
    return false;
  } finally {
    loading = false;
  }
}

/** تنقّل صفحة واحدة؛ على آخر المحمّل يجلب من القناة ثم ينتقل. */
async function step(root: ParentNode, m: VideoMeta, dir: number): Promise<void> {
  const rail = root.querySelector<HTMLElement>(".pick-clips");
  const label = root.querySelector<HTMLElement>("[data-page-n]");
  const lastLoaded = pageState.page >= pageCount(m.entries.length) - 1;
  if (dir > 0 && lastLoaded && canFetchMore(m)) {
    const before = label?.textContent ?? "";
    if (label) label.textContent = "…";
    const added = await loadMore(root, m);
    if (!added) {
      if (label) label.textContent = before;
      applyPage(root, m);
      return;
    }
  }
  pageState.page = Math.max(0, pageState.page + dir);
  applyPage(root, m);
  if (rail) rail.scrollTop = 0;
}

/** ربط شريط الترقيم — يُستدعى بعد كل رسم (الصفحة تُحفظ للقائمة نفسها). */
function wirePaging(root: ParentNode, m: VideoMeta): void {
  if (m.kind !== "playlist" || m.entries.length <= 1) return;
  if (lastMeta !== m) {
    lastMeta = m;
    pageState.page = 0;
    exhausted = false;
  }
  const bar = root.querySelector<HTMLElement>("[data-pager]");
  if (bar) {
    bar
      .querySelector<HTMLElement>('[data-page="prev"]')
      ?.addEventListener("click", () => void step(root, m, -1));
    bar
      .querySelector<HTMLElement>('[data-page="next"]')
      ?.addEventListener("click", () => void step(root, m, 1));
    const sel = bar.querySelector<HTMLSelectElement>("[data-page-size]");
    sel?.addEventListener("change", () => {
      pageState.size = Number(sel.value) || 10;
      pageState.page = 0;
      applyPage(root, m);
      const rail = root.querySelector<HTMLElement>(".pick-clips");
      if (rail) rail.scrollTop = 0;
    });
  }
  applyPage(root, m);
}

/** HTML الشريط الجانبي (فارغ للفيديو الواحد): مصغّر + عنوان + صندوق تحديد،
 * قابل للتمرير، والنقر على الصف يبدّل المشغّل إلى ذلك المقطع (طلب المالك). */
export function clipsPanelHtml(
  m: VideoMeta,
  entry: PlaylistEntry | null,
  checked: Checked,
  cutUrls: Set<string>,
): string {
  if (m.kind !== "playlist" || m.entries.length <= 1) return "";
  paint = { entry, checked, cutUrls };
  return `
    <aside class="pick-rail" aria-label="${esc(t("pick.clips"))}">
      <span class="pick-clips-head" data-clips-head>${headInner(m, checked)}</span>
      ${pagerHtml(m, checked)}
      <div class="pick-clips">
        ${rowsHtml(m, entry, checked, cutUrls)}
      </div>
    </aside>`;
}

/** صورة المصغّر المخزَّنة (data-URL بعد أول طلب) أو الرابط الخام. */
export function entryThumb(e: PlaylistEntry | null): string {
  return cachedThumb(e?.thumb ?? "");
}

/** سمة `poster` للمشغّل: مصغّر المقطع المحدّد (يتغيّر مع كل نقرة) ثم صورة
 *  الصفحة — إن وُجد data-URL مخزَّن يصل بلا طلب شبكة ثانٍ. */
export function posterAttr(m: VideoMeta, entry: PlaylistEntry | null): string {
  const src = entryThumb(entry) || (m.kind === "video" ? cachedThumb(m.thumbnail) : "");
  return src ? ` poster="${esc(src)}"` : "";
}

/**
 * مزامنة بعد تغيّر التحديد **بلا إعادة رسم كاملة** (يبقى المشغّل شغّالاً):
 * صناديق + عدّاد + اتجاه زر التحديد + حالة زر التحميل.
 */
export function syncClips(
  root: HTMLElement,
  m: VideoMeta,
  checked: Checked,
): void {
  paint.checked = checked;
  root.querySelectorAll<HTMLInputElement>("[data-clip-chk]").forEach((cb) => {
    const e = m.entries[Number(cb.dataset.clipChk)];
    if (e) cb.checked = checked.has(e.url);
  });
  const head = root.querySelector<HTMLElement>("[data-clips-head]");
  if (head) head.innerHTML = headInner(m, checked);
  paintSelBtn(root, m, checked);
  const primary = root.querySelector<HTMLButtonElement>('[data-act="download"]');
  const n = selectedEntries(m, checked).length;
  if (primary) primary.disabled = n === 0;
  syncPickCount(root, n);
}

/** ربط الصفوف المتاحة داخل `root` (يُستعمل بعد الرسم وبعد جلب دفعة). */
function bindRows(root: ParentNode, m: VideoMeta): void {
  root.querySelectorAll<HTMLElement>("[data-clip]").forEach((row) => {
    row.addEventListener("click", (ev) => {
      if ((ev.target as HTMLElement).closest("input, button")) return;
      const cur = m.entries[Number(row.dataset.clip)];
      if (cur && wiring) wiring.open(cur);
    });
  });
  root.querySelectorAll<HTMLInputElement>("[data-clip-chk]").forEach((cb) => {
    cb.addEventListener("change", () => {
      const el = m.entries[Number(cb.dataset.clipChk)];
      if (el && wiring) wiring.toggle(el, cb.checked);
    });
  });
}

/**
 * ربط صفوف المقاطع: النقر على الصف يفتحه في المعاينة (والصندوق وحده يحدّد)،
 * والنافذة تتولّى الحفظ والاستعادة عبر `open`/`toggle` (تفكيك index.ts — §9).
 */
export function wireClipRows(
  root: ParentNode,
  m: VideoMeta,
  sourceUrl: string,
  open: (e: PlaylistEntry) => void,
  toggle: (e: PlaylistEntry, on: boolean) => void,
): void {
  source = sourceUrl;
  wiring = { open, toggle };
  bindRows(root, m);
  wirePaging(root, m);
}

/**
 * شارة القصّ في صف المقطع الحالي — تتحدّث فور سحب المقابض بلا إعادة رسم النافذة
 * (فُصلت عن `index.ts` بحدود الأسطر، AGENTS.md §3).
 */
export function paintCutBadge(
  root: ParentNode,
  m: VideoMeta,
  entry: PlaylistEntry | null,
  hasCut: boolean,
): void {
  if (m.kind !== "playlist" || !entry) return;
  const idx = m.entries.findIndex((e) => e.url === entry.url);
  const badge = root.querySelector<HTMLElement>(`[data-clip="${idx}"] [data-cut]`);
  if (badge) badge.hidden = !hasCut;
}
