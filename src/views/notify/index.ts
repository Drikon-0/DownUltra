/**
 * DownUltra — بطاقة إشعار اكتمال التحميل (نافذة `notif-N` شفافة بلا إطار).
 * نمط النسخة القديمة: مصغّر + عنوان + «اكتمل التحميل»، نقرة تُبرز الملف،
 * ونغمة قصيرة — لكن بثيم DownUltra الحالي وزر × صريح للإغلاق.
 * ⚠️ موديور مستقل: لا يستورد من أي عرض.
 */
import { t } from "../../lib/i18n";
import { esc } from "../../components/format";
import { icons } from "../../components/icons";
import { fetchThumb, revealPath } from "../../lib/ipc/download";
import { playSound } from "./sounds";
import { notifClose, notifTake, type NotifPayload } from "../../lib/ipc/notify";

/** عمر البطاقة: تختفي وحدها بعد 5 ثوانٍ إن لم تُفتح (طلب المالك 2026-11-07). */
const LIFE = 5000;
/** مدة تلاشي الخروج قبل إغلاق النافذة (مطابقة لانتقال `.ntf.leaving`). */
const OUT = 200;


function paint(root: HTMLElement, p: NotifPayload | null): void {
  root.innerHTML = `
    <div class="ntf" role="status">
      <span class="ntf-mark" aria-hidden="true">${icons.download}</span>
      <img class="ntf-thumb" alt="" hidden />
      <div class="ntf-body">
        <div class="ntf-title"></div>
        <div class="ntf-sub">${esc(t("notify.done"))}</div>
      </div>
      <button class="ntf-x" type="button" aria-label="${esc(t("notify.close"))}"
        title="${esc(t("notify.close"))}">${icons.winClose}</button>
    </div>`;
  const card = root.querySelector<HTMLElement>(".ntf")!;
  const titleEl = root.querySelector<HTMLElement>(".ntf-title")!;
  titleEl.textContent = p?.title?.trim() || t("notify.fallback");
  titleEl.title = titleEl.textContent;
  // المصغّر يصل من النواة كـ data-URL (WebView2 يمنع نطاقات المصغّرات)
  const img = root.querySelector<HTMLImageElement>(".ntf-thumb")!;
  const show = (data: string): void => {
    if (!data) return;
    img.src = data;
    img.hidden = false;
    root.querySelector<HTMLElement>(".ntf-mark")?.setAttribute("hidden", "");
  };
  if (p?.thumb) {
    // مصغّر محلّي جاهز (data-URL من التحليل) يُعرض بلا طلب شبكة أصلاً
    if (p.thumb.startsWith("data:")) show(p.thumb);
    else void fetchThumb(p.thumb).then(show).catch(() => undefined);
  }
  const close = () => void notifClose().catch(() => undefined);
  // خروج ناعم ثم إغلاق (النقرة والخروج التلقائي يمرّان من هنا)
  const leave = (): void => {
    if (card.classList.contains("leaving")) return;
    card.classList.add("leaving");
    window.setTimeout(close, OUT);
  };
  root.querySelector<HTMLElement>(".ntf-x")?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    leave();
  });
  // نقرة البطاقة: إبراز الملف في المستكشف ثم إغلاق الإشعار
  card.addEventListener("click", () => {
    if (p?.path) void revealPath(p.path).catch(() => undefined);
    leave();
  });
  // مؤقّت الاختفاء: يتوقّف أثناء التحويم فلا تختفي البطاقة تحت المؤشر
  let timer = window.setTimeout(leave, LIFE);
  card.addEventListener("mouseenter", () => window.clearTimeout(timer));
  card.addEventListener("mouseleave", () => {
    timer = window.setTimeout(leave, LIFE);
  });
  if (p?.sound) playSound(p.voice ?? "chime", p.volume ?? 70);
}

export function renderNotify(root: HTMLElement): void {
  document.documentElement.classList.add("is-notify");
  document.body.classList.add("is-notify");
  void notifTake()
    .then((p) => paint(root, p))
    .catch(() => paint(root, null));
}
