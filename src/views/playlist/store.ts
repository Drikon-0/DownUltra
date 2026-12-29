/**
 * DownUltra — نموذج البلاي ليست المشترك + إعدادات المشغّل.
 * القائمة نفسها تعيش في النواة (`playlist.json`) كي تتفق نافذة الاختيار
 * والرئيسية (أونلاين + محلي)؛ هنا فقط تحويلها لشكل العرض وحفظ تفضيلات
 * المشغّل في localStorage (تعنيه وحده).
 * ⚠️ موديول مستقل: لا يستورد أي عرض.
 */
import { convertFileSrc } from "@tauri-apps/api/core";
import {
  playlistAdd,
  playlistClear,
  playlistItems,
  playlistRemove,
  type Track,
} from "../../lib/ipc/playlist";

export type Repeat = "off" | "all" | "one";

/** عرض المسرح فوق/داخل البطاقة: مغلق ← فيديو ← قرص عائم ← قرص ملصق. */
export type Stage = "off" | "video" | "disc" | "docked";

export interface Clip {
  key: string;
  kind: "local" | "online";
  path: string | null;
  url: string | null;
  name: string;
  dur: number | null;
  thumb: string | null;
}

export const RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

const SETTINGS_KEY = "downultra.playlist.settings.v1";

export interface PlayerSettings {
  shuffle: boolean;
  repeat: Repeat;
  rate: number;
  volume: number;
  muted: boolean;
  stage: Stage;
}

const DEFAULTS: PlayerSettings = {
  shuffle: false,
  repeat: "off",
  rate: 1,
  volume: 0.9,
  muted: false,
  stage: "off",
};

export const STAGES: readonly Stage[] = ["off", "video", "disc", "docked"];

/** اسم العرض: اسم الملف بلا امتداد (أو اسمه كاملاً لو بلا امتداد). */
export function baseName(path: string): string {
  const file = path.split(/[\\/]/).pop() ?? path;
  return file.replace(/\.[^.]+$/, "") || file;
}

/** مقطع ملف محلي (يُرسل للنواة، المفتاح يُحسب هناك). */
export function localClip(path: string): Track {
  return {
    key: "",
    kind: "local",
    path,
    url: null,
    name: baseName(path),
    dur: null,
    thumb: null,
  };
}

/** مقطع أونلاين من رابط ملصوق (العنوان والمدة والمصغّر من التحليل). */
export function onlineClip(args: {
  url: string;
  name: string;
  dur?: number | null;
  thumb?: string | null;
}): Track {
  return {
    key: "",
    kind: "online",
    path: null,
    url: args.url,
    name: args.name,
    dur: args.dur ?? null,
    thumb: args.thumb ?? null,
  };
}

/** تحويل مقطع النواة إلى مقطع عرض (مع حماية شكل البيانات). */
export function toClip(t: Track): Clip {
  const kind = t.kind === "local" ? "local" : "online";
  return {
    key: t.key,
    kind,
    path: kind === "local" ? (t.path ?? null) : null,
    url: kind === "online" ? (t.url ?? null) : null,
    name: t.name || baseName(t.path ?? t.url ?? ""),
    dur: typeof t.dur === "number" && t.dur > 0 ? t.dur : null,
    thumb: t.thumb || null,
  };
}

/** رابط البثّ المحلي: بروتوكول `media://` في النواة، وفارغ في معاينة المتصفح. */
export function mediaSrc(path: string): string {
  try {
    return convertFileSrc(path, "media");
  } catch {
    return "";
  }
}

export function loadSettings(): PlayerSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULTS };
    const saved = JSON.parse(raw) as Partial<PlayerSettings>;
    return {
      shuffle: !!saved.shuffle,
      repeat:
        saved.repeat === "all" || saved.repeat === "one" ? saved.repeat : "off",
      rate: RATES.includes(Number(saved.rate)) ? Number(saved.rate) : 1,
      volume:
        typeof saved.volume === "number"
          ? Math.min(Math.max(saved.volume, 0), 1)
          : DEFAULTS.volume,
      muted: !!saved.muted,
      // ترحيل تفضيل `video` القديم (منطقي) إلى دورة العرض الجديدة
      stage: STAGES.includes(saved.stage as Stage)
        ? (saved.stage as Stage)
        : (saved as { video?: boolean }).video
          ? "video"
          : "off",
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(s: PlayerSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    /* تخزين ممتلئ — التفضيلات لهذه الجلسة */
  }
}

export async function listClips(): Promise<Clip[]> {
  return (await playlistItems()).map(toClip);
}

export async function addClips(tracks: Track[]): Promise<Clip[]> {
  return (await playlistAdd(tracks)).map(toClip);
}

export async function removeClip(key: string): Promise<Clip[]> {
  return (await playlistRemove(key)).map(toClip);
}

export async function clearClips(): Promise<Clip[]> {
  return (await playlistClear()).map(toClip);
}
