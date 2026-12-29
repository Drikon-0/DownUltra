/**
 * DownUltra — نافذة الاختيار المنبثقة (الصق ← تُفتح فوراً بالخيارات)
 * تعرض: معاينة حية (بثّ مباشر عبر download_preview) + خيارات الجودة/الصوت +
 * قصّ مقطع (بداية/نهاية + معاينة المقطع الحيّ) + مقاطع القائمة حين تتعدّد.
 * تُفتح من الطبقة بالمسمّي `picker`: الطلب يصل عبر download_picker_take عند
 * الإقلاع وعبر حدث `picker://load` عند كل لصق لاحق.
 * ⚠️ موديور مستقل: لا يستورد من أي عرض آخر — المشتركات من components/ و lib/.
 */

import { applyI18n, t } from "../../lib/i18n";
import { esc, fmtDuration } from "../../components/format";
import {
  takePicker,
  type PickRequest,
  type VideoMeta,
  type Choice,
  type PlaylistEntry,
} from "../../lib/ipc/download";
import { icons } from "../../components/icons";
import {
  trimPanelHtml,
  wireTrim,
  syncTrim,
  updatePlayhead,
  loadThumbs,
  makeTrimHost,
  type TrimShell,
  type TrimState,
} from "./trim";
import { subsPanelHtml } from "./subs";
import {
  createNameField,
  paintFileName,
  saveRowHtml,
  wireSave,
  type NoteFn,
} from "./save";
import {
  attach,
  keepMedia,
  loadPreview as fetchPreview,
      playSection,
    recoverPreview,
    seekSection,
  stopPlayback,
  type PreviewUrls,
} from "./playback";
import {
  togglePage,
  firstOnly,
  listLinkIncomplete,
  clipsPanelHtml,
  paintCutBadge,
  posterAttr,
  selectedEntries,
  syncClips,
  wireClipRows,
  type Checked,
} from "./clips";
import { defaultSelection, preselected, qualityRowHtml, wireQuality } from "./quality";
import { runEnqueue } from "./enqueue";
import { flashVolume } from "./volume";
import { watchThumbs } from "./thumb";
import { wireKeys } from "./keys";
import { createChoiceBoard } from "./choices";
import { createCuts } from "./multicut";
import { createNoteBar } from "./note";
import { pickShellHtml } from "./shell";
import {
  playlistTopButton,
  refreshPlaylistButtons,
  wirePlaylistToggle,
} from "./toplaylist";

