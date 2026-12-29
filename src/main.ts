/**
 * DownUltra 0.0.1 — نقطة دخول الواجهة
 * تجميع الهيكل (شريط علوي أفقي) + التنقل بين التبويبات + اللغة.
 * ⚠️ إعادة الهيكلة (قرار المالك 2026-10-22): الهوية كبيرة ودائمة الظهور
 * في الشريط العلوي، والتبويبات أفقية في المنتصف، والنافذة مدمجة 980×660.
 * ⚠️ بقيت رفيعة: لا منطق ميزة هنا — كل ميزة في view الخاص بها.
 */

import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/shell.css";
import "./styles/components.css";
import "./styles/buttons.css";
import "./styles/hero.css";
import "./styles/glitch.css";
import "./styles/panels.css";
import "./styles/extension.css";
import "./styles/range.css";
import "./styles/chips.css";
import "./styles/lists.css";
import "./styles/windows.css";
import "./styles/picker.css";
import "./styles/stage.css";
import "./styles/pager.css";
import "./styles/trim.css";
import "./styles/dialog.css";
import "./styles/notify.css";
import "./styles/compress.css";
import "./styles/playlist.css";
import "./styles/playlist-paste.css";
import "./styles/player.css";
import "./styles/player-media.css";
import "./styles/player-disc.css";
import "./styles/player-extras.css";
import "./styles/player-set.css";
import "./styles/player-setwin.css";

import { initLocale, t } from "./lib/i18n";
import { hardenWindow } from "./components/desktop";
import { icons } from "./components/icons";
import { renderHome } from "./views/home";
import { renderPlaylistView } from "./views/playlist";
import { renderPlayerWindow } from "./views/playlist/player";
import { renderSettingsWindow } from "./views/playlist/psettings";
import { renderCompressorView } from "./views/compressor";
import { renderHistoryView } from "./views/history";
import { renderSettingsView } from "./views/settings";
import { renderDownloadWindow } from "./views/dlwindow";
import { renderPicker } from "./views/picker";
import { renderNotify } from "./views/notify";
import { getCurrentWindow } from "@tauri-apps/api/window";

type ViewId = "home" | "playlist" | "compressor" | "history" | "settings";

const views: Record<ViewId, (container: HTMLElement) => void> = {
  home: renderHome,
  playlist: renderPlaylistView,
  compressor: renderCompressorView,
  history: renderHistoryView,
  settings: renderSettingsView,
};

const navItems: Array<{ id: ViewId; icon: string; labelKey: string }> = [
  { id: "home", icon: icons.home, labelKey: "nav.home" },
  { id: "playlist", icon: icons.playlist, labelKey: "nav.playlist" },
  { id: "compressor", icon: icons.compressor, labelKey: "nav.compressor" },
  { id: "history", icon: icons.history, labelKey: "nav.history" },
  { id: "settings", icon: icons.settings, labelKey: "nav.settings" },
];

function switchView(id: ViewId): void {
  // سمة على الجسم: تُشغّل قواعد خاصة بالعرض (مثل منع تمرير الرئيسية)
  document.body.dataset.view = id;
  document.querySelectorAll<HTMLElement>(".nav-item").forEach((item) => {
    item.classList.toggle("active", item.dataset.view === id);
  });
  const content = document.getElementById("content");
  if (content) views[id](content);
}

function renderShell(root: HTMLElement): void {
  root.innerHTML = `
    <div class="app">
      <header class="app-header">
        <div class="brand">
          <img class="brand-logo" src="/icon.svg" alt="DownUltra" />
          <div>
            <div class="brand-name">
              <span class="brand-down" data-i18n="app.name.down">Down</span><span class="brand-ultra" data-i18n="app.name.ultra">Ultra</span>
            </div>
            <div class="brand-copyright" data-i18n="app.copyright"></div>
          </div>
        </div>
        <nav class="tabs"></nav>
        <span class="header-spacer" aria-hidden="true"></span>
      </header>
      <main class="content" id="content"></main>
    </div>
  `;

  const nav = root.querySelector<HTMLElement>(".tabs")!;
  navItems.forEach(({ id, icon, labelKey }) => {
    const btn = document.createElement("button");
    btn.className = "nav-item";
    btn.dataset.view = id;
    btn.innerHTML = `<span class="nav-icon">${icon}</span><span data-i18n="${labelKey}"></span>`;
    btn.addEventListener("click", () => switchView(id));
    nav.appendChild(btn);
  });
  // مبدّل اللغة حُذف من الشريط — يبقى في الإعدادات فقط (طلب المالك 2026-10-28)
}

function refreshShellText(): void {
  document.querySelectorAll<HTMLElement>("[data-i18n]").forEach((el) => {
    el.textContent = t(el.dataset.i18n!);
  });
}

const appRoot = document.getElementById("app");

/** مسمّي النافذة الحالية: نوافذ التحميل المنبثقة تُسمّى dl-{id} (نمط IDM). */
function currentWindowLabel(): string | null {
  try {
    return getCurrentWindow().label;
  } catch {
    return null; /* وضع المتصفح: بلا نوافذ تاوري */
  }
}

if (appRoot) {
  // نافذة سطح مكتب لا صفحة ويب: بلا قائمة نقر أيمن ولا مفاتيح متصفح
  hardenWindow();
  initLocale();
  const winLabel = currentWindowLabel();
  const dlMatch = /^dl-(\d+)$/.exec(winLabel ?? "");
  if (dlMatch) {
    renderDownloadWindow(appRoot, Number(dlMatch[1]));
  } else if (winLabel === "picker") {
    renderPicker(appRoot);
  } else if (winLabel?.startsWith("notif-")) {
    renderNotify(appRoot);
  } else if (winLabel === "player") {
    // نافذة المشغّل المنفصلة: البطاقة وحدها بلا هيكل التطبيق
    renderPlayerWindow(appRoot);
  } else if (winLabel === "psettings") {
    // نافذة إعدادات المشغّل المنفصلة: اللوحة وحدها
    renderSettingsWindow(appRoot);
  } else {
    renderShell(appRoot);
    refreshShellText();
    // المشغّل نافذة مستقلة (مسمّى `player`) — لا شيء يُركّب هنا
    switchView("home");
  }
}
