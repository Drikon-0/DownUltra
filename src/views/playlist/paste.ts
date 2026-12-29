/**
 * DownUltra — درج لصق رابط قائمة في تبويب البلاي ليست: يجلب كل مقاطع الرابط
 * (بكل صفحاته) ويعرضها للتحديد قبل الإضافة، بدل الإضافة واحداً واحداً.
 * المتشابه مع الموجود (نفس الفيديو بصيغة رابط أخرى) يُعلَّم «موجودة» ولا
 * يُحدَّد، والجلب نفسه يُفلتر تكراره الداخلي.
 * ⚠️ عرض مستقل: المشتركات من components/ و lib/ — لا يستورد عرضاً آخر.
 */
import { t } from "../../lib/i18n";
import { esc, fmtDuration } from "../../components/format";
import { analyze, analyzePage, type PlaylistEntry } from "../../lib/ipc/download";
import type { Track } from "../../lib/ipc/playlist";
import { onlineClip, type Clip } from "./store";

/** سقف أمان الصفحات: الجلب يكمل حتى تنتهي القائمة أيّا كان عددها، والسقف
 *  يمنع حلقة لا نهائية إن أرجع المصدر صفحات بلا نهاية (كل صفحة ١٠٠ من النواة). */
const MAX_PAGES = 100;
/** حدّ الرسم: قائمة أكبر تُرسم على دفعات (زر «عرض المزيد») فلا يثقل الجهاز. */
const RENDER_LIMIT = 200;
/** التحديد الافتراضي: أول ١٠٠ مقطع فقط، والباقي يحدده المستخدم بنفسه. */
const AUTO_PICK = 100;

/** هل النص رابط ويب؟ (الحافظة قد تحمل نصاً آخر). */
export function isLink(text: string): boolean {
  return /^https?:\/\//i.test(text.trim());
}

/** هوية الرابط: يوتيوب يُختصر إلى مُعرِّف الفيديو (نفس منطق `core::playlist`)،
 *  فيتشابه `youtu.be/ID` و`watch?v=ID&list=…` و`shorts/ID`. */
