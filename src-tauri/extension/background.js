/**
 * DownUltra — service worker: الوسيط الوحيد بين الصفحة وجسر التطبيق المحلي.
 * لماذا هنا وليس في content script؟ طلبات الإضافة تحمل host_permissions
 * (‎http://127.0.0.1/*‎) فلا يمنعها CORS الخاص بالصفحة، بخلاف سياق الصفحة.
 * الإعداد (المنفذ + الرمز) يُكتبه التطبيق في config.json عند التثبيت/الإقلاع.
 * كل نبضة تحمل معرّف المتصفح نفسه الذي تسمّيه صفوف بطاقة الإعدادات، فيظهر
 * «مربوط» أمام المتصفح الذي تعمل فيه الإضافة فعلاً، ونبضة كل دقيقة تُبقي
 * الحالة صادقة بلا فتح صفحة.
 */
const api = globalThis.browser && globalThis.browser.runtime ? globalThis.browser : globalThis.chrome;

let cached = null;

/* «الإيقاف العام» تكتبه قائمة الأيقونة من الصفحة (content.js) في storage،
   ويُقرأ هنا لتلوين أيقونة شريط المتصفح بالرمادي ما دام التحميل موقوفاً. */
const OFF_KEY = "duOff";
const HIDE_KEY = "duHidden";
let off = false;
let hiddenSites = [];
/** معرّف التبويب ← المضيف الذي أبلغ به السكربت (url غير متاح بلا إذن tabs). */
const hostsByTab = new Map();
const grayIcons = {};

async function config() {
  if (cached && Date.now() - cached.at < 20000) return cached.value;
  const res = await fetch(api.runtime.getURL("config.json"), { cache: "no-store" });
  const value = await res.json();
  cached = { value, at: Date.now() };
  return value;
}

