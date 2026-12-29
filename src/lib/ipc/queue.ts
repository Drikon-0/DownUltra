/**
 * DownUltra — غلاف IPC لنطاق أوامر `queue_*` (المرحلة 4)
 * ⚠️ موديول معياري: لا يستورد من أي عرض (views).
 * الأحداث: `queue://changed` (الطابور تغيّر) و`download://progress` (يحوي job_id).
 */
import { invoke } from "@tauri-apps/api/core";

export type JobState =
  | "queued"
  | "running"
  | "paused"
  | "done"
  | "failed"
  | "canceled";

export interface QueueJob {
  id: number;
  url: string;
  selector: string;
  audio_only: boolean;
  /** مقطع قصّ [بداية، نهاية] بالثواني أو null للفيديو كاملاً. */
  section: [number, number] | null;
  title: string | null;
  /** اسم الملف الصريح الذي كتبه المستخدم قبل التحميل (null = قالب العنوان). */
  name: string | null;
  /** رقم الجزء (1-based) حين تُقطع عدّة أجزاء من الفيديو نفسه. */
  part: number | null;
  /** مصغّر الفيديو من الميتاداتا — يظهر في السجل (بلا استخراج). */
  thumb: string | null;
  /** لغة ترجمة تُحمَّل مع التحميل أو null. */
  subs: string | null;
  state: JobState;
  percent: number;
  /** المرحلة الوصفية: resolve · download · process (null قبل أول سطر وصفي). */
  stage: string | null;
  speed: string | null;
  eta: string | null;
  message: string | null;
  path: string | null;
  /** حجم الملف النهائي بالبايت عند الاكتمال (تفاصيل الاكتمال في الواجهة). */
  size: number | null;
  added_at: number;
  /** ضغط x264 بعد التحميل: النسبة ‎0..100‎ (شريط أصفر). */
  compress_percent: number;
  /** None (لا ضغط) · running · done · failed · skipped. */
  compress_state: CompressJobState | null;
  /** البايتات الموفّرة بعد الضغط. */
  compress_saved: number | null;
  /** هل يضغط x264 بعد التحميل؟ (من الإعدادات وقت الإضافة، قابل للتغيير في النافذة). */
  compress_wanted: boolean;
  /** محرّك الضغط المختار لهذه المهمة: "cpu" · "gpu" · "auto" (null = الإعدادات). */
  compress_engine: CompressEngine | null;
}

/** محرّك ضغط x264: المعالج أو كرت الرسوميات أو الأسرع المقاس تلقائياً. */
export type CompressEngine = "cpu" | "gpu" | "auto";

/** حالات ضغط x264 التي تبثّها `download://compress`. */
export type CompressJobState = "running" | "done" | "failed" | "skipped";

/** حمولة `download://compress` (شريط أصفر تحت شريط التحميل). */
export interface CompressEvent {
  job_id: number;
  percent: number;
  state: CompressJobState;
  saved: number | null;
  message: string | null;
}

/** تفعيل/تعطيل ضغط x264 لمهمة (يُرفض بعد بدء الضغط). */
export function setJobCompress(
  id: number,
  wanted: boolean,
  engine?: CompressEngine,
): Promise<boolean> {
  return invoke<boolean>("queue_set_compress", { id, wanted, engine: engine ?? null });
}

export function listQueue(): Promise<QueueJob[]> {
  return invoke<QueueJob[]>("queue_list");
}

/** إضافة وظيفة — ترفض برسالة "duplicate" أو "empty". */
export function addToQueue(args: {
  url: string;
  selector: string;
  audioOnly: boolean;
  title?: string;
  /** اسم الملف (بلا امتداد) كما كتبه المستخدم في حقل المسار. */
  name?: string | null;
  /** رقم الجزء (1-based) حين تُقطع عدّة أجزاء من الفيديو نفسه. */
  part?: number | null;
  /** مصغّر الفيديو (data-URL أو رابط) لبطاقة السجل. */
  thumb?: string | null;
  /** لغة ترجمة تُحمَّل مع التحميل — اختيار المستخدم فقط. */
  subs?: string | null;
  section?: [number, number] | null;
}): Promise<QueueJob> {
  return invoke<QueueJob>("queue_add", {
    url: args.url,
    selector: args.selector,
    audioOnly: args.audioOnly,
    title: args.title,
    name: args.name ?? null,
    part: args.part ?? null,
    thumb: args.thumb ?? null,
    subs: args.subs ?? null,
    section: args.section ?? null,
  });
}

export function pauseJob(id: number): Promise<boolean> {
  return invoke<boolean>("queue_pause", { id });
}

export function resumeJob(id: number): Promise<boolean> {
  return invoke<boolean>("queue_resume", { id });
}

export function cancelJob(id: number): Promise<boolean> {
  return invoke<boolean>("queue_cancel", { id });
}

export function removeJob(id: number): Promise<boolean> {
  return invoke<boolean>("queue_remove", { id });
}

/** حذف المنتهيات — يُرجع عددها. */
export function clearFinished(): Promise<number> {
  return invoke<number>("queue_clear_finished");
}