export function canonicalUrl(raw: string): string {
  const v = raw.trim();
  const low = v.toLowerCase();
  const q = low.search(/[?#]/);
  const cut = q < 0 ? low.length : q;
  const path = low.slice(0, cut);
  let at = -1;
  const be = path.indexOf("youtu.be/");
  if (be >= 0) {
    at = be + 9;
  } else if (path.includes("youtube.com/") || path.includes("youtube-nocookie.com/")) {
    const watch = low.match(/[?&]v=/);
    if (watch?.index !== undefined) {
      at = watch.index + 3;
    } else {
      const seg = ["shorts/", "embed/", "live/", "v/"]
        .map((p) => ({ i: path.indexOf(p), n: p.length }))
        .filter((s) => s.i >= 0)
        .sort((a, b) => a.i - b.i)[0];
      if (seg) at = seg.i + seg.n;
    }
  }
  if (at >= 0) {
    const id = v.slice(at).match(/^[A-Za-z0-9_-]+/)?.[0] ?? "";
    if (id.length === 11) return `https://youtu.be/${id}`;
  }
  return v;
}

/** عنصر معروض في الدرج قبل الإضافة. */
interface Item {
  url: string;
  name: string;
  dur: number | null;
  thumb: string | null;
}

export interface PasteHost {
  /** القائمة الحالية — أساس فلترة المتشابه. */
  clips: () => Clip[];
  /** إضافة دفعة أونلاين (تعيد عدد المضاف فعلاً). */
  addTracks: (tracks: Track[]) => Promise<number>;
  /** إضافة ملفات محلية من داخل الدرج نفسه (خيار الإضافات). */
  addLocal: () => Promise<void>;
  note: (text: string, isError: boolean) => void;
}

export interface PastePanel {
  /** فتح الدرج وقراءة الحافظة ثم الجلب الفوري إن كانت رابطاً. */
  open: () => void;
}

/** ربط الدرج بعنصره في الصفحة — يُستدعى مرة عند رسم التبويب. */
export function mountPaste(page: HTMLElement, host: PasteHost): PastePanel {
  const panel = page.querySelector<HTMLElement>(".pl-paste")!;
  const input = panel.querySelector<HTMLInputElement>(".pl-paste-input")!;
  const status = panel.querySelector<HTMLElement>(".pl-paste-status")!;
  const tools = panel.querySelector<HTMLElement>(".pl-paste-tools")!;
  const listEl = panel.querySelector<HTMLElement>(".pl-paste-list")!;
  const countEl = panel.querySelector<HTMLElement>(".pl-paste-count")!;
  const addBtn = panel.querySelector<HTMLButtonElement>('[data-pl="paste-add"]')!;

  let items: Item[] = [];
  let picked = new Set<string>();
  let known = new Set<string>();
  let busy = false;
  /** الصفوف المرسومة الآن — «عرض المزيد» يزيدها بدفعات. */
  let shown = RENDER_LIMIT;

  const mark = (): void => {
    known = new Set(
      host
        .clips()
        .map((c) => c.url)
        .filter((u): u is string => !!u)
        .map(canonicalUrl),
    );
  };

  const paint = (): void => {
    countEl.textContent = `${picked.size}/${items.length} ${t("pl.tracks")}`;
    addBtn.disabled = busy || picked.size === 0;
    if (!items.length) {
      listEl.innerHTML = `<p class="pl-paste-empty">${esc(t("pl.paste.empty"))}</p>`;
      return;
    }
    const upTo = Math.min(shown, items.length);
    const rows = items
          .slice(0, upTo)
          .map((it) => {
            const dup = known.has(canonicalUrl(it.url));
            const on = picked.has(it.url);
            return `<label class="pl-p-row${dup ? " dup" : ""}">
          <input type="checkbox" data-pl-url="${esc(it.url)}"${on ? " checked" : ""}${
            dup ? " disabled" : ""
          } />
          <span class="pl-p-name" title="${esc(it.name)}">${esc(it.name)}</span>
          ${dup ? `<span class="pl-p-tag">${esc(t("pl.paste.existing"))}</span>` : ""}
          <span class="pl-p-dur">${it.dur ? fmtDuration(it.dur) : esc(t("pl.unknown"))}</span>
                  </label>`;
          });
    // قائمة ضخمة: الباقي يُرسم بطلب المالك بدل آلاف الصفوف دفعة واحدة
    if (items.length > upTo) {
      rows.push(
        `<button class="pl-paste-more" type="button" data-pl="paste-more">${esc(
          t("pl.paste.more"),
        )}</button>`,
      );
    }
    listEl.innerHTML = rows.join("");
  };

  const setBusy = (on: boolean, text = ""): void => {
    busy = on;
    status.textContent = text;
    status.hidden = !text;
    tools.hidden = on;
    paint();
  };

  const close = (): void => {
    panel.hidden = true;
    items = [];
    picked = new Set();
    status.hidden = true;
  };

  /** جلب كل مقاطع الرابط: الصفحة الأولى من التحليل ثم الصفحات الباقية. */
  const fetchAll = async (raw: string): Promise<void> => {
    const url = raw.trim();
    if (!isLink(url)) {
      host.note(t("pl.paste.invalid"), true);
      input.focus();
      return;
    }
    mark();
    items = [];
    picked = new Set();
    shown = RENDER_LIMIT;
    setBusy(true, t("pl.paste.working"));
    try {
      const meta = await analyze(url);
      let all: PlaylistEntry[] =
        meta.kind === "playlist"
          ? meta.entries.slice()
          : [
              {
                id: "",
                title: meta.title,
                url: meta.webpage_url ?? url,
                duration_secs: meta.duration_secs,
                thumb: meta.thumbnail,
              },
            ];
      const total = Math.max(meta.playlist_count || 0, all.length);
      let pages = 0;
      while (all.length < total && pages < MAX_PAGES) {
        const start = all.length + 1;
        const res = await analyzePage(url, start, start + 99);
        const seen = new Set(all.map((e) => e.url));
        const fresh = res.entries.filter((e) => !seen.has(e.url));
        if (!fresh.length) break;
        all = all.concat(fresh);
        pages += 1;
        status.textContent = `${t("pl.paste.working")} ${all.length}/${total}`;
      }
      // فلترة المتشابه داخل الجلب: نفس الفيديو بصيغتين يُحتفظ بأوله
      const keys = new Set<string>();
      for (const e of all) {
        const key = canonicalUrl(e.url);
        const dup = keys.has(key);
        keys.add(key);
        if (dup) continue;
        items.push({
          url: e.url,
          name: e.title || key,
          dur: e.duration_secs ?? null,
          thumb: e.thumb ?? null,
        });
      }
      // التحديد الافتراضي: أول ١٠٠ فقط — والباقي يُحدده المستخدم (تحديد الكل)
      picked = new Set(
        items
          .filter((it) => !known.has(canonicalUrl(it.url)))
          .slice(0, AUTO_PICK)
          .map((it) => it.url),
      );
    } catch (err) {
      host.note(`${t("pl.paste.failed")}: ${String(err)}`, true);
    } finally {
      setBusy(false);
    }
  };

  const addPicked = async (): Promise<void> => {
    const list = items.filter((it) => picked.has(it.url));
    if (!list.length) return;
    setBusy(true, t("pl.paste.working"));
    try {
      const added = await host.addTracks(
        list.map((it) =>
          onlineClip({ url: it.url, name: it.name, dur: it.dur, thumb: it.thumb }),
        ),
      );
      host.note(`${t("pl.paste.added")}: ${added}`, false);
      close();
    } catch (err) {
      host.note(`${t("pl.paste.failed")}: ${String(err)}`, true);
      setBusy(false);
    }
  };

  // تحديد/إلغاء صف واحد: التغيير يُحفظ في `picked` فتبقى التحديدات مع الرسم
  listEl.addEventListener("change", (e) => {
    const box = e.target as HTMLInputElement;
    const url = box.dataset.plUrl ?? "";
    if (!url) return;
    if (box.checked) picked.add(url);
    else picked.delete(url);
    paint();
  });

  /** تحديد الكل/مسحه: يشمل كل القائمة مهما كان عددها (لا أول ١٠٠ وحدها). */
  const toggleAll = (on: boolean): void => {
    picked = on
      ? new Set(items.filter((it) => !known.has(canonicalUrl(it.url))).map((it) => it.url))
      : new Set();
    paint();
  };

  panel.addEventListener("click", (e) => {
    const hit = (e.target as HTMLElement).closest<HTMLElement>("[data-pl]");
    if (!hit) return;
    const act = hit.dataset.pl;
    if (act === "paste-fetch") void fetchAll(input.value);
    else if (act === "paste-close") close();
    else if (act === "paste-all") toggleAll(true);
    else if (act === "paste-none") toggleAll(false);
    else if (act === "paste-add") void addPicked();
    else if (act === "paste-more") {
      shown += RENDER_LIMIT;
      paint();
    } else if (act === "paste-files") void host.addLocal();
  });

  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !busy) void fetchAll(input.value);
  });

  const open = (): void => {
    panel.hidden = false;
    shown = RENDER_LIMIT;
    mark();
    paint();
    void (async () => {
      let text = "";
      try {
        text = (await navigator.clipboard.readText()).trim();
      } catch {
        text = "";
      }
      // حافظة فيها رابط: تُكتب وتُجلب فوراً — غير ذلك يكتب المالك الرابط بنفسه
      if (isLink(text)) {
        input.value = text;
        void fetchAll(text);
      } else {
        input.focus();
      }
    })();
  };

  return { open };
}
