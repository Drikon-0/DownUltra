//! وسائط WebView2 المشتركة لكل نوافذ البرنامج (ويندوز).
//!
//! `--enable-unsafe-swiftshader`: يسمح بـWebGL برمجياً حين لا يتوفّر تسريع
//! عتادي، فيعمل مكعّب النيون على الأجهزة/الجلسات التي تُحجب فيها WebGL
//! (كان زر «المكعّب» لا يُغيّر شيئاً فيبدو ميتاً — شكوى المالك 2026-11-28).
//! و`--disable-features=…` هي وسائط wry الافتراضية: كتابة الوسائط تُلغي
//! الافتراضي كاملاً، فتُكرَّر هنا صراحةً.
//!
//! `--autoplay-policy=no-user-gesture-required`: نافذة الإشعار (`notif-N`) لا
//! تتلقّى أي نقرة من المستخدم، فكان WebView2 يُبقي `AudioContext` معلّقاً
//! وتبقى بطاقة الاكتمال صامتة (شكوى المالك 2026-12-29). الوسيط يسمح بالصوت
//! بلا إيماءة مستخدم، ويجب أن يطابق نصَّ `additionalBrowserArgs` في
//! `tauri.conf.json` حرفياً.
//!
//! ⚠️ كل نافذة تستخدم النص نفسه: وسائط مختلفة تعني نسخة WebView2 مختلفة
//! (وقاعدة wry تفرض عندها مجلد بيانات مختلفاً)، فتضيع مشاركة `localStorage`.
pub const BROWSER_ARGS: &str = "--enable-unsafe-swiftshader --autoplay-policy=no-user-gesture-required --disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection";
