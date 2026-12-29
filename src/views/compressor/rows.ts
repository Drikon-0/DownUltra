/**
 * DownUltra — نموذج صف الضاغط وقوالب عرضه (فُصل عن `index.ts` بحدود الأسطر،
 * AGENTS.md §3). لا حالة ولا أحداث هنا: أنواع + قوائم خيارات + HTML جاهز،
 * والحالة (المجموعة/المختار) تبقى في `index.ts`.
 */
import { t } from "../../lib/i18n";
import { esc, fmtBytes } from "../../components/format";
import { icons } from "../../components/icons";
import type { FileState } from "../../lib/ipc/compress";

export interface Row {
  id: string;
  path: string;
  name: string;
  size: number;
  state: FileState;
  percent: number;
  saved: number | null;
  message: string | null;
  /** الصيغة المختارة لحظة الإضافة (تغيير الرقاقة لا يغيّر صفوفاً سبقت). */
  format: string;
  /** المُرمِّز المختار لحظة الإضافة. */
  codec: string;
  /** VMAF المقاس بعد الضغط (وضع «مقاسة») أو null. */
  vmaf: number | null;
}

/**
 * مستويات الجودة (CRF 20/22/24 في النواة) + «مقاسة»: ترميز عيّنة قصيرة ثم
 * قياس VMAF واختيار أصغر إعداد يحافظ على الجودة (طلب المالك 2026-11-11).
 */
export const LEVELS: Array<{ id: string; key: string; note?: string }> = [
  { id: "max", key: "cmp.q.max" },
  { id: "high", key: "cmp.q.high" },
  { id: "balanced", key: "cmp.q.balanced" },
  { id: "auto", key: "cmp.q.auto", note: "cmp.q.auto.note" },
];

/** هدف VMAF في وضع «مقاسة» — 95+ تعني فروقاً تحت عتبة الملاحظة. */
export const TARGET_VMAF = 96;

/**
 * المُرمِّز: `auto` = أفضل ما يعمل فعلاً على هذا الجهاز (العتاد أولاً)،
 * والباقي اختيار صريح للتوافق أو لأصغر حجم.
 */
export const CODECS: Array<{ id: string; label: string; note: string }> = [
  { id: "auto", label: "cmp.codec.auto", note: "cmp.codec.auto.note" },
  { id: "h264", label: "H.264", note: "cmp.codec.h264.note" },
  { id: "hevc", label: "HEVC", note: "cmp.codec.hevc.note" },
  { id: "av1", label: "AV1", note: "cmp.codec.av1.note" },
];

/**
 * صيغ الخروج المتاحة (اختيار المستخدم عند الإفلات — الافتراضي `mp4` كما كان).
 * `note` شرح قصير يظهر في تلميح الرقاقة، لا يُحسب في النواة.
 */
export const FORMATS: Array<{ id: string; label: string; note: string }> = [
  { id: "mp4", label: "MP4", note: "cmp.fmt.mp4.note" },
  { id: "mkv", label: "MKV", note: "cmp.fmt.mkv.note" },
  { id: "webm", label: "WEBM", note: "cmp.fmt.webm.note" },
  { id: "mp3", label: "MP3", note: "cmp.fmt.mp3.note" },
];

/** نص حالة الصف (الصف الأول في الشرائط). */
export function statusText(r: Row): string {
  if (r.state === "running") return `${Math.floor(r.percent)}%`;
  // الناتج قد ينجح التحويل بلا توفير حصري ⇒ اسم الصيغة بدل «وفّر 0»
  if (r.state === "done")
    return r.saved
      ? `${t("cmp.saved")} ${fmtBytes(r.saved)}`
      : t("cmp.state.done").replace("{fmt}", r.format.toUpperCase());
  if (r.state === "skipped") return t("cmp.state.skip");
  if (r.state === "failed") return r.message || t("cmp.state.failed");
  return t("cmp.state.ready");
}

/** السطر الصغير في الصف: وصف أثناء العمل، أو الجودة المقاسة بعده. */
export function subText(r: Row): string {
  if (r.state === "running") return t("cmp.state.running");
  return r.vmaf ? `VMAF ${r.vmaf.toFixed(1)}` : "";
}

/** نسبة الشرائط: الجاري نسبته الحقيقية، والمنتهي 100%. */
export const rowPercent = (r: Row): number =>
  r.state === "idle" ? 0 : r.state === "running" ? r.percent : 100;

/** صف واحد: خانة اختيار ← أيقونة ← اسم ← حجم ← إزالة، ثم شريط ونتيجة. */
export function rowHtml(r: Row, picked: Set<string>): string {
  const pct = Math.floor(rowPercent(r));
  const locked = r.state === "running" || r.state === "done" || r.state === "skipped";
  return `<div class="cmp-row" data-row="${r.id}" data-state="${r.state}">
    <div class="cmp-top">
      <input class="cmp-chk" type="checkbox" data-chk="${r.id}"${
        picked.has(r.id) ? " checked" : ""
      }${locked ? " disabled" : ""} aria-label="${esc(t("cmp.pick.row"))}"
        title="${esc(t("cmp.pick.row"))}" />
      <span class="cmp-ico">${icons.film}</span>
      <span class="cmp-name" title="${esc(r.path)}">${esc(r.name)}</span>
      <span class="cmp-size micro">${fmtBytes(r.size)}</span>
      <button class="cmp-x" type="button" data-rm="${r.id}"
        aria-label="${esc(t("cmp.remove"))}" title="${esc(t("cmp.remove"))}">${icons.winClose}</button>
    </div>
    <div class="bar-wrap">
      <div class="bar"><i data-fill class="${
        pct >= 100 ? "is-full" : ""
      }" style="width:${pct}%"></i></div>
      <div class="bar-stats">
        <span class="bar-pct" data-lbl>${esc(statusText(r))}</span>
        <span class="bar-lbl" data-sub>${esc(subText(r))}</span>
      </div>
    </div>
  </div>`;
}
