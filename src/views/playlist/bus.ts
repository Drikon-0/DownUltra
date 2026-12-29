/**
 * DownUltra — ناقل المشغّل بين نافذتين (الرئيسية ↔ نافذة المشغّل المنفصلة).
 * الرئيسية ترسل أمراً (تشغيل القائمة/مقطع/حذف) وتستقبل حالة موجزة لتمييز
 * الصف في القائمة؛ ونافذة المشغّل وحدها تشغّل. صامت في معاينة المتصفح.
 */

export type PlayerCmd =
  | { type: "playAll" }
  | { type: "playAt"; index: number }
  | { type: "refresh" };

export interface PlayerSnapshot {
  index: number;
  playing: boolean;
}

const CMD_EVENT = "player://cmd";
const STATE_EVENT = "player://state";

/** أمر إلى نافذة المشغّل. */
export function sendPlayerCmd(cmd: PlayerCmd): void {
  void import("@tauri-apps/api/event")
    .then(({ emit }) => emit(CMD_EVENT, cmd))
    .catch(() => undefined);
}

/** استقبال أمر في نافذة المشغّل. */
export function onPlayerCmd(fn: (cmd: PlayerCmd) => void): void {
  void import("@tauri-apps/api/event")
    .then(({ listen }) =>
      listen<PlayerCmd>(CMD_EVENT, (e) => {
        if (e.payload && typeof e.payload.type === "string") fn(e.payload);
      }),
    )
    .catch(() => undefined);
}

/** حالة موجزة من نافذة المشغّل إلى الرئيسية. */
export function emitPlayerState(s: PlayerSnapshot): void {
  void import("@tauri-apps/api/event")
    .then(({ emit }) => emit(STATE_EVENT, s))
    .catch(() => undefined);
}

/** استقبال الحالة الموجزة في النافذة الرئيسية. */
export function onPlayerState(fn: (s: PlayerSnapshot) => void): void {
  void import("@tauri-apps/api/event")
    .then(({ listen }) =>
      listen<PlayerSnapshot>(STATE_EVENT, (e) => {
        if (e.payload && typeof e.payload.index === "number") fn(e.payload);
      }),
    )
    .catch(() => undefined);
}
