/**
 * DownUltra — غلاف IPC لنطاق أوامر `app`
 * ⚠️ موديول معياري: كل نطاق أوامر Rust له ملفه هنا فقط، ولا يستورد من عروض (views).
 * الأوامر المتاحة في المرحلة 1:
 *   - app_get_app_info
 * طرق أوسع (download_*, steam_*, …) تُضاف في مراحلها مع نطاقها.
 */

import { invoke } from "@tauri-apps/api/core";

export interface AppInfo {
  name: string;
  version: string;
  phase: number;
}

export function getAppInfo(): Promise<AppInfo> {
  return invoke<AppInfo>("app_get_app_info");
}
