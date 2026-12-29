//! نافذة الاختيار (`picker`): بناؤها وإبرازها وتسليم طلب اللصق أو الإضافة.
//! ⚠️ نُقلت من `download.rs` لحفظ حدّ الأسطر (AGENTS.md §3) بلا تغيير سلوك،
//! وأُضيف إبرازها: كانت تُبنى خلف المتصفح فلا تنبثق أمام المالك.

use super::download::theme_background;
use serde_json::{json, Value};
use std::sync::{LazyLock, Mutex};
use tauri::{Emitter, Manager};

// ── نافذة الاختيار (تُفتح فور اللصق: خيارات + معاينة حية) ────────

/// مسمّي نافذة الاختيار — واحدة فقط تكفي (اللصق التالي يحدّثها بحدث).
pub(crate) const PICKER_LABEL: &str = "picker";

/// طلب الاختيار المحفوظ حتى تستلمه النافذة عند الإقلاع (أو بعد البثّ).
static PICK: LazyLock<Mutex<Option<Value>>> = LazyLock::new(|| Mutex::new(None));

/// إبراز نافذة أمام كل البرامج: قد يكون المتصفح هو الواجهة النشطة حين يضغط
/// المالك «بدء التحميل» في الإضافة، وويندوز يمنع نافذة عملية في الخلفية من سرقة
/// التركيز — فتُرفع طبقةً لحظة واحدة ثم تعود لطبقتها (طلب 2026-11-27: النافذة
/// تُفتح لكنها لا تنبثق أمامه). يعمل النظام كذلك للصق العادي بلا فرق.
pub(crate) fn raise_window(w: &tauri::WebviewWindow) {
    let was_top = w.is_always_on_top().unwrap_or(false);
    let _ = w.show();
    let _ = w.unminimize();
    let _ = w.set_always_on_top(true);
    let _ = w.set_focus();
    let win = w.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(600));
        let _ = win.set_always_on_top(was_top);
    });
}

/// فتح نافذة الاختيار (خيط منفصل — نفس سبب النافذة البيضاء أعلاه)، ثم
/// إبرازها فعلياً: بلا `show/focus` كانت تُبنى خلف المتصفح فلا يراها المالك.
fn open_picker_window(app: &tauri::AppHandle) {
    let handle = app.clone();
    std::thread::spawn(move || {
        let built = tauri::WebviewWindowBuilder::new(
            &handle,
            PICKER_LABEL,
            tauri::WebviewUrl::App("/".into()),
        )
        .title("DownUltra")
        .inner_size(940.0, 680.0)
        .min_inner_size(720.0, 520.0)
        .resizable(true)
        .center()
        .focused(true)
        // بار النظام داكن مثل بقية الواجهة (شكوى المالك 2026-11-28)
        .theme(Some(tauri::Theme::Dark))
        .additional_browser_args(crate::webview::BROWSER_ARGS)
        .background_color(theme_background())
        .build();
        match built {
            Ok(w) => raise_window(&w),
            // بناء فاشل: إن سبقنا خيط آخر بالمسمّى ذاته نُبرز الموجود
            Err(e) => match handle.get_webview_window(PICKER_LABEL) {
                Some(w) => raise_window(&w),
                None => eprintln!("[downultra] picker window failed: {e}"),
            },
        }
    });
}

/// فتح/تحديث نافذة الاختيار: يحفظ الطلب ثم يفتح النافذة أو يبثّها لحاضرتها.
/// `game` اختياري: بطاقة لعبة Steam (تظهر في رأس النافذة) — الوسيط الوحيد بين
/// نطاق `steam_*` ونافذة الاختيار، فلا يعتمد نطاق على نطاق.
#[tauri::command]
pub fn download_picker(
    app: tauri::AppHandle,
    url: String,
    meta: Value,
    game: Option<Value>,
) -> bool {
    deliver_pick(&app, json!({ "url": url, "meta": meta, "game": game }));
    true
}

/// تسليم طلب اختيار جاهز (المسار المشترك مع جسر إضافة المتصفح): يُخزَّن
/// للاستلام عند الإقلاع ويُبثّ لنافذة حاضرة أو يفتحها.
pub(crate) fn deliver_pick(app: &tauri::AppHandle, payload: Value) {
    if let Ok(mut g) = PICK.lock() {
        *g = Some(payload.clone());
    }
    if let Some(w) = app.get_webview_window(PICKER_LABEL) {
        // النافذة حاضرة: بثّ مباشر (إن كانت لا تزال تُحمَّل يبقى الطلب في PICK)
        let _ = w.emit("picker://load", payload);
        // قد تكون مخفية أو خلف متصفح المالك: تُستعاد وتُبرز أمام كل البرامج
        raise_window(&w);
    } else {
        open_picker_window(app);
    }
}

/// استلام الطلب المخزّن — تستدعيه نافذة الاختيار عند الإقلاع وبعد كل بثّ.
#[tauri::command]
pub fn download_picker_take() -> Option<Value> {
    PICK.lock().ok().and_then(|mut g| g.take())
}

/// إغلاق نافذة الاختيار (زر «إغلاق» داخلها).
#[tauri::command]
pub fn download_picker_close(app: tauri::AppHandle) -> bool {
    match app.get_webview_window(PICKER_LABEL) {
        Some(w) => w.close().is_ok(),
        None => false,
    }
}
