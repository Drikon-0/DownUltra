/**
 * DownUltra — content script: شارة تحميل تتبع نافذة الفيديو/الصوت المشغّل.
 * الضغط عليها يُنزل قائمة الجودات الحقيقية (من yt-dlp عبر التطبيق)، و«بدء
 * التحميل» يُرسل الرابط للتطبيق فتظهر نافذة التحميل نفسها بالاسم والمسار.
 * كل الأسلوب داخل shadow DOM فلا تتسرّب أنماط الصفحة ولا أنماطنا إليها.
 */
(() => {
  "use strict";
  if (window.__downultraBadge) return;
  window.__downultraBadge = true;

  const api = globalThis.browser && globalThis.browser.runtime ? globalThis.browser : globalThis.chrome;
  if (!api || !api.runtime || !api.runtime.id) return;
  if (!document.body) return;

  const AR = String(document.documentElement.getAttribute("lang") || navigator.language || "")
    .toLowerCase()
    .startsWith("ar");
  const L = {
    badge: AR ? "تحميل" : "Download",
    title: AR ? "تحميل بـ DownUltra" : "Download with DownUltra",
    loading: AR ? "جارٍ قراءة الجودات…" : "Reading qualities…",
    audio: AR ? "صوت فقط" : "Audio only",
    best: AR ? "أفضل جودة" : "Best quality",
    start: AR ? "بدء التحميل" : "Start download",
    offline: AR ? "شغّل DownUltra ثم أعد المحاولة" : "Open DownUltra, then retry",
    retry: AR ? "إعادة المحاولة" : "Retry",
    sent: AR ? "فُتحت نافذة التحميل في DownUltra ✓" : "Download window opened in DownUltra ✓",
    failed: AR ? "تعذّر إرسال الرابط" : "Could not send the link",
    close: AR ? "إغلاق" : "Close",
    hide: AR ? "إخفاء الشارة (تعود بعد تحديث الصفحة)" : "Hide (returns after reload)",
    none: AR ? "لا جودات مكتشفة لهذا المحتوى" : "No qualities found for this media",
    allOff: AR ? "إيقاف التحميل في كل المواقع" : "Stop on all sites",
    allOn: AR ? "تشغيل التحميل في كل المواقع" : "Resume on all sites",
    siteOff: AR ? "إخفاء الشارة في هذا الموقع" : "Hide on this site",
    siteOn: AR ? "إظهار الشارة في هذا الموقع" : "Show on this site",
    reset: AR ? "استعادة الإظهار في كل المواقع" : "Show on all sites",
    menu: AR ? "خيارات شارة DownUltra" : "DownUltra badge options",
  };

  /* الألوان من tokens.css حرفياً (الثيم الداكن) — نفس حبر البرنامج:
     خلفية ‎#09090b‎، لوح ‎#18181b‎، حدود ‎#27272a/#3f3f46‎، البرتقالي الريزوغرافي
     ‎#ff5338‎ على زر التحميل وحدّه العلوي، والانزياح السماوي ‎#3da1ff‎. */
  const CSS = `
    :host { all: initial }
    .du, .du * {
      box-sizing: border-box;
      font-family: "Inter", "Segoe UI", system-ui, -apple-system, sans-serif;
    }
    .du { position: fixed; left: 0; top: 0; width: 0; height: 0 }
    /* شريط الشارة: الزر + × الإخفاء ملاصقاً له. الحركة والظهور على الشريط
       نفسه، و position:fixed هنا وحده (موضع واحد يُزاح من JS).
       ⚠️ لا filter ولا backdrop-filter على الشارة: اجتماعهما على عنصر fixed
       داخل shadow root كان يخفيه تماماً في كروم. */
    .du-tools {
      position: fixed; display: inline-flex; align-items: center; gap: 4px;
      opacity: 0; transform: translateY(-4px); pointer-events: none;
      transition: opacity .15s, transform .15s;
    }
    .du-tools.on { opacity: 1; transform: none }
    /* كبسولة مستديرة لا تنتمي لهوية البرنامج: كل أزراره مستطيلة بزاوية مقصوصة،
       والإطار حلقة داخلية (inset) كي لا تقطعه الزاوية المقصوصة. */
    /* الحدّ يتبع الشكل المقصور بالكامل حتى الضلع المائل: الحلقة الداخلية
       (inset) كانت تُقطع عند الزوايا المقصوصة، فيختفي الحدّ عن المائل.
       الآن الزر نفسه هو الحدّ (خلفية ‎#3f3f46‎ + حشو 1px) والوجه الداخلي
       مقصوص بمضلّع مرادف، فتظهر الخطوط الأربعة والمائل بسماكة 1px. */
    .du-badge {
      position: relative; display: inline-flex; align-items: stretch;
      height: 30px; padding: 1px; border: 0; border-radius: 0;
      background: #3f3f46; color: #fafafa;
      font-size: 12px; font-weight: 700; letter-spacing: .2px;
      cursor: pointer;
      clip-path: polygon(6px 0, 100% 0, 100% calc(100% - 6px), calc(100% - 6px) 100%, 0 100%, 0 6px);
      /* المضيف pointer-events:none — بلا هذا السطر تمرّ النقرة إلى الفيديو فيتوقف */
      pointer-events: auto;
      transition: background .15s;
    }
    .du-face {
      display: inline-flex; align-items: center; gap: 6px; height: 100%;
      padding: 0 12px 0 9px; background: rgba(9, 9, 11, .96);
      clip-path: polygon(5px 0, 100% 0, 100% calc(100% - 5px), calc(100% - 5px) 100%, 0 100%, 0 5px);
      transition: background .15s;
    }
    .du-badge:hover { background: #ff5338 }
    .du-badge:hover .du-face { background: #18181b }
    .du-badge:hover svg { color: #ff5338 }
    /* × إخفاء الشارة لهذه الصفحة — يعود مع إعادة تحميلها (لا تُخزّن الحالة).
       بلا خلفية وبلا إطار وبلا قصّة زاوية: العالم وحده، ومساحة النقر وحدها
       تبقى 22×30 لسهولة الضغط. ظلّ نصّ خفيف يُبقيه مقروءاً فوق فيديو فاتح. */
    .du-dismiss {
      display: inline-flex; align-items: center; justify-content: center;
      width: 22px; height: 30px; padding: 0; margin: 0;
      border: 0; border-radius: 0; background: transparent; box-shadow: none;
      color: #e4e4e7; font-size: 16px; line-height: 1;
      cursor: pointer; pointer-events: auto;
      text-shadow: 0 1px 4px rgba(0, 0, 0, .85);
      transition: color .15s;
    }
    .du-dismiss:hover { color: #ff5338 }
    .du-dismiss:focus-visible { outline: 1px solid #ff5338; outline-offset: 1px }
    .du-badge svg {
      width: 15px; height: 15px; flex: none; color: #fafafa;
      fill: none; stroke: currentColor; stroke-width: 2.2;
      stroke-linecap: round; stroke-linejoin: round; transition: color .15s;
    }
    /* لوحة بحبر البرنامج: حدّ علوي برتقالي وزاوية مقصوصة كحوارات التطبيق */
    .du-panel {
      position: fixed; pointer-events: auto; width: 292px; max-height: 340px;
      display: flex; flex-direction: column; overflow: hidden;
      background: #09090b; color: #fafafa;
      border: 1.5px solid #3f3f46; border-top: 3px solid #ff5338;
      clip-path: polygon(
        10px 0, 100% 0, 100% calc(100% - 10px), calc(100% - 10px) 100%, 0 100%, 0 10px
      );
      filter: drop-shadow(6px 6px 0 rgba(23, 9, 10, .55)) drop-shadow(0 18px 40px rgba(0, 0, 0, .55));
      animation: du-slide .16s ease-out;
    }
    .du-panel[hidden] { display: none }
    @keyframes du-slide { from { opacity: 0; transform: translateY(-8px) } to { opacity: 1; transform: none } }
    .du-panel header {
      display: flex; align-items: center; justify-content: space-between;
      padding: 9px 10px 8px 12px; border-bottom: 1px solid #27272a; background: #18181b;
    }
    /* شعار البرنامج: Down بالأحمر و Ultra بالأزرق (‎--brand-down/--brand-ultra‎) */
    .du-brand {
      font-family: "JetBrains Mono", ui-monospace, monospace;
      font-size: 11px; font-weight: 700; letter-spacing: .14em; text-transform: uppercase;
      color: #ff1744;
    }
    .du-brand b { color: #00b0ff; font-weight: 700 }
    .du-x {
      border: 0; background: transparent; color: #71717a;
      font-size: 17px; line-height: 1; cursor: pointer; padding: 2px 4px;
    }
    .du-x:hover { color: #fafafa }
    .du-body {
      overflow-y: auto; padding: 6px 8px 10px;
      display: flex; flex-direction: column; gap: 6px;
      scrollbar-width: thin; scrollbar-color: #3f3f46 transparent;
    }
    .du-body::-webkit-scrollbar { width: 8px }
    .du-body::-webkit-scrollbar-track { background: transparent }
    .du-body::-webkit-scrollbar-thumb { background: #3f3f46; border-radius: 0 }
    .du-body::-webkit-scrollbar-thumb:hover { background: #52525b }
    /* عنوان المقطع خارج منطقة التمرير: كان داخل جسم اللوحة فيُقتطع نصفه تحت
       الترويسة عند أول تمرير. سطران بحدّ أقصى ثم «…» بدل قصّ حادّ. */
    .du-name {
      flex: none; padding: 8px 12px 0; line-height: 1.45;
      font-size: 11px; color: #a1a1aa;
      display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;
      overflow: hidden;
    }
    .du-name[hidden] { display: none }
    .du-row {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      border: 1px solid #27272a; border-radius: 6px; background: #18181b;
      color: #fafafa; font-size: 12.5px; padding: 8px 10px; cursor: pointer; text-align: start;
      transition: border-color .15s, background .15s;
    }
    .du-row:hover { border-color: #3f3f46 }
    .du-row.on { border-color: #3b82f6; background: #27272a; color: #fff }
    .du-row .du-k {
      font-family: "JetBrains Mono", ui-monospace, monospace;
      font-size: 10px; letter-spacing: .08em; color: #71717a;
    }
    .du-row.on .du-k { color: #60a5fa }
    .du-wait, .du-err { font-size: 12px; color: #a1a1aa; padding: 14px 6px; text-align: center }
    .du-err { color: #f87171 }
    .du-retry {
      align-self: center; margin-bottom: 6px;
      border: 1px solid #3f3f46; border-radius: 6px; background: #27272a;
      color: #fafafa; font-size: 12px; font-weight: 700; padding: 6px 12px; cursor: pointer;
    }
    .du-retry:hover { background: #323238 }
    .du-panel footer {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      padding: 9px 10px; border-top: 1px solid #27272a; background: #18181b;
    }
    .du-note {
      font-family: "JetBrains Mono", ui-monospace, monospace;
      font-size: 10px; color: #71717a; line-height: 1.35;
    }
    /* زر أساسي بقالب الريزوغراف: حبر برتقالي مشطوف + انزياح سماوي صلب */
    .du-go {
      border: 0; background: #ff5338; color: #17090a; font-size: 12px; font-weight: 700;
      padding: 8px 14px; cursor: pointer; white-space: nowrap;
      clip-path: polygon(
        6px 0, 100% 0, 100% calc(100% - 6px), calc(100% - 6px) 100%, 0 100%, 0 6px
      );
      filter: drop-shadow(3px 3px 0 rgba(61, 161, 255, .7));
      transition: transform .15s, filter .15s, background .15s;
    }
    .du-go:not(:disabled):hover { transform: translate(1px, 1px); filter: drop-shadow(2px 2px 0 rgba(61, 161, 255, .7)) }
    .du-go:disabled {
      background: #27272a; color: #71717a; cursor: default; filter: none;
    }
    /* قائمة أيقونة الإضافة: نفس حبر اللوحة — لوح داكن، حدّ علوي برتقالي،
       زاوية مقصوصة وظلّ صلب. تُفتح من زر شريط المتصفح (‎action.onClicked‎)
       وتُغلق بنقرة خارجها أو بمفتاح Escape. */
    .du-menu {
      position: fixed; right: 16px; top: 56px; width: 268px;
      pointer-events: auto; overflow: hidden;
      background: #09090b; color: #fafafa;
      border: 1.5px solid #3f3f46; border-top: 3px solid #ff5338;
      clip-path: polygon(
        10px 0, 100% 0, 100% calc(100% - 10px), calc(100% - 10px) 100%, 0 100%, 0 10px
      );
      filter: drop-shadow(6px 6px 0 rgba(23, 9, 10, .55)) drop-shadow(0 18px 40px rgba(0, 0, 0, .55));
      animation: du-slide .16s ease-out;
    }
    .du-menu[hidden] { display: none }
    .du-menu header {
      display: flex; align-items: center; justify-content: space-between;
      padding: 9px 10px 8px 12px; border-bottom: 1px solid #27272a; background: #18181b;
    }
    .du-menu header .du-k {
      font-family: "JetBrains Mono", ui-monospace, monospace;
      font-size: 10px; letter-spacing: .08em; color: #71717a;
    }
    .du-mlist { display: flex; flex-direction: column; gap: 6px; padding: 8px }
    .du-mitem {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      border: 1px solid #27272a; border-radius: 6px; background: #18181b;
      color: #fafafa; font-size: 12.5px; padding: 9px 10px; cursor: pointer; text-align: start;
      transition: border-color .15s, background .15s;
    }
    .du-mitem:hover { border-color: #ff5338; background: #27272a }
    .du-mitem .du-k {
      font-family: "JetBrains Mono", ui-monospace, monospace;
      font-size: 10px; letter-spacing: .08em; color: #71717a;
    }
    /* الخيار المفعّل (التحميل موقوف أو الموقع مخفي) يعلن نفسه بالبرتقالي */
    .du-mitem.act .du-k { color: #ff5338 }
    .du-mfoot {
      padding: 0 12px 10px; color: #71717a;
      font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 10px;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
  `;

  const host = document.createElement("div");
  host.id = "downultra-host";
  host.style.cssText =
    "all:initial;position:fixed;left:0;top:0;width:0;height:0;z-index:2147483646;pointer-events:none";
  const shadow = host.attachShadow({ mode: "open" });
  // ورقة أنماط مُنشأة: لا يمنعها CSP الصفحة (بخلاف <style> المضمّن)
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    shadow.adoptedStyleSheets = [sheet];
  } catch {
    const style = document.createElement("style");
    style.textContent = CSS;
    shadow.appendChild(style);
  }

  const wrap = document.createElement("div");
  wrap.className = "du";
  wrap.innerHTML = `
    <div class="du-tools">
      <button class="du-badge" type="button" title="${L.title}">
        <span class="du-face">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/></svg>
          <span>${L.badge}</span>
        </span>
      </button>
      <button class="du-dismiss" type="button" title="${L.hide}" aria-label="${L.hide}">×</button>
    </div>
    <section class="du-menu" hidden aria-label="${L.menu}">
      <header><span class="du-brand">Down<b>Ultra</b></span><span class="du-k">MENU</span></header>
      <div class="du-mlist"></div>
      <footer class="du-mfoot"><span class="du-host"></span></footer>
    </section>
    <section class="du-panel" hidden>
      <header><span class="du-brand">Down<b>Ultra</b></span><button class="du-x" type="button" aria-label="${L.close}">×</button></header>
      <div class="du-name" hidden></div>
      <div class="du-body"></div>
      <footer><span class="du-note"></span><button class="du-go" type="button" disabled>${L.start}</button></footer>
    </section>`;
  shadow.appendChild(wrap);

  const tools = wrap.querySelector(".du-tools");
  const badge = wrap.querySelector(".du-badge");
  const dismiss = wrap.querySelector(".du-dismiss");
  const panel = wrap.querySelector(".du-panel");
  const nameEl = wrap.querySelector(".du-name");
  const body = wrap.querySelector(".du-body");
  const note = wrap.querySelector(".du-note");
  const go = wrap.querySelector(".du-go");
  const closeBtn = wrap.querySelector(".du-x");
  const menu = wrap.querySelector(".du-menu");
  const menuBody = wrap.querySelector(".du-mlist");
  const menuHost = wrap.querySelector(".du-host");

  let active = null;
  let open = false;
  let choices = [];
  let chosen = null;
  let url = "";
  let busy = false;
  // إخفاء الشارة بزرّ × — للصفحة الحالية فقط (بلا تخزين)، فتعود مع كل تحميل
  let dismissed = false;

  /* ثلاث حالات من قائمة الأيقونة: إيقاف عام، إخفاء في الموقع الحالي، أو
     استعادة الكل. تُخزَّن في storage.local فيبقى القرار بعد إغلاق المتصفح،
     ويقرؤها كل تبويب مفتوح عند تغيّرها (onChanged). */
  const OFF_KEY = "duOff";
  const HIDE_KEY = "duHidden";
  const site = location.hostname || location.host || "";
  let off = false;
  let hiddenSites = [];
  let menuOpen = false;

  const blocked = () => off || hiddenSites.includes(site);

  /** يُبلّغ خدمة الخلفية بمضيف التبويب لتلوّن أيقونة شريط المتصفح رمادياً هنا فقط. */
  const announce = () => {
    try {
      api.runtime.sendMessage({ du: "site", host: site });
    } catch {
      /* بلا خدمة: تبقى الأيقونة كما هي */
    }
  };

  const storageGet = (keys) =>
    new Promise((resolve) => {
      try {
        const ret = api.storage.local.get(keys, (value) => resolve(value || {}));
        if (ret && typeof ret.then === "function") {
          ret.then((value) => resolve(value || {})).catch(() => resolve({}));
        }
      } catch {
        resolve({});
      }
    });

  const storageSet = (patch) =>
    new Promise((resolve) => {
      try {
        const ret = api.storage.local.set(patch, () => resolve());
        if (ret && typeof ret.then === "function") ret.then(resolve).catch(resolve);
      } catch {
        resolve();
      }
    });

  async function readState() {
    if (!api.storage || !api.storage.local) return;
    const value = await storageGet([OFF_KEY, HIDE_KEY]);
    off = !!value[OFF_KEY];
    hiddenSites = Array.isArray(value[HIDE_KEY])
      ? value[HIDE_KEY].filter((s) => typeof s === "string")
      : [];
  }

  async function saveState() {
    await storageSet({ [OFF_KEY]: off, [HIDE_KEY]: hiddenSites });
    announce();
    applyState();
  }

  /** تطبيق الحالة على الشارة فوراً (بعد التحميل أو أي تغيير). */
  function applyState() {
    renderMenu();
    if (blocked()) {
      open = false;
      panel.hidden = true;
      tools.classList.remove("on");
      if (!menuOpen) host.style.display = "none";
      return;
    }
    if (active && !open) place(active);
  }

  /** عزل الأحداث: لا تصل نقرة الشارة إلى مشغّل الصفحة (يوتيوب يوقف الفيديو). */
  ["click", "mousedown", "mouseup", "pointerdown", "dblclick", "wheel", "keydown"].forEach(
    (name) => wrap.addEventListener(name, (e) => e.stopPropagation()),
  );

  const send = (message) =>
    new Promise((resolve) => {
      let done = false;
      const finish = (value) => {
        if (done) return;
        done = true;
        resolve(value || { ok: false });
      };
      try {
        const ret = api.runtime.sendMessage(message, (reply) => {
          void api.runtime.lastError;
          finish(reply);
        });
        if (ret && typeof ret.then === "function") ret.then(finish).catch(() => finish({ ok: false }));
      } catch {
        finish({ ok: false });
      }
    });

  const call = (path, payload) => send({ du: "call", path, body: payload });

  const esc = (text) =>
    String(text || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  /** رابط التحليل: الصفحة نفسها، إلا في مشغّل مضمّن فالصفحة الحاضنة. */
  function pageUrl(el) {
    const here = location.href;
    if (/\/embed\//i.test(here) && document.referrer) return document.referrer;
    const src = el.currentSrc || el.src || "";
    if (/^https?:/i.test(src) && /\.(m3u8|mpd)(\?|$)/i.test(src)) return src;
    return here;
  }

  /** المحتوى الذي تظهر عليه الشارة: المشغّل أولاً، ثم الموقوف (فلا تختفي
      الشارة عند الإيقاف المؤقت)، وأخيراً أي عنصر وسائط في الصفحة. */
  function pick() {
    const all = document.querySelectorAll("video,audio");
    let paused = null;
    let any = null;
    for (const el of all) {
      if (el.ended || !el.isConnected) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 120 || rect.height < 60) {
        any = any || el;
        continue;
      }
      if (!el.paused) return el;
      paused = paused || el;
    }
    return paused || any;
  }

  function hide() {
    tools.classList.remove("on");
    if (!open && !menuOpen) host.style.display = "none";
  }

  function place(el) {
    if (dismissed || blocked()) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    // صوت بلا صندوق مرئي (‎<audio>‎): الشارة أسفل الشاشة بدل الاختفاء
    const audioOnly = !rect.width || !rect.height;
    if (!audioOnly && (rect.right < 0 || rect.bottom < 0 || rect.left > vw || rect.top > vh)) {
      hide();
      return;
    }
    const width = Math.min(rect.width, 320);
    // عرض الشارة + × الإخفاء معاً (Inset 122px) كي تبقى داخل حدود المشغّل
    const toolsW = 128;
    const left = audioOnly ? 16 : Math.max(8, Math.min(vw - toolsW - 8, rect.right - toolsW - 8));
    const top = audioOnly ? vh - 46 : Math.max(8, Math.min(vh - 40, rect.top + 8));
    tools.style.left = `${left}px`;
    tools.style.top = `${top}px`;
    if (open) {
      const w = Math.min(292, width || 292);
      panel.style.width = `${Math.max(240, w)}px`;
      panel.style.left = `${Math.max(8, Math.min(vw - 300, rect.right - Math.max(240, w) - 8))}px`;
      const below = top + 38;
      panel.style.top = `${below + 340 < vh ? below : Math.max(8, top - 350)}px`;
    }
    host.style.display = "block";
    tools.classList.add("on");
  }

  function resetPanel() {
    choices = [];
    chosen = null;
    open = false;
    panel.hidden = true;
    note.textContent = "";
    nameEl.hidden = true;
    nameEl.textContent = "";
    go.disabled = true;
  }

  function label(c) {
    if (c.kind === "audio") return L.audio;
    if (c.height) return `${c.height}p`;
    return L.best;
  }

  function renderList(title) {
    nameEl.textContent = title || "";
    nameEl.title = title || "";
    nameEl.hidden = !title;
    body.scrollTop = 0;
    body.innerHTML =
      choices
        .map(
          (c, i) =>
            `<button class="du-row${chosen && c.id === chosen.id ? " on" : ""}" type="button" data-i="${i}">
               <span>${esc(label(c))}</span><span class="du-k">${c.kind === "audio" ? "AUDIO" : "VIDEO"}</span>
             </button>`,
        )
        .join("");
    body.querySelectorAll("[data-i]").forEach((row) => {
      row.addEventListener("click", () => {
        chosen = choices[Number(row.dataset.i)] || null;
        body.querySelectorAll(".du-row").forEach((r) => r.classList.remove("on"));
        row.classList.add("on");
        go.disabled = !chosen;
      });
    });
    go.disabled = !chosen;
  }

  async function loadQualities() {
    if (!active) return;
    url = pageUrl(active);
    nameEl.hidden = true;
    nameEl.textContent = "";
    body.innerHTML = `<div class="du-wait">${L.loading}</div>`;
    note.textContent = "";
    go.disabled = true;
    const reply = await call("/downultra/qualities", { url });
    if (!open) return; // أُغلقت أثناء الطلب
    if (!reply || !reply.ok) {
      body.innerHTML = `<div class="du-err">${L.offline}</div>
        <button class="du-retry" type="button">${L.retry}</button>`;
      body.querySelector(".du-retry")?.addEventListener("click", () => void loadQualities());
      return;
    }
    choices = (reply.choices || []).filter((c) => c && c.available !== false);
    if (!choices.length) {
      body.innerHTML = `<div class="du-err">${L.none}</div>`;
      return;
    }
    chosen =
      choices.find((c) => c.kind === "video" && c.height === 1080) ||
      choices.find((c) => c.kind === "video" && c.height) ||
      choices.find((c) => c.kind === "video") ||
      choices[0];
    renderList(reply.title);
  }

  badge.addEventListener("click", () => {
    if (open) {
      open = false;
      panel.hidden = true;
      return;
    }
    open = true;
    panel.hidden = false;
    if (active) place(active);
    void loadQualities();
  });

  dismiss.addEventListener("click", () => {
    dismissed = true;
    open = false;
    panel.hidden = true;
    hide();
  });

  closeBtn.addEventListener("click", () => {
    open = false;
    panel.hidden = true;
    if (!active || active.paused) hide();
  });

  go.addEventListener("click", async () => {
    if (!chosen || busy) return;
    busy = true;
    go.disabled = true;
    note.textContent = "…";
    const reply = await call("/downultra/add", {
      url,
      selector: chosen.selector,
      audioOnly: chosen.kind === "audio",
    });
    busy = false;
    if (reply && reply.ok) {
      note.textContent = L.sent;
      window.setTimeout(() => {
        open = false;
        panel.hidden = true;
        go.disabled = false;
      }, 1200);
    } else {
      note.textContent = reply && reply.error ? L.failed : L.offline;
      go.disabled = false;
    }
  });

  function renderMenu() {
    if (!menuBody) return;
    const siteHidden = hiddenSites.includes(site);
    menuBody.innerHTML = `
      <button class="du-mitem${off ? " act" : ""}" type="button" data-act="off">
        <span>${off ? L.allOn : L.allOff}</span><span class="du-k">${off ? "ON" : "OFF"}</span>
      </button>
      <button class="du-mitem${siteHidden ? " act" : ""}" type="button" data-act="site">
        <span>${siteHidden ? L.siteOn : L.siteOff}</span><span class="du-k">${siteHidden ? "SHOW" : "HIDE"}</span>
      </button>
      <button class="du-mitem" type="button" data-act="reset">
        <span>${L.reset}</span><span class="du-k">ALL</span>
      </button>`;
    menuHost.textContent = site;
    menuHost.title = site;
  }

  function openMenu() {
    menuOpen = true;
    renderMenu();
    menu.hidden = false;
    host.style.display = "block";
    const box = menu.getBoundingClientRect();
    menu.style.top = `${Math.max(8, Math.min(window.innerHeight - box.height - 8, 56))}px`;
    menu.style.left = `${Math.max(8, window.innerWidth - box.width - 16)}px`;
    menu.style.right = "auto";
  }

  function closeMenu() {
    menuOpen = false;
    menu.hidden = true;
    hide();
  }

  menuBody.addEventListener("click", (e) => {
    const row = e.target.closest("[data-act]");
    if (!row) return;
    const act = row.dataset.act;
    if (act === "off") {
      off = !off;
    } else if (act === "site") {
      hiddenSites = hiddenSites.includes(site)
        ? hiddenSites.filter((s) => s !== site)
        : [...hiddenSites, site];
    } else {
      off = false;
      hiddenSites = [];
    }
    void saveState();
  });

  // نقرة خارج القائمة تُغلقها (composedPath يتجاوز حدود shadow DOM)
  document.addEventListener(
    "click",
    (e) => {
      if (!menuOpen) return;
      const path = typeof e.composedPath === "function" ? e.composedPath() : [];
      if (path.includes(host)) return;
      closeMenu();
    },
    true,
  );
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape" && menuOpen) closeMenu();
    },
    true,
  );

  // زر أيقونة الإضافة في شريط المتصفح يرسل {du:"menu"} إلى الإطار الأعلى
  try {
    api.runtime.onMessage.addListener((msg) => {
      if (!msg || msg.du !== "menu") return;
      if (menuOpen) closeMenu();
      else openMenu();
    });
  } catch {
    /* بلا onMessage: تبقى القائمة غير متاحة، والشارة تعمل */
  }

  try {
    api.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes[OFF_KEY]) off = !!changes[OFF_KEY].newValue;
      if (changes[HIDE_KEY]) {
        const next = changes[HIDE_KEY].newValue;
        hiddenSites = Array.isArray(next) ? next.filter((s) => typeof s === "string") : [];
      }
      applyState();
    });
  } catch {
    /* بلا storage: الحالة تبقى لهذه الصفحة فقط */
  }

  window.setInterval(() => {
    const media = pick() || (open ? active : null);
    if (!media || !media.isConnected) {
      if (!open) {
        active = null;
        hide();
      }
      return;
    }
    if (media !== active) {
      active = media;
      if (!open) resetPanel();
    }
    place(media);
  }, 400);

  window.addEventListener("scroll", () => active && place(active), { passive: true, capture: true });
  window.addEventListener("resize", () => active && place(active), { passive: true });
  document.body.appendChild(host);
  host.style.display = "none";
  renderMenu();
  void readState().then(() => {
    applyState();
    announce();
  });
})();
