/**
 * DownUltra — بطاقة الإشعارات في الإعدادات (طلب المالك 2026-11-06).
 * مُفكَّكة من `index.ts` بحدود الأسطر (AGENTS.md §3): تملك تحميلها وحفظها بنفسها
 * لأن خياراتها تُحفظ فوراً مثل بقية بطاقات الإعدادات.
 * ⚠️ موديور مستقل: لا يستورد من أي عرض — المعاينة الصوتية من `views/notify/sounds`.
 */
import { t } from "../../lib/i18n";
import { icons } from "../../components/icons";
import { settingsGet, settingsSet, type Settings } from "../../lib/ipc/settings";
import { notifTest } from "../../lib/ipc/notify";
import { playSound, SOUND_IDS } from "../notify/sounds";

/** HTML البطاقة — يُدرَج في صفحة الإعدادات. */
export function notifyCardHtml(): string {
  const voices = SOUND_IDS.map(
    (id) => `<option value="${id}" data-i18n="settings.notify.s.${id}"></option>`,
  ).join("");
  return `
      <section class="panel">
        <header class="panel-head">
          <h2 data-i18n="settings.notify.title"></h2>
          <span class="micro" data-i18n="settings.notify.sub"></span>
        </header>
        <label class="opt-row">
          <input id="set-notify" type="checkbox" />
          <span data-i18n="settings.notify.label"></span>
        </label>
        <label class="opt-row">
          <input id="set-notify-sound" type="checkbox" />
          <span data-i18n="settings.notify.sound"></span>
        </label>
        <div class="paths">
          <label>
            <span data-i18n="settings.notify.voice"></span>
            <select id="set-notify-voice">${voices}</select>
          </label>
          <label>
            <span data-i18n="settings.notify.volume"></span>
            <span class="range-row">
              <input id="set-notify-volume" type="range" min="0" max="100" step="5" />
              <span class="micro range-num" id="notify-vol-num"></span>
            </span>
          </label>
        </div>
        <p class="opt-note" data-i18n="settings.notify.note"></p>
        <div class="panel-foot">
          <button class="btn-quiet btn-icon" id="notify-test" type="button" title="${t("settings.notify.test")}" aria-label="${t("settings.notify.test")}">${icons.bell}</button>
        </div>
      </section>`;
}

/** ربط الخيارات: كل تغيير يُحفظ فوراً، والصوت/المستوى يُعاينان عند التغيير. */
export function wireNotify(root: HTMLElement): void {
  const on = root.querySelector<HTMLInputElement>("#set-notify");
  const sound = root.querySelector<HTMLInputElement>("#set-notify-sound");
  const voice = root.querySelector<HTMLSelectElement>("#set-notify-voice");
  const vol = root.querySelector<HTMLInputElement>("#set-notify-volume");
  const volNum = root.querySelector<HTMLElement>("#notify-vol-num");
  const test = root.querySelector<HTMLButtonElement>("#notify-test");
  if (!on || !sound || !voice || !vol || !test) return;

  // الإشعار مُطفأ ⇒ لا بطاقة ولا صوت (النواة تُحترم الإعداد بنفسها)
  const paint = (s: Settings): void => {
    on.checked = s.notify_enabled;
    sound.checked = s.notify_sound;
    voice.value = s.notify_voice ?? "chime";
    vol.value = String(s.notify_volume ?? 70);
    if (volNum) volNum.textContent = `${vol.value}%`;
    const off = !s.notify_enabled;
    sound.disabled = off;
    voice.disabled = off || !s.notify_sound;
    vol.disabled = off || !s.notify_sound;
    test.disabled = off;
  };

  void settingsGet().then(paint).catch(() => undefined);

  const save = (patch: Partial<Settings>, preview: boolean): void => {
    void settingsSet(patch)
      .then((s) => {
        paint(s);
        // معاينة فورية: بلا انتظار تحميل تراه ولا تسمع كيف صار الصوت
        if (preview && s.notify_enabled && s.notify_sound) {
          playSound(s.notify_voice, s.notify_volume);
        }
      })
      .catch(() => undefined);
  };

  on.addEventListener("change", () => save({ notify_enabled: on.checked }, false));
  sound.addEventListener("change", () => save({ notify_sound: sound.checked }, true));
  voice.addEventListener("change", () =>
    save({ notify_voice: voice.value as Settings["notify_voice"] }, true),
  );
  // السحب يُحدّث الرقم فوراً، والحفظ عند الإفلات (لا طلب لكل خطوة)
  vol.addEventListener("input", () => {
    if (volNum) volNum.textContent = `${vol.value}%`;
  });
  vol.addEventListener("change", () =>
    save({ notify_volume: Number(vol.value) }, true),
  );

  // زرّ تجربة: يعرض بطاقة حقيقية بلا انتظار تحميل (تحقّق الشكل والصوت)
  test.title = t("settings.notify.test");
  test.setAttribute("aria-label", t("settings.notify.test"));
  test.addEventListener("click", () => void notifTest().catch(() => undefined));
}
