/**
 * DownUltra — حقول التوقيت الثلاثة كخانات أرقام قابلة للتعديل اليدوي
 * (طلب المالك 2026-11-11: «تحديد كل رقم وتعديله دون محو الحقل بالكامل»،
 * و«الوسط يُحسب من الحد الأيسر الثابت»).
 *
 * - نقرة على رقم تحدّده وحده، وكتابة رقم تستبدله ثم تنتقل للتالي (بلا محو الحقل).
 * - الأسهم ↑↓ تزيد/تنقص **خانة الرقم** بقيمتها المكانية (ساعات عشرات/آحاد، دقائق، ثوانٍ).
 * - الوسط = طول المقطع: يبقى `start` ثابتاً ويتحرّك الطرف الأيمن وحده.
 * - أقل طول = `MIN_CLIP` (قياس عملي 2026-11-11 على DWrryTx0pPg: إطار المفتاح كل
 *   ‎2.17‎ ث، والحد 10 ثوانٍ ليبقى الملف مقطعاً حقيقياً لا ما قبل البداية).
 * ⚠️ مُفكَّك من `trim.ts` بحدود الأسطر — لا يمسّ DOM الشريط، والأحداث هنا.
 */
import { t } from "../../lib/i18n";
import { fmtClock } from "../../components/format";
import { MIN_CLIP } from "./timeline";
import type { TrimState } from "./trim";

/** ما يحتاجه الحقل من النافذة: الحالة + إعادة الرسم + إظهار الخطأ. */
export interface TimeEditHost {
  duration(): number;
  state(): TrimState | null;
  setSection(s: TrimState | null): void;
  /** إعادة رسم المقابض والحقول بعد التعديل. */
  sync(): void;
  /** تمرير نافذة الزوم لتُظهر زمناً خارجها (تعديل رقم لا يخفي نفسه). */
  reveal(time: number): void;
  fail(msg: string): void;
}

export type TimeKey = "start" | "len" | "end";

/** خانة الحقل: حاوية + ستة أرقام (‎HH:MM:SS‎) كل واحد قابل للنقر وحده. */
export function timeCells(key: TimeKey, secs: number, extra = ""): string {
  const text = fmtClock(secs);
  const cells = Array.from(text)
    .map((ch, i) =>
      ch === ":"
        ? `<span class="tsep">:</span>`
        : `<b class="tdigit" data-d="${i}" tabindex="0" role="spinbutton">${ch}</b>`,
    )
    .join("");
  return `<span class="trim-time ${extra}" data-time="${key}">${cells}</span>`;
}

/** الطاقة المكانية لخانة رقم (‎0‎ = عشرات الساعات … ‎7‎ = آحاد الثواني). */
function stepOf(index: number): number {
  const place = [36000, 3600, 600, 60, 10, 1]; // 0 · 1 · 3-4 · 6-7
  return place[[0, 1, 3, 4, 6, 7].indexOf(index)] ?? 0;
}

/** قراءة الحقل: أرقام الخانات وحدها ← ثوانٍ (النقاط فاصلات لا تُقرأ). */
function readCells(el: HTMLElement): number {
  const digits = Array.from(el.querySelectorAll<HTMLElement>("[data-d]"))
    .map((d) => d.textContent ?? "0")
    .join("");
  const hh = Number(digits.slice(0, 2)) || 0;
  const mm = Number(digits.slice(2, 4)) || 0;
  const ss = Number(digits.slice(4, 6)) || 0;
  return hh * 3600 + mm * 60 + ss;
}

/** كتابة زمن في الخانات (يبقى التحديد في مكانه — لا يفقد المستخدم خانيته). */
function writeCells(el: HTMLElement, secs: number): void {
  const text = fmtClock(secs);
  el.querySelectorAll<HTMLElement>("[data-d]").forEach((d) => {
    const ch = text[Number(d.dataset.d)];
    if (ch && ch !== ":") d.textContent = ch;
  });
}

/**
 * تطبيق الزمن المكتوب وفق نوع الحقل — قواعد الثبات:
 * - `start`: النهاية ثابتة، والبداية تُحصر حتى لا يقلّ الطول عن `MIN_CLIP`.
 * - `len`: البداية ثابتة (الحد الأيسر)، والطرف الأيمن وحده يتحرّك.
 * - `end`: البداية ثابتة، والنهاية تُحصر بين `start + MIN_CLIP` ومدة الفيديو.
 */
export function applyTime(
  kind: TimeKey,
  secs: number,
  cur: TrimState,
  dur: number,
): TrimState {
  const min = Math.min(MIN_CLIP, dur);
  const start = Math.max(0, Math.min(cur.start, dur));
  const end = Math.max(start, Math.min(cur.end, dur));
  if (kind === "len") {
    const len = Math.max(min, secs);
    let nextEnd = start + len;
    let nextStart = start;
    if (nextEnd > dur) {
      nextEnd = dur;
      nextStart = Math.max(0, dur - len);
    }
    return { start: nextStart, end: nextEnd };
  }
  if (kind === "start") {
    const nextStart = Math.max(0, Math.min(secs, end - min));
    return { start: nextStart, end: Math.max(end, nextStart + min) };
  }
  const nextEnd = Math.max(start + min, Math.min(secs, dur));
  const fixedStart = nextEnd >= dur ? Math.min(start, Math.max(0, dur - min)) : start;
  return { start: fixedStart, end: nextEnd };
}

