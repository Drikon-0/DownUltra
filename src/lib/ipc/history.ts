/**
 * DownUltra — غلاف IPC لنطاق أوامر `history_*` (المرحلة 4)
 * ⚠️ موديول معياري: لا يستورد من أي عرض (views).
 */
import { invoke } from "@tauri-apps/api/core";

export interface HistoryEntry {
  id: number;
  url: string;
  title: string | null;
  /** مصغّر الفيديو من الميتاداتا — يُعرض مباشرة (بلا استخراج). */
  thumb: string | null;
  path: string | null;
  ok: boolean;
  message: string;
  /** زمن الاكتمال (ثواني unix). */
  at: number;
}

export function listHistory(): Promise<HistoryEntry[]> {
  return invoke<HistoryEntry[]>("history_list");
}

export function clearHistory(): Promise<void> {
  return invoke<void>("history_clear");
}

/** تصدير إلى ملف في مجلد التنزيلات — يُرجع المسار المكتوب. */
export function exportHistory(fmt: "json" | "csv"): Promise<string> {
  return invoke<string>("history_export", { fmt });
}
