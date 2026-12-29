/**
 * DownUltra — نظام أيقونات مرسوم (SVG داخلي، ضربة واحدة 1.75)
 * ⚠️ مكوّن مشترك: أي شاشة تحتاج أيقونة تستوردها من هنا.
 * لا تستخدم إيموجي أو رموز Unicode مكان الأيقونات (قاعدة craft-floor).
 */

const stroke = `fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"`;

export const icons = {
  // أيقونات شريط التبويبات من Lucide (lucide.dev — ISC): المسارات كما هي،
  // والضربة الموحدة من `stroke` أعلاه (طلب المالك 2026-11-10).
  home: `<svg viewBox="0 0 24 24" ${stroke}><path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>`,

  playlist: `<svg viewBox="0 0 24 24" ${stroke}><path d="M21 5H3"/><path d="M10 12H3"/><path d="M10 19H3"/><path d="M15 12.003a1 1 0 0 1 1.517-.859l4.997 2.997a1 1 0 0 1 0 1.718l-4.997 2.997a1 1 0 0 1-1.517-.86z"/></svg>`,

  compressor: `<svg viewBox="0 0 24 24" ${stroke}><path d="m14 10 7-7"/><path d="M20 10h-6V4"/><path d="m3 21 7-7"/><path d="M4 14h6v6"/></svg>`,

  history: `<svg viewBox="0 0 24 24" ${stroke}><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/></svg>`,

  settings: `<svg viewBox="0 0 24 24" ${stroke}><path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"/><circle cx="12" cy="12" r="3"/></svg>`,

  // لوح الطابور (Lucide): حذف المنتهيات · نافذة الوظيفة · حذف وظيفة
  trash: `<svg viewBox="0 0 24 24" ${stroke}><path d="M10 11v6"/><path d="M14 11v6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>`,

  appWindow: `<svg viewBox="0 0 24 24" ${stroke}><rect x="2" y="4" width="20" height="16" rx="2"/><path d="M10 4v4"/><path d="M2 8h20"/><path d="M6 4v4"/></svg>`,

  xMark: `<svg viewBox="0 0 24 24" ${stroke}><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>`,

  globe: `<svg viewBox="0 0 24 24" ${stroke}><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17"/><path d="M12 3.5c2.2 2.3 3.3 5.1 3.3 8.5s-1.1 6.2-3.3 8.5c-2.2-2.3-3.3-5.1-3.3-8.5S9.8 5.8 12 3.5Z"/></svg>`,

  // أزرار الأوامر كلها Lucide (طلب المالك 2026-11-10) — بلا نصوص، والتسمية في title
  download: `<svg viewBox="0 0 24 24" ${stroke}><path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/></svg>`,

  paste: `<svg viewBox="0 0 24 24" ${stroke}><rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/></svg>`,

  folder: `<svg viewBox="0 0 24 24" ${stroke}><path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/></svg>`,

  /** Lucide link: ربط الإضافة — زرّ الربط وحالة «مربوط» في الإعدادات. */
  link: `<svg viewBox="0 0 24 24" ${stroke}><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>`,

  save: `<svg viewBox="0 0 24 24" ${stroke}><path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7"/><path d="M7 3v4a1 1 0 0 0 1 1h7"/></svg>`,

  reset: `<svg viewBox="0 0 24 24" ${stroke}><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>`,

  /** Lucide rotate-cw — إعادة التحميل من جديد. */
  redo: `<svg viewBox="0 0 24 24" ${stroke}><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>`,

  /** Lucide copy — نسخ الرابط إلى الحافظة. */
  copy: `<svg viewBox="0 0 24 24" ${stroke}><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>`,

  gauge: `<svg viewBox="0 0 24 24" ${stroke}><path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/></svg>`,

  bell: `<svg viewBox="0 0 24 24" ${stroke}><path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/></svg>`,

  check: `<svg viewBox="0 0 24 24" ${stroke}><path d="M20 6 9 17l-5-5"/></svg>`,

  scissors: `<svg viewBox="0 0 24 24" ${stroke}><circle cx="6" cy="6" r="2.6"/><circle cx="6" cy="18" r="2.6"/><path d="M20 4 8.3 15.7M14.3 14.3 20 20M8.3 8.3 12 12"/></svg>`,

  /** مثلث مقلوب: زر الإخفاء إلى السشبة (بدل زر نصّي — طلب المالك). */
  trayDown: `<svg viewBox="0 0 24 24" ${stroke}><path d="M4.5 7h15l-7.5 9.5z"/></svg>`,

  threads: `<svg viewBox="0 0 24 24" ${stroke}><path d="M4 8.5h11M12 5.5l3 3-3 3M4 15.5h11M12 12.5l3 3-3 3"/></svg>`,

  play: `<svg viewBox="0 0 24 24" ${stroke}><path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"/></svg>`,

  sliders: `<svg viewBox="0 0 24 24" ${stroke}><path d="M4 7.5h16M4 12h16M4 16.5h16"/><circle cx="9" cy="7.5" r="2.2"/><circle cx="15.5" cy="12" r="2.2"/><circle cx="7.5" cy="16.5" r="2.2"/></svg>`,

  plus: `<svg viewBox="0 0 24 24" ${stroke}><path d="M12 5v14M5 12h14"/></svg>`,

  film: `<svg viewBox="0 0 24 24" ${stroke}><rect x="3.5" y="5.5" width="17" height="13" rx="2"/><path d="M8 5.5v13M16 5.5v13M3.5 12h17"/></svg>`,

  arrowRight: `<svg viewBox="0 0 24 24" ${stroke}><path d="M4.5 12h15"/><path d="m13 5.5 6.5 6.5-6.5 6.5"/></svg>`,

  /* تنقّل صفحات قائمة المقاطع (طلب المالك 2026-11-06). */
  chevronLeft: `<svg viewBox="0 0 24 24" ${stroke}><path d="m14.5 5.5-6.5 6.5 6.5 6.5"/></svg>`,

  chevronRight: `<svg viewBox="0 0 24 24" ${stroke}><path d="m9.5 5.5 6.5 6.5-6.5 6.5"/></svg>`,

  /* تحديد الكل (نمط صندوق ترويسة الجدول): ممتلئ = الكل محدّد، شرطة = بعضه،
     فارغ = لا شيء — زر واحد بحالة تتبع التحديد (طلب المالك 2026-11-01). */
  checkSquare: `<svg viewBox="0 0 24 24" ${stroke}><rect width="18" height="18" x="3" y="3" rx="2"/><path d="m9 12 2 2 4-4"/></svg>`,

  halfSquare: `<svg viewBox="0 0 24 24" ${stroke}><rect x="4.5" y="4.5" width="15" height="15" rx="3"/><path d="M9 12h6"/></svg>`,

  emptySquare: `<svg viewBox="0 0 24 24" ${stroke}><rect x="4.5" y="4.5" width="15" height="15" rx="3"/></svg>`,

  /* الصوت: مؤشّر رفع/خفض الصوت في نافذة الاختيار (طلب المالك 2026-11-02). */
  volume: `<svg viewBox="0 0 24 24" ${stroke}><path d="M4 9.5h3L11.5 6v12L7 14.5H4z"/><path d="M15 9.4a3.6 3.6 0 0 1 0 5.2"/><path d="M17.6 6.9a7.2 7.2 0 0 1 0 10.2"/></svg>`,

  volumeMute: `<svg viewBox="0 0 24 24" ${stroke}><path d="M4 9.5h3L11.5 6v12L7 14.5H4z"/><path d="m15.5 9.5 5 5M20.5 9.5l-5 5"/></svg>`,
  /* أزرار شريط النافذة المخصّص (تصغير/تكبير/غلق) — نافذة التحميل بلا إطار نظام. */
  winMin: `<svg viewBox="0 0 24 24" ${stroke}><path d="M5 12h14"/></svg>`,

  winMax: `<svg viewBox="0 0 24 24" ${stroke}><rect x="5.5" y="5.5" width="13" height="13" rx="1.5"/></svg>`,

  /** Lucide (ISC) — pause: شريطا إيقاف. */
  pause: `<svg viewBox="0 0 24 24" ${stroke}><rect x="14" y="4" width="4" height="16" rx="1"/><rect x="6" y="4" width="4" height="16" rx="1"/></svg>`,

  /** Lucide (ISC) — x: إلغاء المهمة. */
  cancelX: `<svg viewBox="0 0 24 24" ${stroke}><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>`,

  winClose: `<svg viewBox="0 0 24 24" ${stroke}><path d="m6 6 12 12M18 6 6 18"/></svg>`,

  // ── مشغّل البلاي ليست (Lucide — ISC) ──
  /** Lucide skip-back: رجوع للمقطع السابق. */
  skipBack: `<svg viewBox="0 0 24 24" ${stroke}><path d="M19 20 9 12l10-8z"/><path d="M5 19V5"/></svg>`,

  /** Lucide skip-forward: المقطع التالي. */
  skipForward: `<svg viewBox="0 0 24 24" ${stroke}><path d="M5 4l10 8-10 8z"/><path d="M19 5v14"/></svg>`,

  /** Lucide rotate-ccw + ‎10‎: رجوع عشر ثوانٍ. */
  rewind10: `<svg viewBox="0 0 24 24" ${stroke}><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><text x="12" y="15.6" text-anchor="middle" font-size="6.4" font-weight="700" fill="currentColor" stroke="none">10</text></svg>`,

  /** Lucide rotate-cw + ‎10‎: تقدّم عشر ثوانٍ. */
  forward10: `<svg viewBox="0 0 24 24" ${stroke}><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><text x="12" y="15.6" text-anchor="middle" font-size="6.4" font-weight="700" fill="currentColor" stroke="none">10</text></svg>`,

  /** Lucide shuffle: ترتيب عشوائي. */
  shuffle: `<svg viewBox="0 0 24 24" ${stroke}><path d="m18 14 4 4-4 4"/><path d="m18 2 4 4-4 4"/><path d="M2 18h1.973a4 4 0 0 0 3.3-1.7l5.454-8.6a4 4 0 0 1 3.3-1.7H22"/><path d="M2 6h1.972a4 4 0 0 1 3.6 2.2"/><path d="M22 18h-6.041a4 4 0 0 1-3.3-1.8l-.359-.45"/></svg>`,

  /** Lucide repeat: تكرار القائمة. */
  repeat: `<svg viewBox="0 0 24 24" ${stroke}><path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>`,

  /** Lucide repeat-1: تكرار مقطع واحد. */
  repeatOne: `<svg viewBox="0 0 24 24" ${stroke}><path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/><path d="M11 10h1v4"/></svg>`,

  /** Lucide grip-vertical: مقبض سحب البطاقة. */
  grip: `<svg viewBox="0 0 24 24" ${stroke}><circle cx="9" cy="5" r="1.2" fill="currentColor" stroke="none"/><circle cx="9" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="9" cy="19" r="1.2" fill="currentColor" stroke="none"/><circle cx="15" cy="5" r="1.2" fill="currentColor" stroke="none"/><circle cx="15" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="15" cy="19" r="1.2" fill="currentColor" stroke="none"/></svg>`,

  /** Lucide music: غلاف بديل للمقاطع الصوتية. */
  music: `<svg viewBox="0 0 24 24" ${stroke}><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`,

  /** Lucide chevron-down: طيّ نافذة الفيديو. */
  chevronDown: `<svg viewBox="0 0 24 24" ${stroke}><path d="m6 9 6 6 6-6"/></svg>`,
  /** Lucide minus: تصغير المشغّل إلى السشبة (جنب الساعة) — شرطة لا سهم تحميل. */
  minimize: `<svg viewBox="0 0 24 24" ${stroke}><path d="M5 12h14"/></svg>`,

  /** Lucide maximize-2: ملء الشاشة بالفيديو. */
  expand: `<svg viewBox="0 0 24 24" ${stroke}><path d="M15 3h6v6"/><path d="M9 21H3v-6"/><path d="m21 3-7 7"/><path d="m3 21 7-7"/></svg>`,

  /** Lucide minimize-2: خروج من ملء الشاشة. */
  compress: `<svg viewBox="0 0 24 24" ${stroke}><path d="M4 14h6v6"/><path d="M20 10h-6V4"/><path d="m14 10 7-7"/><path d="m3 21 7-7"/></svg>`,

  /** Lucide lock: قفل موضع نافذة المشغّل. */
  lock: `<svg viewBox="0 0 24 24" ${stroke}><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`,

  /** Lucide lock-open: إلغاء قفل الموضع. */
  unlock: `<svg viewBox="0 0 24 24" ${stroke}><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>`,

  /** Lucide cast: «المسرح فقط» — نافذة يلتقطها برنامج التسجيل وحدها. */
  cast: `<svg viewBox="0 0 24 24" ${stroke}><path d="M2 8V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6"/><path d="M2 12a9 9 0 0 1 8 8"/><path d="M2 16a5 5 0 0 1 4 4"/><path d="M2 20h.01"/></svg>`,

  /** Lucide pin: طبقة النافذة (فوق كل البرامج). */
  pin: `<svg viewBox="0 0 24 24" ${stroke}><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1z"/></svg>`,

  /** Lucide move-diagonal: مقبض ريسايز البطاقة. */
  resize: `<svg viewBox="0 0 24 24" ${stroke}><path d="M11 19H5v-6"/><path d="M13 5h6v6"/><path d="M19 5 5 19"/></svg>`,
} as const;

export type IconName = keyof typeof icons;