export function renderPicker(container: HTMLElement): void {
  const cleanups: Array<() => void> = [];

  let req: PickRequest | null = null;
  let selected: Choice | null = null;
  let entry: PlaylistEntry | null = null;
  let section: { start: number; end: number } | null = null;
  /** قصاصات محفوظة لكل مقطع من القائمة — تبقى بعد التنقّل بين الصفوف فتُحمَّل
   *  قصاصات متعددة من مقاطع مختلفة دفعة واحدة (طلب المالك 2026-11-02 و2026-11-04). */
  const cuts = new Map<string, (TrimState | null)[]>();
  /** شريط الملاحظات السائل (إظهار/تلاشي) — وحدته في note.ts */
  const notebar = createNoteBar(() => container.querySelector("#pick"));
  let preview: PreviewUrls | null = null;
  let checked: Checked = new Set();
  /** هل لمس المستخدم التحديد بنفسه؟ (قبل ذلك التحديد هو الافتراضي «المقطع الأول»)
   *  فأول نقرة على صندوق **تستبدله** بدل أن تُضيف إليه فيظهر «مقطعين». */
  let touched = false;
  let stopAt: number | null = null;
  /** مكان الحفظ الحالي (يُقرأ مرة ثم يُحدَّث مع التغيير) + لغة الترجمة المختارة. */
  let saveDir = "";
  let subsLang = "";
  /** مفتاح الهدف المعروض: رابط المقطع أو رابط الفيديو — به تُحفظ أسماؤه. */
  function targetKey(): string { return entry?.url ?? req?.url ?? ""; }

  /** عنوان أعلى النافذة: الاسم الذي كتبه المستخدم لهذا المقطع إن وُجد، وإلّا
   *  عنوانه الأصلي — فلا "يرجع للاسم الأصلي" عند التبديل (طلب المالك 2026-11-11). */
  function shownTitle(): string {
    const typed = nameField.edited().get(targetKey());
    return typed ? nameField.preview(typed) : targetTitle();
  }

  /** اسم الملف المعروض في حقل المسار: يتبع الجودة حتى يكتب المستخدم غيره.
   *  العنوان من الهدف المعروض وحده، والتعديل يُحفظ له وحده عبر `nameField.bind`. */
  const nameField = createNameField({
    named: () => !!meta(),
    title: targetTitle,
    quality: () => selected,
    root: () => container,
    dir: () => saveDir,
  });
  /** قصاصات متعددة من الفيديو نفسه (أرقام بجانب المقص — طلب المالك 2026-11-04). */
  const cutsTabs = createCuts({
    root: () => container,
    duration: targetDuration,
    video: () => container.querySelector<HTMLVideoElement>("#pick-video"),
    write: (s) => setSection(s),
  });
  /** جودات الهدف الحقيقي: قائمة التشغيل لا تحمل صيغاً مسطّحة، فتُقرأ للمقطع
   *  المختار وحده — لا رقاقة جودة غير موجودة فعلاً (طلب المالك 2026-11-01). */
  const choiceBoard = createChoiceBoard({
    root: () => container,
    meta,
    url: targetUrl,
    pickedN: () => {
      const m = meta();
      return m && m.kind === "playlist" ? selectedEntries(m, checked).length : 1;
    },
    setPicked: (c) => {
      selected = c;
      nameField.requalify();
    },
    act: (a) => void act(a),
  });

  // لوحة المفاتيح: مسافة = تشغيل/إيقاف · يمين/يسار = ‎±5‎ ث (مع Shift ‎±10‎)
  cleanups.push(
    wireKeys({
      video: () => container.querySelector<HTMLVideoElement>("#pick-video"),
      duration: targetDuration,
      seek: (time) => {
        stopAt = null; /* إزاحة يدوية تلغي وقفة نهاية المقطع المفرد */
        const v = container.querySelector<HTMLVideoElement>("#pick-video");
        if (v) v.currentTime = time;
      },
      volume: (level) => flashVolume(container, level),
    }),
  );

  container.innerHTML = `<div class="pick" id="pick"></div>`;
  // زر القائمة (أعلى النافذة وأمام كل مقطع): تفويض واحد على الجذر — يقبل
  // إعادة بناء المحتوى ويقرأ العضوية من النواة لأنه نافذة منفصلة.
  const pickRoot = container.querySelector<HTMLElement>("#pick");
  if (pickRoot) {
    wirePlaylistToggle(pickRoot, {
      meta,
      requestUrl: () => req?.url ?? "",
      name: () => nameField.current(),
      note: (text, isError) => notebar.show(text, isError),
    });
  }
  container.addEventListener(
    "du:before-dispose",
    () => {
      stopPlayback();
      while (cleanups.length) cleanups.pop()?.();
    },
    { once: true },
  );

  // لصق لاحق والناصدة مفتوحة ← بثّ من الطبقة (يبقى الطلب في PICK إن كانت لا تزال تُحمَّل)
  void (async () => {
    try {
      const { listen } = await import("@tauri-apps/api/event");
      const un = await listen<PickRequest>("picker://load", (e) => {
        void takePicker().catch(() => null);
        applyRequest(e.payload);
      });
      cleanups.push(un);
    } catch {
      /* وضع المتصفح: بلا أحداث */
    }
  })();

  // أول إقلاع: استلام الطلب المخزّن من الطبقة
  void takePicker()
    .then((r) => {
      if (r) applyRequest(r);
      else renderMissing();
    })
    .catch(() => renderMissing());

  function meta(): VideoMeta | null { return req?.meta ?? null; }
  function targetUrl(): string {
    return entry?.url ?? req!.url;
  }

  function targetTitle(): string {
    return entry?.title ?? meta()!.title;
  }

  /** مدة الهدف الحالي: مدة المقطع المختار إن وُجدت، وإلا مدة الفيديو الواحد. */
  function targetDuration(): number | null {
    if (entry) return entry.duration_secs;
    return meta()?.kind === "video" ? meta()!.duration_secs : null;
  }

  function applyRequest(next: PickRequest): void {
    req = next;
    // الاختيار الافتراضي: أقرب جودة مكتشفة إلى 1080 وإلا أول خيار متاح
    selected = preselected(next.meta, next.preselect) ?? defaultSelection(next.meta);
    entry = next.meta.kind === "playlist" ? (next.meta.entries[0] ?? null) : null;
    notebar.clear();
    // الافتراضي: المقطع الأول وحده محدّد — «تحديد الكل» صار زر أيقونة صريحاً
    checked = firstOnly(next.meta);
    touched = false;
    section = null;
    cuts.clear();
    cutsTabs.reset();
    nameField.reset();
    preview = null;
    stopAt = null;
    choiceBoard.reset();
    render();
    void loadPreview();
    choiceBoard.load();
    if (listLinkIncomplete(next.meta, next.url)) notebar.show(t("pick.list.failed"), true);
  }

  function renderMissing(): void {
    const root = container.querySelector<HTMLElement>("#pick");
    if (root) root.innerHTML = `<div class="dl-note">${esc(t("pick.missing"))}</div>`;
  }

  function render(): void {
    const root = container.querySelector<HTMLElement>("#pick");
    if (!root) return;
    // موضع تمرير شريط المقاطع يُحفظ عبر إعادة الرسم: نقرة صف تُعيد بناء اللوحة
    // كلها (innerHTML)، فكان الشريط يقفز إلى أعلاه ويترك المقطع المختار خارج الشاشة.
    const railTop = root.querySelector<HTMLElement>(".pick-clips")?.scrollTop ?? 0;
    const prevVideo = root.querySelector<HTMLVideoElement>("#pick-video");
    const m = meta();
    if (!req || !m) {
      renderMissing();
      return;
    }
    // كل مقطع يحمل اسمه: المكتوب يُحفظ للمغادر ويُستعاد للقادم
    nameField.bind(targetKey());

    const dur = targetDuration();
    const durLabel = dur != null ? fmtDuration(dur) : "";

    const thumb = m.thumbnail
      ? `<img class="dl-thumb" src="${esc(m.thumbnail)}" alt="" referrerpolicy="no-referrer" />`
      : `<span class="dl-thumb dl-thumb-ph">${icons.download}</span>`;

    const tabs = dur != null ? cutsTabs.html() : "";
    const trim = dur != null ? trimPanelHtml(dur, section, tabs) : "";
    const subs =
      m.kind === "video" && m.subtitles.length
        ? subsPanelHtml(m.subtitles, subsLang)
        : "";

    const cutUrls = new Set<string>();
    cuts.forEach((v, k) => {
      if (v.some(Boolean)) cutUrls.add(k);
    });
    if (entry && cutsTabs.all().some(Boolean)) cutUrls.add(entry.url);
    const clips = clipsPanelHtml(m, entry, checked, cutUrls);
    const pickedN =
      m.kind === "playlist" ? selectedEntries(m, checked).length : entry || req ? 1 : 0;

    root.innerHTML = pickShellHtml({
      title: shownTitle(),
      durLabel,
      thumb,
      videoAttrs: posterAttr(m, entry),
      trim,
      clips,
      subs,
      saveRow: saveRowHtml(saveDir, nameField.current()),
      qualityRow: qualityRowHtml(m, selected, pickedN, choiceBoard.list()),
      playlistBtn: playlistTopButton(m, entry?.url ?? null, req.url),
      note: notebar.text(),
      isError: notebar.isError(),
    });
    applyI18n(root);
    watchThumbs(root);
    void refreshPlaylistButtons(root);

    const rail = root.querySelector<HTMLElement>(".pick-clips");
    if (rail) rail.scrollTop = railTop;
    // المشغّل يُنقل إلى الهيكل الجديد بدل إعادة بنائه (keepMedia)، ومستمع واحد
    // لكل عنصر لأن العنصر محفوظ عبر الرسم فلا تتكرّر المستمعات
    const video = keepMedia(prevVideo, root);
    if (video && preview) void attach(video, preview);
    if (video && video.dataset.wired !== "1") {
      video.dataset.wired = "1";
      recoverPreview(video, targetUrl, () => void loadPreview()); // رابط منتهٍ ⇒ رابط جديد مرة
      video.addEventListener("loadedmetadata", () => seekSection(video, section));
      video.addEventListener("timeupdate", () => {
        const d = targetDuration();
        if (d != null) updatePlayhead(root, video.currentTime, d);
        if (stopAt != null && video.currentTime >= stopAt) {
          video.pause();
          stopAt = null;
        }
      });
    }

    wireQuality(root, m, (c) => choiceBoard.remember(c), choiceBoard.list());

    if (dur != null) {
      wireTrim(root, makeTrimHost(dur, trimShell()));
      cutsTabs.wire();
      syncTrim(root, dur, section);
      void loadThumbs(root, targetUrl(), dur);
    }
    const subsSel = root.querySelector<HTMLSelectElement>("[data-subs]");
    if (subsSel) {
      if (subsLang) subsSel.value = subsLang;
      subsSel.addEventListener("change", () => {
        subsLang = subsSel.value;
      });
    }
    // سطر مكان الحفظ: مجلد + اسم الملف مع الامتداد — تعديله هنا يحفظ به الاسم
    wireSave(root, show, {
      named: () => !!meta(),
      fallbackName: () => nameField.current(),
      dir: () => saveDir,
      onDir: (d) => {
        saveDir = d;
      },
      onName: (n) => nameField.set(n),
      afterCommit: () => syncTitle(),
    });
    // العنوان يتبع الكتابة لحظياً (طلب المالك 2026-11-11)
    root.querySelector<HTMLInputElement>("[data-save-path]")?.addEventListener("input", (e) => {
      const v = (e.target as HTMLInputElement).value;
      nameField.set(v.split(/[\\/]/).pop() ?? "");
      syncTitle();
    });

    // الصف يركّز المعاينة؛ الصندوق وحده يدير التحديد (نقره لا يصل للصف)
    wireClipRows(
      root,
      m,
      req.url,
      (cur) => openClip(cur),
      (el, on) => {
        // أول لمس يدوي يستبدل اختياراً افتراضياً لم يلمسه المستخدم (كان يُضاف
        // إليه فيظهر «مقطعين محدّدين» بعد تأشير مقطع واحد)
        if (!touched) {
          checked = new Set();
          touched = true;
        }
        if (on) checked.add(el.url);
        else checked.delete(el.url);
        syncClips(container, m, checked);
        refreshName();
      },
    );    root.querySelectorAll<HTMLButtonElement>("[data-act]").forEach((btn) => {
      btn.addEventListener("click", () => void act(btn.dataset.act!));
    });
    }

  /** فتح مقطع من القائمة: يحفظ قصّ المغادر ويستعيد قصّ الجديد ثم يعيد الرسم. */
  function openClip(cur: PlaylistEntry): void {
    if (entry) cuts.set(entry.url, cutsTabs.all());
    entry = cur;
    section = cutsTabs.load(cuts.get(cur.url) ?? [null]);
    // المعروض هو المختار، لكن مجرّد فتح الصف **ليس** لمساً للتحديد: لولا ذلك
    // بقي المقطع المفتوح مؤشَّراً وأُضيف إليه أول تأشير فيظهر «مقطعين»
    // بعد تأشير مقطع واحد (شكوى المالك 2026-11-07).
    if (!checked.has(cur.url)) checked = new Set([cur.url]);
    notebar.clear();
    preview = null;
    stopAt = null;
    choiceBoard.reset();
    render();
    void loadPreview();
    choiceBoard.load();
  }

  /** قشرة اللوح: تربط شريط القصّ بحالة النافذة (تفكيك §9 — منطق واحد). */
  function trimShell(): TrimShell {
    return {
      video: () => container.querySelector<HTMLVideoElement>("#pick-video"),
      getSection: () => section,
      setSection,
      fail: (msg) => show(msg, true),
    };
  }

  /** حفظ قصّة الفيديو النشطة: الحالة + رقم القصّة + ذاكرة المقاطع + الشارة. */
  function setSection(s: TrimState | null): void {
    section = s;
    cutsTabs.remember(s);
    if (entry) cuts.set(entry.url, cutsTabs.all());
    const m = meta();
    if (m) paintCutBadge(container, m, entry, cutsTabs.all().some(Boolean));
  }

  /** عرض ملاحظة سائلة (تظهر ثم تتلاشى تلقائياً). */
  const show: NoteFn = (text, isError) => notebar.show(text, isError);

  /** جلب روابط المعاينة (زوج فيديو+صوت) للهدف الحالي — التقادم في playback. */
  async function loadPreview(): Promise<void> {
    try {
      const p = await fetchPreview(targetUrl());
      if (!p) return; /* نتيجة متأخرة بعد تبديل المقطع */
      preview = p;
      const video = container.querySelector<HTMLVideoElement>("#pick-video");
      if (video) await attach(video, p);
      notebar.clear();
    } catch (e) {
      preview = null;
      notebar.show(`${t("pick.preview.failed")}: ${String(e)}`, true);
    }
  }

  /** تحديد/إلغاء الصفوف الظاهرة في الصفحة فقط — بلا إعادة رسم كاملة. */
  function toggleSel(all: boolean): void {
    const m = meta();
    if (!m) return;
    checked = togglePage(m, checked, all);
    touched = true;
    syncClips(container, m, checked);
    refreshName();
  }

  /** عنوان النافذة يتبع الاسم المكتوب في حقل المسار (بلا كسر اتجاه الأرقام). */
  function syncTitle(): void {
    const root = container.querySelector<HTMLElement>("#pick");
    const input = root?.querySelector<HTMLInputElement>("[data-save-path]");
    const h2 = root?.querySelector<HTMLElement>(".dl-title");
    if (!input || !h2) return;
    const typed = input.value.split(/[\\/]/).pop() ?? "";
    h2.textContent = nameField.preview(typed);
  }

  /** إعادة احتساب الاسم والعنوان بعد تغيير ما يحدّدهما (تحديد مقطع). */
  function refreshName(): void {
    const root = container.querySelector<HTMLElement>("#pick");
    if (!root) return;
    paintFileName(root, saveDir, nameField.current());
    syncTitle();
  }

  /** التحميل: فيديو واحد أو كل المقاطع المحدّدة وكلٌّ بقصّه — المنطق في
   *  enqueue.ts (تفكيك §9 بحدود الأسطر، بلا تغيير سلوك). */
  async function enqueue(): Promise<void> {
    await runEnqueue({
      meta,
      req: () => req,
      selected: () => selected,
      entry: () => entry,
      section: () => section,
      cuts: () => cuts,
      checked: () => checked,
      subs: () => subsLang,
      names: () => nameField.edited(),
      slots: () => cutsTabs.all(),
      note: show,
    });
  }

  async function act(action: string): Promise<void> {
    if (action === "download") {
      await enqueue();
      return;
    }
    if (action === "selall" || action === "selnone") {
      toggleSel(action === "selall");
      return;
    }
    if (action === "full") {
      setSection(null);
      notebar.clear();
      stopAt = null;
      render();
      return;
    }
    if (action === "seg") {
      // التحديد متزامن دائماً مع السحب — شريط التوقيتات يعرضه بلا حقول تُقرأ
      const video = container.querySelector<HTMLVideoElement>("#pick-video");
      if (!video) return;
      const startSeg = () =>
        playSection(video, section, targetDuration(), (at) => (stopAt = at));
      if (video.readyState < 1) {
        video.addEventListener("loadedmetadata", startSeg, { once: true });
        return;
      }
      startSeg();
    }
  }
}
