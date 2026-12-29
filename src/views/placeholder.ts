/**
 * DownUltra — مولّد صفحة مؤقتة للميزات القادمة
 * يستخدم للمشاهير (playlist/compressor/history/settings) حتى وصول مراحلها.
 * ⚠️ مولّد مشترك بسيط: لا يحتوي منطق أي ميزة حقيقية.
 */

import { t } from "../lib/i18n";

export interface PlaceholderSpec {
  titleKey: string;
  subtitleKey: string;
}

export function renderPlaceholder(
  container: HTMLElement,
  spec: PlaceholderSpec,
): void {
  container.innerHTML = `
    <div class="page-view">
      <h1 data-i18n="${spec.titleKey}"></h1>
      <p class="page-subtitle" data-i18n="${spec.subtitleKey}"></p>
    </div>
  `;
  container.querySelectorAll<HTMLElement>("[data-i18n]").forEach((el) => {
    el.textContent = t(el.dataset.i18n!);
  });
}
