/**
 * DownUltra — نصوص بطاقة إضافة المتصفح (عربي/إنجليزي).
 * ملف مستقل بحدود الأسطر (AGENTS.md §3): i18n.ts يبقى تحت 500 سطر.
 */
export const EXT_EN: Record<string, string> = {
  "settings.ext.title": "Browser extension",
  "settings.ext.sub": "a download badge on the video you are watching",
  "settings.ext.none": "No supported browser detected",
  "settings.ext.reveal": "open extension folder",
  "settings.ext.copypath": "copy the folder path",
  "settings.ext.copied": "Folder path copied — paste it in “Load unpacked”.",
  "settings.ext.open": "open the extension page",
  "settings.ext.connected": "connected",
  "settings.ext.offline": "not connected",
  "settings.ext.rowOn": "connected",
  "settings.ext.rowOff": "not connected",
  "settings.ext.link": "connect the extension",
  "settings.ext.relink": "connected — view the steps",
  "settings.ext.busy": "opening…",
  "settings.ext.note":
    "Press the badge on the playing video to slide down the real qualities; “Start download” opens the download window in DownUltra with the name and path.",
  "settings.ext.dlgOk": "Open browser",
  "settings.ext.dlgCancel": "Close",
  "settings.ext.dlgAuto":
    "It opens now and loads the extension by itself — you change no browser setting. If the badge does not appear, open the extensions page, press “Load unpacked” and paste the path below.",
  "settings.ext.dlgManual":
    "no longer loads extensions from the command line, so after your approval it opens on its extensions page and you finish these three steps:",
  "settings.ext.step1": "1. Turn on “Developer mode” (top-right of the page).",
  "settings.ext.step2": "2. Press “Load unpacked” and paste the folder path (it is copied for you).",
  "settings.ext.step3": "3. On the DownUltra card press “Pin” so the badge stays in the toolbar.",
  "settings.ext.pathLabel": "Extension folder:",
  "settings.ext.dlgFooter": "No other browser setting is changed.",
  "settings.ext.done": "Extension loaded in the browser you chose.",
  "settings.ext.manual": "Browser opened — finish the steps on its extensions page.",
  "settings.ext.failed": "Could not install the extension",
  "settings.ext.copyfail": "Copy the folder path shown above.",
};

export const EXT_AR: Record<string, string> = {
  "settings.ext.title": "إضافة المتصفح",
  "settings.ext.sub": "شارة تحميل على الفيديو الذي تشاهده",
  "settings.ext.none": "لم يُعثر على متصفح مدعوم",
  "settings.ext.reveal": "فتح مجلد الإضافة",
  "settings.ext.copypath": "نسخ مسار المجلد",
  "settings.ext.copied": "نُسخ مسار المجلد — الصقه في «تحميل غير مضغوط».",
  "settings.ext.open": "فتح صفحة الإضافة",
  "settings.ext.connected": "متصلّة",
  "settings.ext.offline": "غير متصلة",
  "settings.ext.rowOn": "مربوط",
  "settings.ext.rowOff": "غير مربوط",
  "settings.ext.link": "ربط الإضافة",
  "settings.ext.relink": "مربوط — عرض التعليمات",
  "settings.ext.busy": "جارٍ الفتح…",
  "settings.ext.note":
    "اضغط الشارة التي تظهر على الفيديو المشغّل فتنزل الجودات الحقيقية، و«بدء التحميل» يفتح نافذة التحميل في DownUltra مع الاسم والمسار.",
  "settings.ext.dlgOk": "افتح المتصفح",
  "settings.ext.dlgCancel": "إغلاق",
  "settings.ext.dlgAuto":
    "سيُفتح الآن ويحمّل الإضافة بنفسه — دون أن تغيّر أي إعداد في المتصفح. إن لم تظهر الشارة، افتح صفحة الإضافات واضغط «تحميل غير مضغوط» والصق المسار أدناه.",
  "settings.ext.dlgManual":
    "لم يعد يقبل تحميل الإضافة من سطر الأوامر، لذا بعد موافقتك يُفتح على صفحة الإضافات وتُكمل الخطوات الثلاث:",
  "settings.ext.step1": "١. فعّل «وضع المطوّر» أعلى يمين الصفحة.",
  "settings.ext.step2": "٢. اضغط «تحميل غير مضغوط» والصق مسار المجلد (سيُنسخ تلقائياً).",
  "settings.ext.step3": "٣. من بطاقة DownUltra اضغط «تثبيت/Pin» لتبقى الشارة في شريط المتصفح.",
  "settings.ext.pathLabel": "مجلد الإضافة:",
  "settings.ext.dlgFooter": "لا يُغيّر أي إعداد آخر في المتصفح.",
  "settings.ext.done": "حُمّلت الإضافة في المتصفح الذي اخترته.",
  "settings.ext.manual": "فُتح المتصفح — أكمل الخطوات في صفحة إضافاته.",
  "settings.ext.failed": "تعذّر تثبيت الإضافة",
  "settings.ext.copyfail": "انسخ مسار المجلد الظاهر أعلاه.",
};
