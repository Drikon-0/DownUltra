/**
 * DownUltra — غلاف IPC لنطاق أوامر `steam_*` (المرحلة 5)
 * ⚠️ موديول معياري: لا يستورد من أي عرض (views).
 */
import { invoke } from "@tauri-apps/api/core";
import type { VideoMeta } from "./download";

/** بطاقة اللعبة من `appdetails` — تُعرض في نافذة الاختيار. */
export interface GameInfo {
  app_id: string;
  name: string;
  header_image: string;
  short_description: string;
  developer: string;
  publisher: string;
  release_date: string;
  genres: string[];
}

/** نتيجة `steam_extract`: البطاقة + ميتاداتا المقاطع الجاهزة للاختيار. */
export interface SteamExtract {
  game: GameInfo;
  meta: VideoMeta;
}

/** رابط صفحة تطبيق في متجر Steam — يُعالَج بمستخرجه لا بـ yt-dlp. */
export function isSteamUrl(url: string): boolean {
  return /^https?:\/\/store\.steampowered\.com\/app\/\d+/i.test(url.trim());
}

/** استخراج صفحة Steam: بطاقة اللعبة + مقاطعها (مع المدد). */
export function extractSteam(url: string): Promise<SteamExtract> {
  return invoke<SteamExtract>("steam_extract", { url });
}