/** نداء جسر DownUltra: يعيد جسم JSON أو { ok: false }. */
async function call(path, body) {
  const cfg = await config();
  const res = await fetch(`http://127.0.0.1:${cfg.port}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "Content-Type": "application/json",
      "X-DU-Token": cfg.token,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { ok: false, error: `http ${res.status}` };
  }
}

/** معرّفات `extbrowsers::CANDIDATES` في التطبيق — تُطابق صفوف الإعدادات. */
async function browserId() {
  const ua = navigator.userAgent || "";
  const brands = ((navigator.userAgentData && navigator.userAgentData.brands) || [])
    .map((b) => b.brand)
    .join(" ");
  const all = `${ua} ${brands}`;
  if (/Opera|OPR\//i.test(all)) return "opera";
  if (/Edge|Edg\//i.test(all)) return "edge";
  if (/Vivaldi/i.test(all)) return "vivaldi";
  if (/YaBrowser|Yandex/i.test(all)) return "yandex";
  try {
    // Brave يخفي اسمه في UA: واجهته الخاصة أصدق إشارة
    if (navigator.brave) {
      await navigator.brave.isBrave();
      return "brave";
    }
  } catch {
    /* واجهة Brave غير متاحة — نكمل بالفحص النصّي */
  }
  if (/Google Chrome/i.test(brands) || /Chrome\//i.test(ua)) return "chrome";
  if (/Chromium/i.test(all)) return "chromium";
  return "";
}

async function ping() {
  try {
    const browser = await browserId();
    await call("/downultra/ping", { ua: navigator.userAgent, browser });
  } catch {
    /* التطبيق مغلق — الشارة تعرض «شغّل DownUltra» عند الطلب */
  }
}

api.runtime.onMessage.addListener((msg, _sender, respond) => {
  if (!msg || msg.du !== "call") return undefined;
  call(msg.path, msg.body)
    .then((r) => respond(r || { ok: false }))
    .catch((e) => respond({ ok: false, error: String(e) }));
  return true; // الردّ غير متزامن
});

// نبضة كل دقيقة: بطاقة الإعدادات تقرأ آخر نبضة (‎< 90 ثانية = مربوط‎)
try {
  api.alarms?.create("du-heartbeat", { periodInMinutes: 1 });
} catch {
  /* بلا إذن alarms: تبقى نبضة الإقلاع وحدها */
}
api.alarms?.onAlarm.addListener((alarm) => {
  if (alarm.name === "du-heartbeat") ping();
});

/** نسخة رمادية من أيقونة الإضافة (نفس الشكل، بلا لون) لحالة الإيقاف. */
async function grayIcon(size) {
  if (grayIcons[size]) return grayIcons[size];
  const res = await fetch(api.runtime.getURL(`icons/${size}.png`));
  const bitmap = await createImageBitmap(await res.blob());
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, 0, 0, size, size);
  const image = ctx.getImageData(0, 0, size, size);
  const data = image.data;
  for (let i = 0; i < data.length; i += 4) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    // مزج مع رمادي #71717a حتى تبقى الأيقونة مقروءة على شريط داكن
    const gray = Math.round(lum * 0.35 + 113 * 0.65);
    data[i] = gray;
    data[i + 1] = gray;
    data[i + 2] = gray;
    data[i + 3] = Math.round(data[i + 3] * 0.6);
  }
  grayIcons[size] = image;
  return image;
}

/** مضيف التبويب: ما أبلغ به السكربت، أو من رابطه إن سمح المتصفح. */
function hostOf(tab) {
  if (!tab || tab.id === undefined) return "";
  if (hostsByTab.has(tab.id)) return hostsByTab.get(tab.id);
  try {
    return tab.url ? new URL(tab.url).hostname : "";
  } catch {
    return "";
  }
}

async function activeHost() {
  try {
    const [tab] = await api.tabs.query({ active: true, lastFocusedWindow: true });
    return hostOf(tab);
  } catch {
    return "";
  }
}

/** رمادي = إيقاف عام، أو هذا الموقع مخفي؛ وإلا فالأيقونة الملوّنة العادية. */
async function paintIcon() {
  const host = await activeHost();
  const gray = off || (!!host && hiddenSites.includes(host));
  try {
    if (gray) {
      const [i16, i32] = await Promise.all([grayIcon(16), grayIcon(32)]);
      await api.action.setIcon({ imageData: { 16: i16, 32: i32 } });
    } else {
      await api.action.setIcon({
        path: { 16: "icons/16.png", 32: "icons/32.png", 48: "icons/48.png", 128: "icons/128.png" },
      });
    }
    await api.action.setTitle({
      title: off ? "DownUltra — stopped" : gray ? `DownUltra — ${host} (hidden)` : "DownUltra",
    });
  } catch {
    /* متصفح بلا action: يبقى الشكل الافتراضي */
  }
}

async function readState() {
  try {
    const value = await new Promise((resolve) => {
      const ret = api.storage.local.get([OFF_KEY, HIDE_KEY], (v) => resolve(v || {}));
      if (ret && typeof ret.then === "function") ret.then((v) => resolve(v || {})).catch(() => resolve({}));
    });
    off = !!value[OFF_KEY];
    hiddenSites = Array.isArray(value[HIDE_KEY]) ? value[HIDE_KEY].filter((s) => typeof s === "string") : [];
  } catch {
    /* بلا إذن storage: تبقى الأيقونة ملوّنة */
  }
}

/* زر الأيقونة: لا نافذة popup — نطلب من السكربت في التبويب إظهار القائمة
   المرسومة بثيم البرنامج (أو إغلاقها إن كانت مفتوحة). */
api.action?.onClicked.addListener((tab) => {
  if (!tab || tab.id === undefined) return;
  try {
    const ret = api.tabs.sendMessage(tab.id, { du: "menu" }, { frameId: 0 }, () => void api.runtime.lastError);
    if (ret && typeof ret.then === "function") ret.catch(() => {});
  } catch {
    /* صفحة داخلية (chrome://) بلا سكربت: لا قائمة */
  }
});

try {
  api.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes[OFF_KEY]) off = !!changes[OFF_KEY].newValue;
    if (changes[HIDE_KEY]) {
      const next = changes[HIDE_KEY].newValue;
      hiddenSites = Array.isArray(next) ? next.filter((s) => typeof s === "string") : [];
    }
    if (changes[OFF_KEY] || changes[HIDE_KEY]) void paintIcon();
  });
} catch {
  /* بلا storage.onChanged */
}

/* كل تبويب يبلّغ بمضيفه، فتُلوَّن الأيقونة حسب الموقع المعروض الآن. */
api.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.du !== "site") return undefined;
  const id = sender && sender.tab ? sender.tab.id : undefined;
  if (id === undefined) return undefined;
  hostsByTab.set(id, String(msg.host || ""));
  void paintIcon();
  return undefined;
});

api.tabs?.onActivated.addListener(() => void paintIcon());
api.tabs?.onUpdated.addListener((_id, info) => {
  if (info && (info.status === "complete" || info.url)) void paintIcon();
});
api.tabs?.onRemoved.addListener((id) => hostsByTab.delete(id));

async function boot() {
  await readState();
  void paintIcon();
}

api.runtime.onInstalled?.addListener(() => {
  ping();
  void boot();
});
api.runtime.onStartup?.addListener(() => {
  ping();
  void boot();
});
void boot();
ping();
