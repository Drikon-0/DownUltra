/**
 * DownUltra — مؤشّر جودة البثّ للمقاطع الأونلاين داخل المشغّل: ثلاث كتلات
 * ملوّنة حسب مخزون التشغيل أمام المؤشر (يُقاس من `buffered`) مع مراعاة نوع
 * الاتصال حين يعلنه النظام، وبجانبها عداد رقمي: سرعة الاتصال المعلنة من
 * النظام (Mb/s) وثواني المخزون أمام موضع التشغيل بدقّة عُشر ثانية.
 * المقاطع المحلية تُخفي المؤشّر والعداد (لا شبكة).
 */
import { t } from "../../lib/i18n";
import type { PlayerState } from "./engine";

interface Networkish {
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
  saveData?: boolean;
}

/** ثوانٍ محمّلة أمام موضع التشغيل الحالي (أقرب نطاق يحتويه). */
function ahead(v: HTMLVideoElement): number {
  const b = v.buffered;
  const at = v.currentTime;
  for (let i = 0; i < b.length; i += 1) {
    if (b.start(i) <= at + 0.5 && b.end(i) >= at) return Math.max(0, b.end(i) - at);
  }
  return b.length ? Math.max(0, b.end(b.length - 1) - at) : 0;
}

/** سرعة الاتصال بوحدة Mb/s كما يعلنها النظام (تقريب 0.25 خطوة). */
function downlink(net: Networkish | undefined): string {
  const mbps = net?.downlink;
  if (typeof mbps !== "number" || !Number.isFinite(mbps)) return "";
  return `${mbps < 1 ? mbps.toFixed(2) : mbps.toFixed(1)} Mb/s`;
}

export function startQuality(el: HTMLElement, get: () => PlayerState | null): void {
  const badge = el.querySelector<HTMLElement>(".plx-q");
  if (!badge) return;
  const num = el.querySelector<HTMLElement>(".plx-qnum");
  const clear = (): void => {
    badge.dataset.level = "0";
    badge.removeAttribute("title");
    badge.removeAttribute("aria-label");
    if (num) num.textContent = "";
  };
  const tick = (): void => {
    const s = get();
    const clip = s?.clips[s.index];
    if (!s || !s.open || !clip || clip.kind !== "online") {
      clear();
      return;
    }
    const media = el.querySelector<HTMLVideoElement>(".plx-media");
    const buffered = media ? ahead(media) : 0;
    // قبل بدء البثّ لا مخزون بعد فلا نلوّن المؤشّر أحمر كاذباً
    if (!s.playing && buffered <= 0) {
      clear();
      return;
    }
    let level = buffered > 6 ? 3 : buffered > 2 ? 2 : 1;
    const net = (navigator as Navigator & { connection?: Networkish }).connection;
    const eff = net?.effectiveType ?? "";
    if (net?.saveData || eff === "slow-2g" || eff === "2g") level = 1;
    else if (eff === "3g") level = Math.min(level, 2);
    badge.dataset.level = String(level);
    const key = level === 3 ? "plp.q.good" : level === 2 ? "plp.q.ok" : "plp.q.weak";
    const speed = downlink(net);
    const parts = [speed, `${buffered.toFixed(1)}s`].filter(Boolean);
    if (num) num.textContent = parts.join(" · ");
    const extra = [eff, net?.rtt ? `${net.rtt} ms` : ""].filter(Boolean).join(" · ");
    const label = `${t("plp.quality")} · ${t(key)}${extra ? ` (${extra})` : ""}`;
    badge.title = label;
    badge.setAttribute("aria-label", label);
  };
  tick();
  window.setInterval(tick, 900);
}
