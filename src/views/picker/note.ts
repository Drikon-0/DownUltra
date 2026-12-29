/**
 * DownUltra — شريط الملاحظات السائل في نافذة الاختيار: يظهر ثم يتلاشى تلقائياً
 * (طلب المالك: بلا نصّ أخضر راكن). فُصل عن `index.ts` بحدود الأسطر (AGENTS.md §3):
 * الحالة والتوقيت هنا، والنافذة تطلب `show/clear` وتطبع `text()` عند الرسم.
 */
export interface NoteBar {
  /** النص الحالي (يُطبع في القالب عند كل رسم). */
  text(): string;
  /** هل الملاحظة خطأ (تلوين أحمر + بقاء أطول)؟ */
  isError(): boolean;
  show(text: string, isError: boolean): void;
  clear(): void;
}

/** مدة بقاء الملاحظة: الخطأ أطول قليلاً كي يُقرأ. */
const HOLD_ERR = 4200;
const HOLD_OK = 2600;

export function createNoteBar(root: () => ParentNode | null): NoteBar {
  let current: { text: string; isError: boolean } | null = null;
  let timer = 0;

  function paint(): void {
    const el = root()?.querySelector<HTMLElement>("[data-note]");
    if (!el) return;
    el.textContent = current?.text ?? "";
    el.classList.toggle("foot-note-err", !!current?.isError);
    window.clearTimeout(timer);
    el.classList.remove("on");
    if (current?.text) {
      requestAnimationFrame(() => el.classList.add("on"));
      timer = window.setTimeout(
        () => el.classList.remove("on"),
        current?.isError ? HOLD_ERR : HOLD_OK,
      );
    }
  }

  return {
    text: () => current?.text ?? "",
    isError: () => !!current?.isError,
    show(text, isError) {
      current = { text, isError };
      paint();
    },
    clear() {
      current = null;
      paint();
    },
  };
}
