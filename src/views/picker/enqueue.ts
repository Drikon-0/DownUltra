/**
 * DownUltra — تنزيل المختار من نافذة الاختيار: فيديو واحد بقصّه، أو كل المقاطع
 * المحدّدة من القائمة **كل واحد بقصّه المحفوظ له** — بذلك تُحمَّل قصاصات من
 * مقاطع مختلفة دفعة واحدة (طلب المالك 2026-11-02).
 * مُفكَّك من `index.ts` بحدود الأسطر (PLAN §9 — بلا تغيير سلوك).
 * ⚠️ موديور داخل نافذة الاختيار: لا يستورد من أي عرض — المشتركات من lib/.
 */
import { t } from "../../lib/i18n";
import { addToQueue } from "../../lib/ipc/queue";
import { baseName } from "./save";
import {
  selectedEntries,
  type Checked,
} from "./clips";
import type {
  Choice,
  PickRequest,
  PlaylistEntry,
  VideoMeta,
} from "../../lib/ipc/download";
import type { TrimState } from "./trim";

/** كل ما يحتاجه التحميل من النافذة — الحالة تُقرأ عبر دوال حتى لا تُنقل قيم جامدة. */
export interface EnqueueHost {
  meta(): VideoMeta | null;
  req(): PickRequest | null;
  selected(): Choice | null;
  /** المقطع المعروض حالياً (لحسب قصّه عليه إن كان ضمن الاختيار). */
  entry(): PlaylistEntry | null;
  /** قصّ المقطع المعروض — هو مصدر الحقيقة لقصّه المحفوظ. */
  section(): TrimState | null;
  /** ذاكرة القصاصات لكل مقطع من القائمة (url → قصاصاته؛ null = فيديو كامل). */
  cuts(): Map<string, (TrimState | null)[]>;
  checked(): Checked;
  /** لغة الترجمة المختارة ("" = بلا ترجمة). */
  subs(): string;
  /** أسماء عدّلها المستخدم في هذه الجلسة: url المقطع ← الاسم المعروض. */
  names(): Map<string, string>;
  /** قصاصات الفيديو الواحد (‎[null]‎ = الفيديو كاملاً، وقائمة = بلا أثر). */
  slots(): (TrimState | null)[];
  /** عرض تنبيه في شريط الحالة (Text/isError). */
  note(text: string, isError: boolean): void;
}

/** قصاصات هدف واحد: المعروض من الحالة الحيّة، وغيره من ذاكرته (‎[null]‎ = كامل). */
function slotsOf(h: EnqueueHost, url: string): (TrimState | null)[] {
  const live = h.entry()?.url === url ? h.slots() : (h.cuts().get(url) ?? [null]);
  return live.length ? live : [null];
}

/** التحميل: بناء قائمة الأهداف ثم إضافتها واحدة تلو الأخرى مع تقرير النتيجة. */
export async function runEnqueue(h: EnqueueHost): Promise<void> {
  const m = h.meta();
  const selected = h.selected();
  const req = h.req();
  if (!m || !selected || !req) return;
  const slots = h.slots();
  const list =
    m.kind === "playlist"
      ? selectedEntries(m, h.checked()).flatMap((e) => {
          const parts = slotsOf(h, e.url);
          return parts.map((s, i) => ({
            url: e.url,
            title: e.title,
            section: s ? ([s.start, s.end] as [number, number]) : null,
            /* عدّة قصاصات للمقطع نفسه: النواة تضيف «part n» فيتفرّد كل ملف */
            part: parts.length > 1 ? i + 1 : null,
          }));
        })
      : slots.map((s, i) => ({
          url: req.url,
          title: m.title,
          section: s ? ([s.start, s.end] as [number, number]) : null,
          /* عدّة أجزاء: النواة تضيف «part n» فيتفرّد كل ملف */
          part: slots.length > 1 ? i + 1 : null,
        }));
  if (!list.length) {
    h.note(t("pick.select"), true);
    return;
  }
  // اسم كل مقطع مكتوب في حقله يُطبَّق على **ملفه هو وحده** (طلب المالك
  // 2026-11-11): تسمية مقطع لا تسري على غيره، والباقي بعنوانه الأصلي.
  const names = h.names();
  const nameOf = (url: string): string | null => {
    const n = names.get(url);
    return n ? baseName(n) || null : null;
  };
  h.note("", false);
  let ok = 0;
  let dup = 0;
  for (const target of list) {
    try {
      await addToQueue({
        url: target.url,
        selector: selected.selector,
        audioOnly: selected.kind === "audio",
        title: target.title,
        thumb:
          m.kind === "playlist"
            ? (m.entries.find((x) => x.url === target.url)?.thumb ?? m.thumbnail)
            : m.thumbnail,
        subs: h.subs() || null,
        name: nameOf(target.url),
        part: target.part,
        section: target.section,
      });
      ok += 1;
    } catch (err) {
      const msg = String(err);
      if (msg.includes("duplicate")) {
        dup += 1;
        continue;
      }
      h.note(`${t("home.analyze.failed")}: ${msg}`, true);
      return;
    }
  }
  if (list.length === 1) {
    h.note(dup ? t("home.dl.duplicate") : t("home.dl.queued"), !!dup);
  } else {
    h.note(
      `${t("home.dl.queued")} — ${ok}/${list.length}${
        dup ? ` (${t("home.dl.duplicate")}: ${dup})` : ""
      }`,
      false,
    );
  }
}