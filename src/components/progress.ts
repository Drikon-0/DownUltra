/**
 * DownUltra — شرائح معلومات التحميل المشتركة (ثيم موحّد عبر العروض): شارة
 * القصّ ✂، شارة التعدد ⚡×N (قيمتها من الإعدادات)، وشريط التقطيعات نمط IDM
 * (خانات الأجزاء تحت الحبر — بحث internetdownloadmanager.com/support/
 * segmentation.html: أجزاء ملوّنة يُملأ منها المنجز ويفصلها خط وردي).
 * ⚠️ موديور مستقل (لا يستورد من أي عرض) — مظهره من components.css/tokens.css.
 */
import { esc, fmtBytes, fmtClock } from "./format";
import { icons } from "./icons";
import { t } from "../lib/i18n";

/** حالة ضغط x264 كما تعيدها أحداث `download://compress` و`QueueJob`. */
export interface CompressInfo {
  state: string | null;
  percent: number;
  saved: number | null;
}

/** نص شريط الضغط: «x264 · جارٍ الضغط…» ثم «تم · وفّر 12.4 MB». */
export function compressLabel(info: CompressInfo): string {
  const base = t("queue.compress");
  if (info.state === "done") {
    const saved = info.saved ? ` · ${fmtBytes(info.saved)}` : "";
    return `${base} · ${t("queue.compress.done")}${saved}`;
  }
  if (info.state === "skipped") return `${base} · ${t("queue.compress.skipped")}`;
  if (info.state === "failed") return `${base} · ${t("queue.compress.failed")}`;
  return `${base} · ${t("queue.compress.running")}`;
}

/**
 * شريط الضغط الأصفر — يُرسم **تحت شريط التحميل** مباشرةً عند تفعيل الضغط
 * (طلب المالك 2026-10-31). يُخفى تماماً حين لا ضغط للوظيفة.
 */
export function compressBarHtml(info: CompressInfo): string {
  if (!info.state) return "";
  const pct = Math.max(0, Math.min(100, Math.floor(info.percent)));
  const cls = info.state === "failed" ? " is-err" : pct >= 100 ? " is-full" : "";
  return `<div class="cbar-wrap" data-cbar data-state="${esc(info.state)}">
    <div class="cbar"><i data-cfill class="${cls.trim()}" style="width:${pct}%"></i></div>
    <div class="cbar-stats">
      <span class="cbar-pct" data-cpct>${pct}%</span>
      <span class="cbar-lbl" data-clbl>${esc(compressLabel(info))}</span>
    </div>
  </div>`;
}

/** تحديث مكاني لشريط الضغط (بلا إعادة رسم الصفحة) من حدث الضغط. */
export function updateCompressBar(root: ParentNode, info: CompressInfo): void {
  const wrap = root.querySelector<HTMLElement>("[data-cbar]");
  if (!wrap) return;
  const pct = Math.max(0, Math.min(100, Math.floor(info.percent)));
  wrap.dataset.state = info.state ?? "";
  const fill = wrap.querySelector<HTMLElement>("[data-cfill]");
  if (fill) {
    fill.style.width = `${pct}%`;
    fill.classList.toggle("is-full", pct >= 100);
    fill.classList.toggle("is-err", info.state === "failed");
  }
  const pctEl = wrap.querySelector<HTMLElement>("[data-cpct]");
  if (pctEl) pctEl.textContent = `${pct}%`;
  const lbl = wrap.querySelector<HTMLElement>("[data-clbl]");
  if (lbl) lbl.textContent = compressLabel(info);
}

/** شارة المقطع المقصوص: أيقونة مقص + `HH:MM:SS–HH:MM:SS` (فارغة بلا قصّ). */
export function segChipHtml(
  section: [number, number] | null,
  title: string,
): string {
  if (!section) return "";
  return `<span class="meta-chip" title="${title}">${icons.scissors} ${fmtClock(section[0])}–${fmtClock(section[1])}</span>`;
}

/** شارة التعدد من الإعدادات: أيقونة سهمين متوازيين + `×N` (فارغة عند N < 2). */
export function threadsChipHtml(n: number, title: string): string {
  if (!n || n < 2) return "";
  return `<span class="meta-chip meta-chip-hot" title="${title}">${icons.threads} ×${n}</span>`;
}

/**
 * شريط التقطيعات تحت الحبر (نمط IDM): خانة لكل تقطيعة تُملأ بحصتها من
 * الأجزاء المنجزة — يُرسم فقط مع عدّاد `(frag X/Y)` (تدفّق مجزّأ فعلاً).
 */
export function segmentsStripHtml(
  n: number,
  frag: [number, number] | null,
): string {
  if (!n || n < 2 || !frag) return "";
  const cells = Array.from({ length: n }, () => `<i data-seg-cell></i>`).join("");
  return `<div class="seg-strip" data-strip data-n="${n}" data-frag="${frag[0]},${frag[1]}" aria-hidden="true">${cells}</div>`;
}

/**
 * تحديث مكاني للشريط بلا إعادة رسم (من حدث `download://progress`):
 * كل خانة تمثل حصتها من التقطيعات؛ بلا عدّاد يُوزَّع النسب الكلي تقريبياً.
 */
export function updateSegmentsStrip(
  root: ParentNode,
  frag: [number, number] | null,
  percent: number,
): void {
  const strip = root.querySelector<HTMLElement>("[data-strip]");
  if (!strip) return;
  if (frag) strip.dataset.frag = `${frag[0]},${frag[1]}`;
  const n = Number(strip.dataset.n) || 1;
  const cells = strip.querySelectorAll<HTMLElement>("[data-seg-cell]");
  const raw = strip.dataset.frag;
  if (raw) {
    const [done, total] = raw.split(",").map(Number);
    const per = total / n;
    if (per > 0) {
      cells.forEach((cell, k) => {
        const fill = Math.min(1, Math.max(0, (done - k * per) / per));
        cell.style.setProperty("--seg-fill", `${(fill * 100).toFixed(1)}%`);
      });
      return;
    }
  }
  const overall = Math.min(1, Math.max(0, percent / 100)) * n;
  cells.forEach((cell, k) => {
    const fill = Math.min(1, Math.max(0, overall - k));
    cell.style.setProperty("--seg-fill", `${(fill * 100).toFixed(1)}%`);
  });
}
