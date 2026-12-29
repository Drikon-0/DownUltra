/**
 * DownUltra — سطر مكان الحفظ في نافذة الاختيار (نمط IDM: حوار «Download File
 * Info» يعرض ‎Save to‎ مع إمكانية تغييره قبل التحميل — بحث المالك 2026-10-28).
 * 2026-11-04 (طلب المالك): الحقل يعرض **اسم الملف مع امتداده** لا المجلد وحده،
 * فيُعدَّل بالنقر قبل بدء التحميل ويُحفظ الملف بذلك الاسم مباشرة — لذلك حُذفت
 * إعادة التسمية بعد التحميل من نافذة التقدّم.
 * ⚠️ موديور داخل نافذة الاختيار: لا يستورد من أي عرض — المشتركات من components/ و lib/.
 */
import { t } from "../../lib/i18n";
import { esc } from "../../components/format";
import { icons } from "../../components/icons";
import { outputDir, type Choice } from "../../lib/ipc/download";
import { settingsSet } from "../../lib/ipc/settings";
import { open as openDialog } from "@tauri-apps/plugin-dialog";

/** عرض ملاحظة في النافذة (تظهر وتختفي تلقائياً). */
export type NoteFn = (text: string, isError: boolean) => void;

/** امتدادات تُنزع من الاسم المكتوب (النواة تضع الامتداد الحقيقي بعد الدمج). */
const MEDIA_EXT = /\.(mp4|mkv|webm|mov|avi|mp3|m4a|opus|ogg|wav|flac)$/i;

