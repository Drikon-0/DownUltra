/**
 * DownUltra — أيقونة مشغّل البلاي ليست في سشبة النظام (جنب الساعة).
 * تظهر أثناء «تصغير» البطاقة العائمة فقط، ونقرها يعيد النافذة الرئيسية
 * ويبثّ ‎player://show‎ كي تعود البطاقة. صامتة في معاينة المتصفح.
 */

/** إظهار/إخفاء الأيقونة مع اسم المقطع في التلميح. */
export async function setPlayerTray(show: boolean, title?: string): Promise<void> {
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("player_tray_set", { show, title: show ? (title ?? null) : null });
  } catch {
    /* معاينة المتصفح بلا نواة */
  }
}

/**
 * ضمان وجود نافذة إعدادات المشغّل (`psettings`).
 * تُبنى في النواة لا في الواجهة: وسائط WebView2 (`additionalBrowserArgs`) لا
 * تُمرَّر من JS، ونافذة بوسائط مختلفة عن بقية النوافذ في مجلد البيانات نفسه
 * يفشل بناؤها — فيبقى زر الترس بلا أثر. تعيد true إن كانت النافذة موجودة.
 */
export async function ensurePlayerSettings(): Promise<boolean> {
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<boolean>("player_settings_open");
  } catch {
    return false; /* معاينة المتصفح بلا نواة */
  }
}

/** نقر أيقونة السشبة → إعادة البطاقة العائمة. يُستدعى مرة عند التركيب. */
export function onPlayerShow(fn: () => void): void {
  void import("@tauri-apps/api/event")
    .then(({ listen }) => listen("player://show", () => fn()))
    .catch(() => undefined);
}
