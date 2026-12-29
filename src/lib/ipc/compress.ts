/**
 * DownUltra — غلاف IPC لنطاق ضغط x264 (اختبار السرعة CPU مقابل GPU).
 * ⚠️ موديول معياري: لا يستورد من أي عرض (views).
 */
import { invoke } from "@tauri-apps/api/core";

/** نتيجة اختبار السرعة: زمن كل محرّك بالمللي ثانية + الأسرع. */
export interface BenchResult {
  cpu_ms: number | null;
  gpu_ms: number | null;
  /** مُرمِّز العتاد المكتشف (h264_nvenc…) أو null حين لا يتوفّر. */
  gpu: string | null;
  winner: "cpu" | "gpu";
  quality: string;
  error?: string;
}

/** يقيس ترميز 4 ثوانٍ 720p على المعالج والعتاد ويحفظ الأسرع لوضع auto. */
export function compressBench(): Promise<BenchResult> {
  return invoke<BenchResult>("compress_bench");
}

/** ملف مُسحوب/مُختار في الضاغط: اسمه وحجمه وهل هو فيديو قابل للضغط. */
export interface CompressFile {
  path: string;
  name: string;
  size: number;
  video: boolean;
}

/** حالات صف في الضاغط (مطابقة لأحداث `compress://file`). */
export type FileState = "idle" | "running" | "done" | "skipped" | "failed";

/** حدث تقدّم/نتيجة ملف واحد في الضاغط. */
export interface FileEvent {
  id: string;
  percent: number;
  state: "running" | "done" | "skipped" | "failed";
  before: number | null;
  after: number | null;
  saved: number | null;
  /** المسار النهائي بعد الترميز (يصير mp4 فقد يختلف امتداده عن المسحوب). */
  path: string | null;
  message: string | null;
  /** VMAF المقاس على العيّنة (وضع «الجودة المقاسة») أو null. */
  vmaf: number | null;
}

/** حجوم/أسماء المسارات المختارة — تُعرض فوراً قبل بدء الضغط. */
export function probeFiles(paths: string[]): Promise<CompressFile[]> {
  return invoke<CompressFile[]>("compress_probe", { paths });
}

/**
 * يبدأ ضغط ملف محلي (يعود فوراً؛ التقدّم يصل عبر `compress://file`).
 * `format` = صيغة الخروج (‎mp4‎ الافتراضية · mkv · webm · mp3).
 * `codec` = المُرمِّز: "auto" (الأفضل للجهاز) · h264 · hevc · av1.
 * `target` = هدف VMAF المقاس (‎0‎ = بلا قياس، الجودة من `quality`).
 */
export function compressLocal(
  id: string,
  path: string,
  quality: string,
  format = "mp4",
  codec = "auto",
  target = 0,
): Promise<boolean> {
  return invoke<boolean>("compress_local", {
    id,
    path,
    quality,
    format,
    codec,
    target,
  });
}

/**
 * إشعار اكتمال دفعة الضغط (بطاقة النافذة المنبثقة) — يظهر ولو كان التطبيق
 * في الخلفية، ويحترم إعدادات الإشعارات والصوت. `path` لفتح المجلد بالنقر.
 */
export function compressNotify(title: string, path: string): Promise<boolean> {
  return invoke<boolean>("compress_notify", { title, path });
}

/** متابعة أحداث الضغط — في المتصفح (بلا Tauri) يعيد دالة إلغاء صامتة. */
export async function onCompressFile(
  cb: (e: FileEvent) => void,
): Promise<() => void> {
  try {
    const { listen } = await import("@tauri-apps/api/event");
    return await listen<FileEvent>("compress://file", (ev) => cb(ev.payload));
  } catch {
    return () => undefined;
  }
}
