/**
 * DownUltra — غلاف IPC لنطاق أوامر `settings` (المرحلة 2)
 * ⚠️ موديول معياري: لا يستورد من أي عرض (views).
 */
import { invoke } from "@tauri-apps/api/core";

/** شكل الإعدادات كما يعيده Rust (core::settings::Settings) */
export interface Settings {
  ytdlp_path: string | null;
  ffmpeg_path: string | null;
  output_dir: string | null;
  prefer_system_binaries: boolean;
  /** تقطيعات متوازية لyt-dlp (-N): 1..=64 — أثرها على HLS/DASH فقط. */
  concurrent_fragments: number;
  /** سقف التحميلات المتزامنة في الطابور: 1..=16. */
  max_active: number;
  /** حدّ سرعة `--limit-rate` (‎64K‎ … ‎25M‎) أو null بلا حدّ. */
  limit_rate: string | null;
  /** ضغط تلقائي بـ x264 بعد كل تحميل فيديو. */
  compress_x264: boolean;
  /** جودة الضغط: max (CRF 20) · high (22) · balanced (24). */
  compress_quality: CompressQuality;
  /** محرّك الترميز: cpu · gpu · auto (auto = الأسرع المقاس). */
  compress_engine: CompressEngine;
  /** نتيجة آخر اختبار سرعة يختارها وضع auto. */
  compress_engine_faster: "cpu" | "gpu" | null;
  /** إشعار اكتمال التحميل في زاوية الشاشة. */
  notify_enabled: boolean;
  /** نغمة الإشعار (منفصلة كي يُسكت الصوت مع بقاء البطاقة). */
  notify_sound: boolean;
  /** الصوت المختار: chime · bell · pop · alert. */
  notify_voice: "chime" | "bell" | "pop" | "alert";
  /** قوة الصوت 0..100. */
  notify_volume: number;
}

export type CompressQuality = "max" | "high" | "balanced";
export type CompressEngine = "cpu" | "gpu" | "auto";

export function settingsGet(): Promise<Settings> {
  return invoke<Settings>("settings_get");
}

/** دمج طبقة جزئية (JSON Merge Patch) ثم حفظ — ترجع الإعدادات النهائية. */
export function settingsSet(patch: Partial<Settings>): Promise<Settings> {
  return invoke<Settings>("settings_set", { patch });
}

export function settingsReset(): Promise<Settings> {
  return invoke<Settings>("settings_reset");
}