/** محظورات أسماء الملفات في ويندوز → `_` (نفس قاعدة النواة) + قصّ الحواف والطول. */
export function safeName(raw: string): string {
  const mapped = Array.from(raw)
    .map((c) => (/[<>:"/\\|?*]/.test(c) || c.charCodeAt(0) < 32 ? "_" : c))
    .join("");
  return mapped
    .trim()
    .replace(/^[. ]+/, "")
    .replace(/[. ]+$/, "")
    .slice(0, 90);
}

/** الامتداد المتوقّع للاختيار الحالي: صوت = MP3 · فيديو = MP4. */
export function extFor(c: Choice | null): string {
  return c?.kind === "audio" ? "mp3" : "mp4";
}

/** الاسم الافتراضي كما يراه المستخدم قبل التحميل: العنوان + امتداد الجودة. */
export function defaultFileName(title: string, selected: Choice | null): string {
  return `${safeName(title) || "download"}.${extFor(selected)}`;
}

/** الاسم بلا امتداد — ما يُمرَّر للنواة كقالب اسم الملف. */
export function baseName(name: string): string {
  return safeName(name.trim().replace(MEDIA_EXT, ""));
}

/** دمج مجلد واسم بفاصل المسار المعتاد (ويندوز: ‎\‎). */
export function joinPath(dir: string, name: string): string {
  const d = dir.trim().replace(/[\\/]+$/, "");
  if (!name) return d;
  return d ? `${d}${d.includes("\\") ? "\\" : "/"}${name}` : name;
}

/** جذر قرص ويندوز (‎C:‎) يُكمَل بفاصل كي لا يُقرأ مساراً نسبياً. */
function normalizeRoot(dir: string): string {
  return /^[A-Za-z]:$/.test(dir) ? `${dir}\\` : dir;
}

/**
 * فصل ما كُتب في الحقل إلى مجلد واسم. الجزء الأخير يُعدّ **اسماً** إن كان له
 * امتداد، أو إن بقي مجلده كما هو (المستخدم عدّل الاسم وحده)؛ وما عدا ذلك فما
 * كُتب مجلدٌ جديد (كتابة ‎D:\Movies‎ وحدها يجب ألا تُقتطع).
 */
export function splitTyped(
  full: string,
  named: boolean,
  currentDir: string,
): { dir: string; name: string } {
  const v = full.trim().replace(/[\\/]+$/, "");
  if (!named) return { dir: v, name: "" };
  const i = Math.max(v.lastIndexOf("\\"), v.lastIndexOf("/"));
  if (i < 0) return { dir: currentDir, name: v }; /* اسم بلا مجلد */
  const dir = normalizeRoot(v.slice(0, i));
  const name = v.slice(i + 1);
  const sameDir = dir === currentDir.trim().replace(/[\\/]+$/, "");
  if (!MEDIA_EXT.test(name) && !sameDir) return { dir: v, name: "" };
  return { dir, name };
}

/** كتابة المسار (مجلد + اسم) في حقل السطر وحده — بلا إعادة رسم النافذة. */
export function paintFileName(root: ParentNode, dir: string, name: string): void {
  const input = root.querySelector<HTMLInputElement>("[data-save-path]");
  if (input) input.value = joinPath(dir, name);
}

/** سطر «حفظ في»: أيقونة حفظ + حقل المسار الكامل (مجلد + اسم) + زر المجلد. */
export function saveRowHtml(dir: string, fileName: string): string {
  const label = esc(t("pick.save"));
  const browse = esc(t("pick.browse"));
  return `
    <div class="pick-save">
      <span class="label-icon" data-i18n-title="pick.save">${icons.save}</span>
      <input class="save-path" data-save-path type="text" dir="ltr" spellcheck="false"
             autocomplete="off" value="${esc(joinPath(dir, fileName))}" aria-label="${label}" />
      <button class="save-browse" type="button" data-save-browse
              data-i18n-title="pick.browse" aria-label="${browse}">${icons.folder}</button>
    </div>`;
}

/** ما تحتاجه حالة الاسم من النافذة (قيم حيّة لا منسوخة). */
export interface NameFieldHost {
  /** هل الهدف فيديو واحد (له اسم ملف) أم قائمة تشغيل (مجلد فقط)؟ */
  named(): boolean;
  title(): string;
  quality(): Choice | null;
  root(): ParentNode | null;
  dir(): string;
}

/**
 * حالة اسم الملف المعروض: الافتراضي يتبع الجودة (mp4/mp3)، وكل تعديل يُحفظ
 * **لمقطعه وحده** في جلسة النافذة (طلب المالك 2026-11-11: «أعدّل كل مقطع على
 * حدة، ولا يتكرّر اسم الأول في الباقي»).
 */
export interface NameField {
  /** تصفير عند لصق جديد (يمحو أسماء الجلسة السابقة). */
  reset(): void;
  /** تثبيت الهدف المعروض بمفتاحه: يحفظ المكتوب للسابق ويستعيد المحفوظ للجديد. */
  bind(key: string): void;
  /** ما عدّله المستخدم: مفتاح الهدف (url) ← الاسم المعروض قبل التعديل. */
  edited(): Map<string, string>;
  /** عنوان النافذة أثناء الكتابة: الاسم المكتوب بلا امتداد، وإلّا العنوان الأصلي. */
  preview(value: string): string;
  /** الاسم المعروض الآن — يُحسب عند كل رسم. */
  current(): string;
  /** تغيير الجودة يبدّل الامتداد في مكانه ما لم يكتب المستخدم اسماً. */
  requalify(): void;
  /** كتابة المستخدم في الحقل (فارغ = عودة للافتراضي). */
  set(value: string): void;
}

export function createNameField(host: NameFieldHost): NameField {
  let name = "";
  let touched = false;
  let key = "";
  /** أسماء عدّلها المستخدم — تبقى ما دامت النافذة مفتوحة ثم تُنسى. */
  const typed = new Map<string, string>();
  const fallback = (): string => defaultFileName(host.title(), host.quality());
  /** حفظ اسم الهدف الحالي في ذاكرته (أو محوه إن عاد للافتراضي). */
  const remember = (): void => {
    if (touched && name) typed.set(key, name);
    else typed.delete(key);
  };
  return {
    reset() {
      typed.clear();
      touched = false;
      key = "";
      name = "";
    },
    bind(next) {
      remember();
      if (next === key) return;
      key = next;
      const saved = typed.get(next) ?? "";
      touched = !!saved;
      name = saved || fallback();
    },
    edited: () => typed,
    preview(value: string) {
      if (!host.named()) return host.title();
      return baseName(value) || host.title();
    },
    current() {
      if (!host.named()) {
        name = "";
        return name;
      }
      if (!touched) name = fallback();
      return name;
    },
    requalify() {
      if (touched || !host.named()) return;
      name = fallback();
      const root = host.root();
      if (root) paintFileName(root, host.dir(), name);
    },
    set(value: string) {
      /* الاسم يُنقّى كما ستُنقّيه النواة: ما يُعرض في الحقل هو ما سيُحفظ */
      const clean = safeName(value);
      touched = !!clean;
      name = clean || fallback();
      remember();
    },
  };
}

/** ما تحتاجه النافذة لتحديث حالتها من الحقل. */
export interface SaveHost {
  /** هل الحقل يحمل اسماً (فيديو) أم مجلداً فقط (قائمة)؟ */
  named(): boolean;
  /** الاسم المعروض الآن — يُعاد كتابته بعد كل تعديل. */
  fallbackName(): string;
  dir(): string;
  onDir(dir: string): void;
  onName(name: string): void;
  /** بعد تطبيع الحقل (اسم معدّل أو افتراضي) — لتحديث عنوان النافذة. */
  afterCommit?(): void;
}

/** تطبيق مجلد الحفظ في الإعدادات (يُشاركه الحفظ العام) ثم إعادة قراءته. */
async function applyDir(dir: string, note: NoteFn): Promise<string | null> {
  try {
    await settingsSet({ output_dir: dir.trim() || null });
    return await outputDir();
  } catch (e) {
    note(String(e), true);
    return null;
  }
}

/** تعبئة أولى من مجلد الحفظ الفعلي (لم يُقرأ بعد). */
async function fillSaveDir(h: SaveHost): Promise<string | null> {
  if (h.dir()) return h.dir();
  try {
    const dir = await outputDir();
    h.onDir(dir);
    return dir;
  } catch {
    return null; /* وضع المتصفح: بلا IPC */
  }
}

/**
 * ربط السطر: تعبئة أولية · تعديل يدوي (مجلد أو اسم) يُطبَّق فوراً · زر المجلد
 * يفتح حوار اختيار مجلد النظام ثم يطبّقه.
 */
export function wireSave(root: ParentNode, note: NoteFn, h: SaveHost): void {
  const input = root.querySelector<HTMLInputElement>("[data-save-path]");
  if (!input) return;

  void fillSaveDir(h).then(() => {
    if (!input.value) input.value = joinPath(h.dir(), h.named() ? h.fallbackName() : "");
  });

  input.addEventListener("change", () => {
    void (async () => {
      const { dir, name } = splitTyped(input.value, h.named(), h.dir());
      const wanted = dir.trim() || h.dir();
      const newDir = wanted !== h.dir();
      const saved = newDir ? await applyDir(wanted, note) : wanted;
      if (saved) h.onDir(saved);
      h.onName(name); /* فارغ = عودة للاسم الافتراضي */
      input.value = joinPath(saved ?? h.dir(), h.named() ? h.fallbackName() : "");
      h.afterCommit?.();
      if (newDir && saved) note(t("settings.saved"), false);
    })();
  });

  const btn = root.querySelector<HTMLButtonElement>("[data-save-browse]");
  btn?.addEventListener("click", () => {
    void (async () => {
      try {
        const picked = await openDialog({
          directory: true,
          multiple: false,
          defaultPath: h.dir() || undefined,
          title: t("pick.browse"),
        });
        const dir = typeof picked === "string" ? picked.trim() : "";
        if (!dir) return; /* المستخدم ألغى الحوار */
        const saved = await applyDir(dir, note);
        if (!saved) return;
        h.onDir(saved);
        input.value = joinPath(saved, h.named() ? h.fallbackName() : "");
        h.afterCommit?.();
      } catch (e) {
        note(String(e), true); /* بلا حوار (وضع المتصفح): تبقِ الكتابة اليدوية */
      }
    })();
  });
}
