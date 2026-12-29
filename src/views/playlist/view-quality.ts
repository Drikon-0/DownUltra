/**
 * DownUltra — جودة **العرض** الافتراضية (لا التحميل): سقف ارتفاع لبثّ
 * المشغّل. الجودة المحدودة تُحلّ أسرع وتبدأ فوراً وتستهلك شبكة أقل، وملء
 * الشاشة يرفعها إلى 1080p تلقائياً (طلب المالك 2026-11-22).
 * ⚠️ تخصّ المشغّل وحده: محفوظة في localStorage ولا تُرسل للنواة إلا كسقف.
 */
const KEY = "downultra.player.viewHeight.v1";

/** الارتفاعات المتاحة في إعدادات العرض. */
export const VIEW_HEIGHTS = [360, 480, 720, 1080] as const;
export type ViewHeight = (typeof VIEW_HEIGHTS)[number];

/** 480p افتراضياً: أسرع بداية مشاهدة — والتحميل يبقى على اختياره المنفصل. */
export const DEFAULT_VIEW_HEIGHT: ViewHeight = 480;

export function viewHeight(): ViewHeight {
  try {
    const n = Number(localStorage.getItem(KEY));
    return (VIEW_HEIGHTS as readonly number[]).includes(n) ? (n as ViewHeight) : DEFAULT_VIEW_HEIGHT;
  } catch {
    return DEFAULT_VIEW_HEIGHT;
  }
}

export function setViewHeight(height: ViewHeight): void {
  try {
    localStorage.setItem(KEY, String(height));
  } catch {
    /* تخزين ممتلئ — التفضيل لهذه الجلسة */
  }
}
