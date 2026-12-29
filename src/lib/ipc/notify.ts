/**
 * DownUltra — غلاف IPC لإشعار اكتمال التحميل (نافذة `notif-N`).
 * ⚠️ موديول معياري: لا يستورد من أي عرض.
 */
import { invoke } from "@tauri-apps/api/core";

export interface NotifPayload {
  /** مسار الملف المنزَّل — نقرة البطاقة تُبرزه في المستكشف. */
  path: string;
  title: string;
  /** مصغّر الفيديو (رابط) — يُحوَّل إلى data-URL عبر النواة. */
  thumb: string;
  /** نغمة الاكتمال حسب الإعدادات. */
  sound: boolean;
  /** الصوت المختار: chime · bell · pop · alert. */
  voice: string;
  /** قوة الصوت 0..100. */
  volume: number;
}

/** بيانات الإشعار الخاص بهذه النافذة (تُستهلك مرة واحدة). */
export function notifTake(): Promise<NotifPayload | null> {
  return invoke<NotifPayload | null>("notif_take");
}

/** إشعار تجريبي من الإعدادات (بلا انتظار تحميل). */
export function notifTest(): Promise<boolean> {
  return invoke<boolean>("notif_test");
}

/** إغلاق نافذة الإشعار (زر ×) — النواة ترصف البقية بعدها. */
export function notifClose(): Promise<boolean> {
  return invoke<boolean>("notif_close");
}
