/**
 * DownUltra — تبويب قوائم التشغيل: خلط مقاطع الروابط (أونلاين، تُشغَّل بالبثّ
 * بلا تحميل) والملفات المحلية (أوفلاين) في قائمة واحدة. الإضافة من هنا
 * للملفات، ومن نافذة الاختيار بزر أمام كل مقطع للروابط الملصقة، ومن درج
 * اللصق (paste.ts) لقائمة تشغيل كاملة دفعة واحدة.
 * المشغّل نافذة منفصلة: هذه الصفحة ترسل الأوامر (`remote`) وتعرض حالتها
 * الموجزة، فلا ينقطع الصوت عند تبديل التبويبات.
 * ⚠️ لا منطق تشغيل هنا — الأوامر في bus.ts والبطاقة في player.ts.
 */
import { t } from "../../lib/i18n";
import { esc, fmtDuration } from "../../components/format";
import { icons } from "../../components/icons";
import { alertDialog, confirmDialog } from "../../components/dialog";
import { remote, type RemoteState } from "./remote";
import { mountPaste } from "./paste";
import type { Clip } from "./store";

const EXTS = [
  "mp4", "mkv", "webm", "mov", "m4v", "avi",
  "mp3", "m4a", "aac", "ogg", "opus", "wav", "flac",
];

let unsubscribe: (() => void) | null = null;

// نافذة الاختيار نافذة منفصلة: عند عودة التركيز للرئيسية نقرأ ما أُضيف هناك.
window.addEventListener("focus", () => void remote.refresh());

function kindLabel(clip: Clip): string {
  return t(clip.kind === "online" ? "pl.kind.online" : "pl.kind.local");
}

function rowHtml(clip: Clip, index: number, state: RemoteState): string {
  const current = index === state.index;
  const live = current && state.playing;
  return `
    <div class="pl-row${current ? " current" : ""}" data-pl="play-at" data-i="${index}"
      data-playing="${live ? "1" : "0"}">
      <span class="pl-idx">${index + 1}</span>
      <span class="pl-badge" aria-hidden="true">
        <span class="pl-badge-play">${icons.play}</span>
        <span class="pl-bars"><i></i><i></i><i></i></span>
      </span>
      <span class="pl-info">
        <span class="pl-name" title="${esc(clip.name)}">${esc(clip.name)}</span>
        <span class="pl-sub">
          <span class="pl-kind ${clip.kind}" title="${esc(kindLabel(clip))}">${esc(kindLabel(clip))}</span>
          <span>${clip.dur ? fmtDuration(clip.dur) : esc(t("pl.unknown"))}</span>
        </span>
      </span>
      <button class="pl-del btn-icon" type="button" data-pl="remove" data-i="${index}"
        title="${esc(t("pl.remove"))}" aria-label="${esc(t("pl.remove"))}">${icons.trash}</button>
    </div>`;
}

function listHtml(state: RemoteState): string {
  if (!state.clips.length) {
    return `
      <div class="pl-empty">
        <span class="pl-empty-ico">${icons.playlist}</span>
        <p class="pl-empty-title">${esc(t("pl.empty"))}</p>
        <p class="pl-empty-hint">${esc(t("pl.emptyHint"))}</p>
        <button class="btn-primary" type="button" data-pl="paste">
          ${icons.paste}<span>${esc(t("pl.paste"))}</span>
        </button>
        <button class="btn-ghost" type="button" data-pl="add">
          ${icons.plus}<span>${esc(t("pl.add"))}</span>
        </button>
      </div>`;
  }
  return state.clips.map((c, i) => rowHtml(c, i, state)).join("");
}

