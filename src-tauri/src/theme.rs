//! قوائم ويندوز الأصلية داكنة دائماً + هوية واحدة للعملية في شريط المهام.
//!
//! ١) **قائمة السشبة (النقر الأيمن) فاتحة على جهاز ثيمه فاتح**: tao يضبط
//!    `SetPreferredAppMode(AllowDark)` عند إنشاء حلقة الأحداث، أي «اسمح
//!    بالداكن» فيتبع **ثيم ويندوز** لا ثيم البرنامج — فتظهر قائمة فاتحة فوق
//!    واجهة داكنة (شكوى المالك 2026-11-28). هنا نفرض `ForceDark` للعملية
//!    بعد إنشاء الحلقة، ثم `FlushMenuThemes` كي تُعاد تلوين القوائم المبنية
//!    (قائمة السشبة تُبنى في `setup`). وندوز 17763+ فقط، وبلا أثر فيما دونه.
//!
//! ٢) **هوية شريط المهام**: `SetCurrentProcessExplicitAppUserModelID` بنفس
//!    القيمة التي يكتبها مثبّت NSIS في الاختصارات (`BUNDLEID` =
//!    `com.drikon.downultra`) فتُجمَّع كل نوافذ البرنامج تحت زرّ واحد. تُستدعى
//!    قبل بناء أي نافذة، وإلا تجاهلها النظام.
//!
//! `uxtheme.dll` لا يُصدّر هاتين الدالتين بالاسم: ترتيبان غير موثّقين
//! (135 = SetPreferredAppMode · 136 = FlushMenuThemes) — وهو نفس ما يفعله tao.

#[cfg(windows)]
use std::ffi::c_void;

/// معرّف التطبيق (مطابق لـ`identifier` في `tauri.conf.json`).
const APP_ID: &str = "com.drikon.downultra";

#[cfg(windows)]
#[link(name = "kernel32")]
extern "system" {
    fn LoadLibraryW(name: *const u16) -> *mut c_void;
    fn GetProcAddress(module: *mut c_void, name: *const u8) -> *mut c_void;
}

#[cfg(windows)]
#[link(name = "shell32")]
extern "system" {
    fn SetCurrentProcessExplicitAppUserModelID(id: *const u16) -> i32;
}

#[cfg(windows)]
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// وحدة `uxtheme.dll` في العملية (مُحمَّلة أصلاً من tao).
#[cfg(windows)]
fn uxtheme() -> *mut c_void {
    static mut MODULE: *mut c_void = std::ptr::null_mut();
    // خيط واحد (خيط الإقلاع) يستدعيها؛ التخزين يتفادى تكرار LoadLibrary
    unsafe {
        if MODULE.is_null() {
            let name = wide("uxtheme.dll");
            MODULE = LoadLibraryW(name.as_ptr());
        }
        MODULE
    }
}

#[cfg(windows)]
fn proc_at(module: *mut c_void, ordinal: usize) -> *mut c_void {
    unsafe { GetProcAddress(module, ordinal as *const u8) }
}

/// يفرض الوضع الداكن للعملية (قوائم السشبة والنقر الأيمن وأشرطة التمرير).
#[cfg(windows)]
pub fn dark_menus() {
    let module = uxtheme();
    if module.is_null() {
        return;
    }
    let at = proc_at(module, 135);
    if at.is_null() {
        return;
    }
    // PreferredAppMode: 0 Default · 1 AllowDark · 2 ForceDark · 3 ForceLight
    let set: unsafe extern "system" fn(i32) -> i32 = unsafe { std::mem::transmute(at) };
    unsafe {
        set(2);
    }
}

/// إعادة تلوين القوائم المبنية قبل فرض الوضع (تُستدعى بعد `tray::init`).
#[cfg(windows)]
pub fn flush_menus() {
    let module = uxtheme();
    if module.is_null() {
        return;
    }
    let at = proc_at(module, 136);
    if at.is_null() {
        return;
    }
    let flush: unsafe extern "system" fn() = unsafe { std::mem::transmute(at) };
    unsafe {
        flush();
    }
}

/// هوية العملية في شريط المهام/مدير المهام — قبل أي نافذة.
#[cfg(windows)]
pub fn app_identity() {
    let id = wide(APP_ID);
    unsafe {
        SetCurrentProcessExplicitAppUserModelID(id.as_ptr());
    }
}

// ── خارج ويندوز: لا شيء (يبقى البناء قابلاً للنقل) ─────────────────────────
#[cfg(not(windows))]
pub fn dark_menus() {}

#[cfg(not(windows))]
pub fn flush_menus() {}

#[cfg(not(windows))]
pub fn app_identity() {}
