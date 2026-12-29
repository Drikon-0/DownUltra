/**
 * DownUltra — بثّ قيم الضبط التلقائي **الحيّة** إلى نافذة الإعدادات.
 *
 * الإعدادات صارت نافذة Tauri مستقلة (`psettings`) — أي سياق JS منفصل بنسخته
 * الخاصة من الموديولات. `disc-bands.ts` يكتب `autoLive` في نافذة المشغّل فقط،
 * فكانت أشرطة «الالتقاط» هناك تعرض قيم المستخدم المجمّدة وزر «أوتو» يبدو بلا
 * أثر إطلاقاً (شكوى المالك 2026-11-28). هنا تُرسل القيم ~6 مرات/ثانية،
 * و`psettings.ts` يستقبلها ويعيد رسم الشرائح.
 */
import { autoLive } from "./disc-live";

/** 160ms: أسرع من إدراك التغيّر، وأبطأ بكثير من إغراق IPC (‎6‎ إرسالات/ثانية). */
const GAP = 160;

/** يبدأ الإرسال الدوري إلى نافذة `psettings` (لا أثر إن كانت مغلقة). */
export function broadcastAutoLive(): void {
  void import("@tauri-apps/api/event")
    .then(({ emitTo }) => {
      const timer = window.setInterval(() => {
        void emitTo("psettings", "plx:auto", { ...autoLive }).catch(() => undefined);
      }, GAP);
      window.addEventListener("beforeunload", () => window.clearInterval(timer));
    })
    .catch(() => undefined);
}