/** ربط الخانات: تحديد رقم · كتابة · أسهم · حصر الطول الأدنى. */
export function wireTimeEdit(root: ParentNode, host: TimeEditHost): void {
  const fields = Array.from(root.querySelectorAll<HTMLElement>(".trim-time"));

  const select = (cell: HTMLElement): void => {
    root.querySelectorAll(".tdigit.sel").forEach((c) => c.classList.remove("sel"));
    cell.classList.add("sel");
  };

  const commit = (field: HTMLElement, kind: TimeKey, typed: number): void => {
    const dur = host.duration();
    // طول غير مكتمل أثناء الكتابة (‎00:00:0…‎) لا يحرّك المقابض: الحصر عند الخروج
    if (kind === "len" && typed < Math.min(MIN_CLIP, dur)) return;
    const cur = host.state() ?? { start: 0, end: dur };
    const next = applyTime(kind, typed, cur, dur);
    const whole = next.start <= 0.001 && next.end >= dur - 0.001;
    host.setSection(whole ? null : next);
    host.sync();
    writeCells(field, kind === "len" ? next.end - next.start : next[kind]);
    host.reveal(kind === "len" ? next.end : next[kind]);
  };

  /** حصر الطول بعد انتهاء الكتابة: قيمة أقل من الحد تُصحَّح ويُبلَّغ عنها. */
  const flushLen = (): void => {
    const field = root.querySelector<HTMLElement>('[data-time="len"]');
    if (!field) return;
    const min = Math.min(MIN_CLIP, host.duration());
    if (readCells(field) >= min) return;
    host.fail(t("pick.minLength"));
    commit(field, "len", min);
  };

  // نقر خارج الطول (أو على زرّ التحميل) ينهي الكتابة كما يفعل الخروج من الحقل
  root.addEventListener("pointerdown", (ev) => {
    const target = ev.target as HTMLElement | null;
    if (target?.closest('[data-time="len"]')) return;
    flushLen();
  });

  fields.forEach((field) => {
    const kind = field.dataset.time as TimeKey;
    field.addEventListener("pointerdown", (ev) => {
      const cell = (ev.target as HTMLElement).closest<HTMLElement>(".tdigit");
      if (!cell || !field.contains(cell)) return;
      ev.preventDefault();
      cell.focus();
      select(cell);
    });
    field.addEventListener("focusin", (ev) => {
      const cell = (ev.target as HTMLElement).closest<HTMLElement>(".tdigit");
      if (cell) select(cell);
    });
    // مغادرة الحقل: الطول الأقل من الحد يُصحَّح هنا ويُبلَّغ عنه (لا وسط الكتابة)
    field.addEventListener("focusout", (ev) => {
      if (kind !== "len" || field.contains(ev.relatedTarget as Node | null)) return;
      flushLen();
    });
    field.addEventListener("keydown", (ev) => {
      const cell = (ev.target as HTMLElement).closest<HTMLElement>(".tdigit");
      if (!cell) return;
      // لا تتسرّب أسهم الخانات إلى مشغّل الفيديو (اختصارات النافذة)
      ev.stopPropagation();
      const cells = Array.from(field.querySelectorAll<HTMLElement>(".tdigit"));
      const at = cells.indexOf(cell);
      const index = Number(cell.dataset.d);
      const key = ev.key;
      if (/^\d$/.test(key)) {
        ev.preventDefault();
        cell.textContent = key;
        const next = cells[at + 1];
        if (next) {
          select(next);
          next.focus();
        }
        commit(field, kind, readCells(field));
        return;
      }
      if (key === "Backspace" || key === "Delete") {
        ev.preventDefault();
        cell.textContent = "0";
        const prev = key === "Backspace" ? cells[at - 1] : null;
        if (prev) {
          select(prev);
          prev.focus();
        }
        commit(field, kind, readCells(field));
        return;
      }
      if (key === "ArrowLeft" || key === "ArrowRight") {
        ev.preventDefault();
        const next = cells[at + (key === "ArrowRight" ? 1 : -1)];
        if (next) {
          select(next);
          next.focus();
        }
        return;
      }
      if (key === "ArrowUp" || key === "ArrowDown") {
        ev.preventDefault();
        const step = stepOf(index);
        const base = readCells(field);
        const value = Math.max(0, base + (key === "ArrowUp" ? step : -step));
        commit(field, kind, value);
        return;
      }
      if (key === "Enter") {
        ev.preventDefault();
        flushLen();
        cell.blur();
        return;
      }
      if (key === "Escape" || key === "Tab") {
        cell.blur();
      }
    });
  });
}
