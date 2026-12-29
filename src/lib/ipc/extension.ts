/**
 * DownUltra — غلاف IPC لنطاق `extension_*` (إضافة المتصفح).
 * ⚠️ موديول معياري: لا يستورد من أي عرض (views).
 */
import { invoke } from "@tauri-apps/api/core";

/** متصفح كروميوم مكتشف على الجهاز. */
export interface BrowserInfo {
  id: string;
  name: string;
  path: string;
  /** إصدار التثبيت (من اسم مجلد `Application\<version>\`) أو null. */
  version: string | null;
  /** هل يقبل تحميل الإضافة بعلم سطر الأوامر؟ (كروم/إيدج ≥137: لا). */
  flag_ok: boolean;
  /** نبضت الإضافة من هذا المتصفح خلال آخر 90 ثانية = مربوطة به فعلاً. */
  connected: boolean;
  /** صفحة إدارة الإضافات في هذا المتصفح — زر «فتح صفحة الإضافة». */
  page: string;
}

export interface ExtensionState {
  /** مجلد الإضافة المشترك الذي تقرأه كل المتصفحات. */
  dir: string;
  /** ملفات الإضافة مكتوبة على القرص. */
  installed: boolean;
  /** منفذ الجسر المحلي الحالي. */
  port: number;
  /** نبضت الإضافة خلال آخر 90 ثانية (أي: محمّلة وتعمل الآن). */
  connected: boolean;
  connected_ua: string;
  /** صفحة الإضافة للمتصفح المربوط (أو أول مكتشف) — فارغة بلا متصفح. */
  page: string;
  browsers: BrowserInfo[];
}

export interface ExtensionInstallResult {
  ok: boolean;
  browser: string;
  name: string;
  dir: string;
  page: string;
  /** عملية المتصفح بقيت حيّة: العلم طُبِّق في جلسة جديدة. */
  launched: boolean;
  flag_ok: boolean;
}

/** حالة الإضافة + المتصفحات المدعومة. */
export function extensionState(): Promise<ExtensionState> {
  return invoke<ExtensionState>("extension_browsers");
}

/** كتابة ملفات الإضافة ثم تشغيل المتصفح المختار بها + صفحة إضافاته. */
export function installExtension(browser: string): Promise<ExtensionInstallResult> {
  return invoke<ExtensionInstallResult>("extension_install", { browser });
}

/** فتح مجلد الإضافة في المستكشف. */
export function revealExtension(): Promise<void> {
  return invoke<void>("extension_reveal");
}

/** فتح صفحة إضافة المتصفح — بجانب «نسخ المسار» إن تعذّر النسخ التلقائي. */
export function openExtensionPage(browser?: string): Promise<string> {
  return invoke<string>("extension_open", { browser: browser ?? null });
}
