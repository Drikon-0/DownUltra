/**
 * DownUltra — اختصارات لوحة المفاتيح داخل نافذة المشغّل (طلب المالك
 * 2026-11-21): كل أزرار البطاقة لها مفتاح. تُتجاهل أثناء الكتابة في حقل أو
 * حين يكون زرٌّ في التركيز كي لا تتكرر أوامره.
 *
 * مسافة/K تشغيل · ←/→ ±5ث (Shift ±30) · J/L ±10ث · ↑/↓ الصوت · M كتم ·
 * F ملء الشاشة · V الفيديو · S عشوائي · R تكرار · N/P التالي/السابق ·
 * Home/End البداية/النهاية · 0..9 نسبة من المدة · [ ] السرعة · Esc خروج.
 */
import { RATES, player } from "./engine";

interface KeyHooks {
  isFull: () => boolean;
  setFull: (on: boolean) => void;
  /** وضع «المسرح فقط» (للتسجيل) — Esc يخرج منه كملء الشاشة. */
  isSolo: () => boolean;
  setSolo: (on: boolean) => void;
}

/**
 * هل الهدف حقل كتابة؟ الأزرار لم تعد تُعطّل الاختصارات: بعد نقرة واحدة بقيت
 * الأزرار في التركيز فكانت كل المفاتيح (الصوت/التقديم/المسافة) تُتجاهل حتى
 * نقرة أخرى — وهو سبب «الاختصارات لا تعمل». شرائط المدى تبقى لنا أيضاً لأن
 * ←/→ و↑/↓ هي أوامر المشغّل نفسها (والـpreventDefault يمنع سلوكها الأصلي).
 */
function typing(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName ?? "";
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (el.isContentEditable) return true;
  return tag === "INPUT" && (el as HTMLInputElement).type !== "range";
}

export function installKeys(hooks: KeyHooks): void {
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (hooks.isFull()) {
        e.preventDefault();
        hooks.setFull(false);
        return;
      }
      if (hooks.isSolo()) {
        e.preventDefault();
        hooks.setSolo(false);
        return;
      }
    }
    if (!player.state.open || typing(e.target)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const s = player.state;
    const step = e.shiftKey ? 30 : 5;
    let used = true;
    switch (e.key) {
      case " ":
      case "k":
      case "K":
        player.toggle();
        break;
      case "ArrowLeft":
        player.seekBy(-step);
        break;
      case "ArrowRight":
        player.seekBy(step);
        break;
      case "j":
      case "J":
        player.seekBy(-10);
        break;
      case "l":
      case "L":
        player.seekBy(10);
        break;
      case "ArrowUp":
        player.setVolume(s.volume + 0.05);
        break;
      case "ArrowDown":
        player.setVolume(s.volume - 0.05);
        break;
      case "m":
      case "M":
        player.toggleMute();
        break;
      case "f":
      case "F":
        hooks.setFull(!hooks.isFull());
        break;
      case "v":
      case "V":
        player.cycleStage();
        break;
      case "s":
      case "S":
        player.toggleShuffle();
        break;
      case "r":
      case "R":
        player.cycleRepeat();
        break;
      case "n":
      case "N":
        player.next();
        break;
      case "p":
      case "P":
        player.prev();
        break;
      case "Home":
        player.seek(0);
        break;
      case "End":
        player.seek(s.dur);
        break;
      case "[":
        player.setRate(RATES[Math.max(0, RATES.indexOf(s.rate) - 1)] ?? s.rate);
        break;
      case "]":
        player.setRate(RATES[Math.min(RATES.length - 1, RATES.indexOf(s.rate) + 1)] ?? s.rate);
        break;
      default: {
        if (/^[0-9]$/.test(e.key) && s.dur > 0) {
          player.seek((Number(e.key) / 10) * s.dur);
        } else used = false;
      }
    }
    if (used) e.preventDefault();
  });
}
