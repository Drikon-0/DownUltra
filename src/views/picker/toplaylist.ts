/**
 * DownUltra — زر «قوائم التشغيل» في نافذة الاختيار: زر واحد أمام كل مقطع
 * يضيفه للقائمة أو يُلغيه (نفس الزر، أيقونة + ↔ ✓)، وزر أعلى للفيديو المفرد.
 * القائمة في النواة (`playlist.json`) لأن نافذة الاختيار نافذة منفصلة،
 * فتُقرأ العضوية عند كل رسم وتُحدَّث فوراً بعد النقر.
 * ⚠️ موديور مستقل: لا يستورد من أي عرض — المشتركات من components/ و lib/.
 */
import { t } from "../../lib/i18n";
import { esc } from "../../components/format";
import { icons } from "../../components/icons";
import { playlistItems, playlistToggle, type Track } from "../../lib/ipc/playlist";
import type { VideoMeta } from "../../lib/ipc/download";

/** روابط المقاطع الموجودة في القائمة الآن. */
let members = new Set<string>();
let loading: Promise<void> | null = null;

/** إعادة قراءة العضوية من النواة (window آخر قد يكون أضاف/حذف). */
async function load(force: boolean): Promise<void> {
  if (loading && !force) return loading;
  if (loading) await loading;
  loading = playlistItems()
    .then((list) => {
      members = new Set(
        list.filter((x) => x.kind === "online" && x.url).map((x) => x.url as string),
      );
    })
    .catch(() => undefined)
    .finally(() => {
      loading = null;
    });
  await loading;
}

function label(on: boolean): string {
  return t(on ? "pick.pl.remove" : "pick.pl.add");
}

/** زر واحد: `+` للإضافة، `✓` للموجود — التلميح يشرح الفعل التالي. */
export function playlistButtonHtml(url: string, extra = ""): string {
  const on = members.has(url);
  return `<button class="pick-pl${on ? " on" : ""}${extra ? ` ${extra}` : ""}" type="button"
    data-pl-url="${esc(url)}" title="${esc(label(on))}" aria-label="${esc(label(on))}">${
      on ? icons.check : icons.plus
    }</button>`;
}

/** زر الأعلى: للمقطع المعروض من قائمة، أو للفيديو المفرد (لا للقائمة نفسها). */
export function playlistTopButton(
  m: VideoMeta,
  entryUrl: string | null,
  fallbackUrl: string,
): string {
  const url = entryUrl ?? (m.kind === "video" ? fallbackUrl : "");
  return url ? playlistButtonHtml(url, "pick-pl-top") : "";
}

function paint(btn: HTMLButtonElement, on: boolean): void {
  btn.classList.toggle("on", on);
  btn.innerHTML = on ? icons.check : icons.plus;
  btn.title = label(on);
  btn.setAttribute("aria-label", label(on));
}

/** إعادة رسم كل أزرار الصفحة بعد قراءة العضوية (بلا إعادة رسم النافذة). */
export async function refreshPlaylistButtons(root: ParentNode): Promise<void> {
  await load(true);
  root.querySelectorAll<HTMLButtonElement>("[data-pl-url]").forEach((btn) => {
    paint(btn, members.has(btn.dataset.plUrl ?? ""));
  });
}

/** سياق النافذة: بيانات التحليل والاسم المكتوب — لبناء بطاقة المقطع. */
export interface PlaylistCtx {
  meta: () => VideoMeta | null;
  requestUrl: () => string;
  name: () => string;
  note: (text: string, isError: boolean) => void;
}

function trackFor(url: string, ctx: PlaylistCtx): Track | null {
  const m = ctx.meta();
  if (!m) return null;
  const entry = m.entries.find((e) => e.url === url);
  const single = url === ctx.requestUrl();
  if (!entry && !single) return null;
  return {
    key: "",
    kind: "online",
    path: null,
    url,
    name: (entry?.title ?? ctx.name()).trim() || m.title,
    dur: entry?.duration_secs ?? m.duration_secs,
    thumb: entry?.thumb ?? m.thumbnail,
  };
}

/** ربط واحد للنافذة (تفويض على الجذر) — الأزرار تُعاد مع كل رسم فتبقى حيّة. */
export function wirePlaylistToggle(root: HTMLElement, ctx: PlaylistCtx): void {
  root.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-pl-url]");
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    const url = btn.dataset.plUrl ?? "";
    const track = trackFor(url, ctx);
    if (!track) return;
    const known = members.has(url);
    btn.disabled = true;
    void playlistToggle(track)
      .then((list) => {
        members = new Set(
          list.filter((x) => x.kind === "online" && x.url).map((x) => x.url as string),
        );
        root.querySelectorAll<HTMLButtonElement>("[data-pl-url]").forEach((el) => {
          if (el.dataset.plUrl === url) paint(el, members.has(url));
        });
        ctx.note(t(members.has(url) ? "pick.pl.added" : "pick.pl.removed"), false);
      })
      .catch((err) => {
        paint(btn, known);
        ctx.note(`${t("pick.pl.failed")}: ${String(err)}`, true);
      })
      .finally(() => {
        btn.disabled = false;
      });
  });
  void refreshPlaylistButtons(root);
}
