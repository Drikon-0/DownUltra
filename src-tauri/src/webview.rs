//! وسائط WebView2 المشتركة لكل نوافذ البرنامج (ويندوز).
//!
//! `--enable-unsafe-swiftshader`: يسمح بـWebGL برمجياً حين لا يتوفّر تسريع
//! عتادي، فيعمل مكعّب النيون على الأجهزة/الجلسات التي تُحجب فيها WebGL
//! (كان زر «المكعّب» لا يُغيّر شيئاً فيبدو ميتاً — شكوى المالك 2026-11-28).
//! و`--disable-features=…` هي وسائط wry الافتراضية: كتابة الوسائط تُلغي
//! الافتراضي كاملاً، فتُكرَّر هنا صراحةً.
//!
//! ⚠️ كل نافذة تستخدم النص نفسه: وسائط مختلفة تعني نسخة WebView2 مختلفة
//! (وقاعدة wry تفرض عندها مجلد بيانات مختلفاً)، فتضيع مشاركة `localStorage`.
pub const BROWSER_ARGS: &str =
    "--enable-unsafe-swiftshader --disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection";
