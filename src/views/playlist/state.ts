/**
 * DownUltra — حالة مشغّل البلاي ليست كما تراها الواجهة (فُكِّكت من
 * `engine.ts` لحفظ حدّ الأسطر). لا منطق تشغيل هنا: شكل الحالة وقيمها
 * الابتدائية من التفضيلات المحفوظة فقط.
 */
import { loadSettings, type Clip, type Repeat, type Stage } from "./store";

export interface PlayerState {
  clips: Clip[];
  index: number;
  /** البطاقة العائمة ظاهرة (إغلاقها يوقف التشغيل ولا يحذف القائمة). */
  open: boolean;
  playing: boolean;
  time: number;
  dur: number;
  shuffle: boolean;
  repeat: Repeat;
  rate: number;
  volume: number;
  muted: boolean;
  /** المسرح المنزلق: فيديو أو قرص، عائم أو ملصق داخل البطاقة. */
  stage: Stage;
  wave: number[] | null;
  poster: string | null;
  /** مفتاح نص الخطأ (i18n) أو null. */
  error: string | null;
}

/** الحالة الابتدائية: كل شيء مغلق، والتفضيلات من التخزين المحلي. */
export function initial(): PlayerState {
  const s = loadSettings();
  return {
    clips: [],
    index: -1,
    open: false,
    playing: false,
    time: 0,
    dur: 0,
    shuffle: s.shuffle,
    repeat: s.repeat,
    rate: s.rate,
    volume: s.volume,
    muted: s.muted,
    stage: s.stage,
    wave: null,
    poster: null,
    error: null,
  };
}