export function renderPlaylistView(container: HTMLElement): void {
  unsubscribe?.();
  // نافذة الاختيار قد تكون أضافت مقاطع أونلاين — نُحدّث القائمة عند كل دخول
  void remote.refresh();

  const close = esc(t("pl.paste.close"));
  container.innerHTML = `
    <div class="pl">
      <div class="pl-head">
        <div>
          <h1>${esc(t("pl.title"))}</h1>
          <p class="page-subtitle">${esc(t("pl.subtitle"))}</p>
        </div>
        <div class="pl-actions">
          <button class="btn-primary" type="button" data-pl="paste">
            ${icons.paste}<span>${esc(t("pl.paste"))}</span>
          </button>
          <button class="btn-ghost" type="button" data-pl="play">
            ${icons.play}<span>${esc(t("pl.playAll"))}</span>
          </button>
          <button class="btn-ghost" type="button" data-pl="add">
            ${icons.plus}<span>${esc(t("pl.add"))}</span>
          </button>
          <button class="btn-ghost" type="button" data-pl="clear">
            ${icons.trash}<span>${esc(t("pl.clear"))}</span>
          </button>
        </div>
      </div>
      <div class="pl-strip">
        <span class="pl-count"></span>
        <span class="pl-note" hidden></span>
        <span class="pl-tip">${esc(t("pl.tip"))}</span>
      </div>
      <div class="pl-paste" hidden>
        <div class="pl-paste-bar">
          <input class="pl-paste-input" type="url" spellcheck="false" autocomplete="off"
            placeholder="${esc(t("pl.paste.hint"))}" />
          <button class="btn-ghost" type="button" data-pl="paste-fetch">
            ${icons.download}<span>${esc(t("pl.paste.fetch"))}</span>
          </button>
          <button class="btn-icon" type="button" data-pl="paste-close"
            title="${close}" aria-label="${close}">${icons.xMark}</button>
        </div>
        <p class="pl-paste-status" hidden></p>
        <div class="pl-paste-tools">
          <button class="btn-ghost" type="button" data-pl="paste-files">${esc(t("pl.paste.files"))}</button>
          <button class="btn-ghost" type="button" data-pl="paste-all">${esc(t("pl.paste.all"))}</button>
          <button class="btn-ghost" type="button" data-pl="paste-none">${esc(t("pl.paste.none"))}</button>
          <span class="pl-paste-count"></span>
          <button class="btn-primary" type="button" data-pl="paste-add">
            ${icons.plus}<span>${esc(t("pl.paste.add"))}</span>
          </button>
        </div>
        <div class="pl-paste-list"></div>
      </div>
      <div class="pl-list"></div>
    </div>`;

  const page = container.querySelector<HTMLElement>(".pl")!;
  const list = page.querySelector<HTMLElement>(".pl-list")!;
  const count = page.querySelector<HTMLElement>(".pl-count")!;
  const noteEl = page.querySelector<HTMLElement>(".pl-note")!;
  const playAll = page.querySelector<HTMLButtonElement>('[data-pl="play"]')!;
  const clearBtn = page.querySelector<HTMLButtonElement>('[data-pl="clear"]')!;

  let noteTimer = 0;
  const note = (text: string, isError: boolean): void => {
    noteEl.textContent = text;
    noteEl.hidden = !text;
    noteEl.dataset.err = isError ? "1" : "0";
    window.clearTimeout(noteTimer);
    if (text) noteTimer = window.setTimeout(() => (noteEl.hidden = true), 7000);
  };

  const paste = mountPaste(page, {
    clips: () => remote.state.clips,
    addTracks: (tracks) => remote.addTracks(tracks),
    addLocal: () => addClips(note),
    note,
  });

  let lastClips: Clip[] | null = null;
  let lastIndex = -1;
  let lastPlaying = false;

  const paint = (state: RemoteState): void => {
    count.textContent = `${state.clips.length} ${t("pl.tracks")}`;
    playAll.disabled = state.clips.length === 0;
    clearBtn.disabled = state.clips.length === 0;
    if (state.clips !== lastClips || state.index !== lastIndex) {
      list.innerHTML = listHtml(state);
      lastClips = state.clips;
      lastIndex = state.index;
      lastPlaying = state.playing;
      return;
    }
    if (state.playing !== lastPlaying) {
      lastPlaying = state.playing;
      list.querySelectorAll<HTMLElement>(".pl-row").forEach((row) => {
        const live = state.playing && Number(row.dataset.i) === state.index;
        row.dataset.playing = live ? "1" : "0";
      });
    }
  };

  page.addEventListener("click", (e) => {
    const hit = (e.target as HTMLElement).closest<HTMLElement>("[data-pl]");
    if (!hit) return;
    const act = hit.dataset.pl;
    const index = Number(hit.dataset.i);
    if (act === "add") void addClips(note);
    else if (act === "paste") paste.open();
    else if (act === "clear") void clearList(note);
    else if (act === "play") remote.playAll();
    else if (act === "play-at") remote.playAt(index);
    // الحذف هنا مباشرة: القائمة تتحدّث فوراً، والمشغّل يُبلَّغ ليقرأ الجديدة
    else if (act === "remove") void remote.remove(index);
  });

  unsubscribe = remote.subscribe(paint);
}

/** حوار النظام لاختيار عدة مقاطع محلية (تُضاف دفعة واحدة بلا تكرار). */
async function addClips(note: (text: string, isError: boolean) => void): Promise<void> {
  try {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const picked = await open({
      multiple: true,
      title: t("pl.add"),
      filters: [{ name: t("pl.filter"), extensions: EXTS }],
    });
    if (!picked) return;
    const paths = Array.isArray(picked) ? picked : [picked];
    if (!paths.length) return;
    const added = await remote.add(paths);
    note(added ? `${t("pl.paste.added")}: ${added}` : t("pl.dup"), added === 0);
  } catch {
    await alertDialog(t("pl.nobackend"));
  }
}

/** تفريغ القائمة كاملة بعد تأكيد (المشغّل يتوقّف لأن القائمة صارت فارغة). */
async function clearList(note: (text: string, isError: boolean) => void): Promise<void> {
  const n = remote.state.clips.length;
  if (!n) return;
  const ok = await confirmDialog(t("pl.clear.confirm"), { title: t("pl.title") });
  if (!ok) return;
  await remote.clearAll();
  note(t("pl.clear.done"), false);
}
