//! إشعار اكتمال التحميل — نافذة شفافة بلا إطار في زاوية الشاشة، مثل النسخة
//! القديمة لكن بثيم DownUltra الحالي (طلب المالك 2026-11-06).
//! ⚠️ ترجمة رقيقة: لا منطق ميزة هنا — البطاقة والصوت في `views/notify`.
//! كل إشعار نافذة مستقلة (`notif-N`) كي تتكدّس عدة اكتمالات وتُغلق كل واحدة بـ×.

use crate::commands::settings::settings_path;
use crate::core::settings::Settings;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};
use tauri::{Emitter, Manager};

/// مسمّى النوافذ + مقاسات البطاقة (مطابقة لتخطيط `notify.css`).
const PREFIX: &str = "notif-";
const NOTIF_W: f64 = 348.0;
const NOTIF_H: f64 = 76.0;
const NOTIF_GAP: f64 = 8.0;
const MARGIN: f64 = 18.0;
const MAX_NOTIFS: usize = 5;

static SEQ: AtomicU64 = AtomicU64::new(1);

/// ترتيب البطاقات (الأقدم أولاً) — يُحجز **وقت الطلب** لا وقت بناء النافذة.
/// البناء يجري في خيط منفصل، فحساب الموضع بعدد النوافذ الموجودة كان يعطي إشعارين
/// متتاليين البطاقة نفسها فيتراكمان فوق بعضهما (شكوى المالك 2026-11-07).
static ORDER: LazyLock<Mutex<Vec<String>>> = LazyLock::new(|| Mutex::new(Vec::new()));

/// يحجز بطاقة في نهاية الترتيب: موضعها + أقدم بطاقة تُزاح إن تجاوزنا السقف.
fn place(order: &mut Vec<String>, label: &str, max: usize) -> (usize, Option<String>) {
    order.push(label.to_string());
    let evicted = if order.len() > max {
        Some(order.remove(0))
    } else {
        None
    };
    (order.len() - 1, evicted)
}

/// حجز فعلي (مقفل) يعيد موضع البطاقة والبند المُزاح إن وجد.
fn claim(label: &str) -> (usize, Option<String>) {
    let mut order = ORDER.lock().unwrap_or_else(|e| e.into_inner());
    place(&mut order, label, MAX_NOTIFS)
}

/// تحرير بطاقة أُغلقت أو فشل بناؤها فيصعد ما فوقها بلا فراغ.
fn release(label: &str) {
    let mut order = ORDER.lock().unwrap_or_else(|e| e.into_inner());
    order.retain(|l| l != label);
    drop(order);
    if let Ok(mut p) = PENDING.lock() {
        p.remove(label);
    }
}

/// الطلب المعلّق لكل نافذة: النافذة تُبنى ثم تطلبه عند الإقلاع (لا يضيع حدث
/// يُبثّ قبل تحميل الصفحة — نفس نمط `download_picker_take`).
static PENDING: LazyLock<Mutex<HashMap<String, Value>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

/// موضع البطاقة رقم `index` (0 = الأسفل) في زاوية الشاشة الأساسية.
/// يُحسب **بالبكسل الفيزيائي** من `work_area` نفسها (أصلها + مقاسها) كي لا تنزلق
/// البطاقة خارج الشاشة على الشاشات المكبَّرة (DPI ≠ 100%).
fn slot_position(app: &tauri::AppHandle, index: usize) -> (i32, i32) {
    let (ox, oy, w, h, scale) = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| {
            let a = m.work_area();
            (
                a.position.x,
                a.position.y,
                a.size.width as i32,
                a.size.height as i32,
                m.scale_factor(),
            )
        })
        .unwrap_or((0, 0, 1280, 720, 1.0));
    let win_w = (NOTIF_W * scale).round() as i32;
    let win_h = (NOTIF_H * scale).round() as i32;
    let gap = (NOTIF_GAP * scale).round() as i32;
    let margin = (MARGIN * scale).round() as i32;
    let x = ox + w - win_w - margin;
    let y = oy + h - margin - (win_h + gap) * (index as i32 + 1) + gap;
    (x, y)
}

/// إعادة رصف البطاقات بعد إغلاق واحدة: تمرّ على ترتيب الحجز (بما فيه النوافذ
/// التي ما زالت تُبنى) فيبقى كل موضع محجوزاً ولا تتراكب بطاقتان أبداً.
fn reposition(app: &tauri::AppHandle) {
    let labels = ORDER
        .lock()
        .map(|o| o.clone())
        .unwrap_or_else(|e| e.into_inner().clone());
    for (i, label) in labels.iter().enumerate() {
        if let Some(win) = app.get_webview_window(label) {
            let (x, y) = slot_position(app, i);
            let _ = win.set_position(tauri::PhysicalPosition::new(x, y));
        }
    }
}

/// إظهار إشعار اكتمال — تُستدعى من `finish()` في الطابور بعد النجاح.
/// تُحترم الإعدادات: إشعارات مُطفأة ⇒ لا نافذة إطلاقاً (بلا عمل صامت).
pub fn show_done(app: &tauri::AppHandle, path: &str, title: Option<&str>, thumb: Option<&str>) {
    let s = Settings::load(&settings_path()).unwrap_or_default();
    if !s.notify_enabled {
        return;
    }
    let label = format!("{PREFIX}{}", SEQ.fetch_add(1, Ordering::Relaxed));
    // البطاقة تُحجز الآن (قبل البناء) وسقف البطاقات يُطبَّق على الأقدم
    let (index, evicted) = claim(&label);
    if let Some(old) = evicted {
        if let Some(win) = app.get_webview_window(&old) {
            let _ = win.close();
        }
        release(&old);
    }
    let payload = json!({
        "path": path,
        "title": title.unwrap_or(""),
        "thumb": thumb.unwrap_or(""),
        "sound": s.notify_sound,
        "voice": s.notify_voice,
        "volume": s.notify_volume,
    });
    if let Ok(mut p) = PENDING.lock() {
        p.insert(label.clone(), payload.clone());
    }
    let (x, y) = slot_position(app, index);
    let handle = app.clone();
    // خيط منفصل: بناء النافذة لا يحجب حلقة الأحداث (نفس سبب نوافذ الاختيار)
    std::thread::spawn(move || {
        let built = tauri::WebviewWindowBuilder::new(
            &handle,
            &label,
            tauri::WebviewUrl::App("/".into()),
        )
        .title("DownUltra")
        .inner_size(NOTIF_W, NOTIF_H)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .focused(false)
        .visible(false)
        .additional_browser_args(crate::webview::BROWSER_ARGS)
        .background_color(tauri::window::Color(0, 0, 0, 0))
        .build();
        match built {
            Ok(win) => {
                let _ = win.set_position(tauri::PhysicalPosition::new(x, y));
                let _ = win.emit("notif://show", payload);
                let _ = win.show();
            }
            Err(_) => {
                // فشل البناء: حرّر البطاقة حتى لا تبقى فجوة في الرصف
                release(&label);
                reposition(&handle);
            }
        }
    });
}

/// إشعار تجريبي من الإعدادات: يظهر البطاقة بصوتها بلا انتظار تحميل،
/// فيتحقق المالك من الشكل والصوت والإغلاق بنقرة واحدة.
#[tauri::command]
pub fn notif_test(app: tauri::AppHandle) -> bool {
    show_done(
        &app,
        "",
        Some("DownUltra — إشعار تجريبي"),
        None,
    );
    true
}

/// بيانات الإشعار الخاصة بالنافذة الحالية — تطلبها الواجهة عند الإقلاع.
#[tauri::command]
pub fn notif_take(window: tauri::Window) -> Option<Value> {
    PENDING.lock().ok().and_then(|mut p| p.remove(window.label()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slots_stay_contiguous_and_evict_the_oldest() {
        let mut order: Vec<String> = Vec::new();
        assert_eq!(place(&mut order, "a", 5), (0, None));
        assert_eq!(place(&mut order, "b", 5), (1, None));
        // تجاوز السقف: الأقدم يخرج ويبقى الترتيب متلاصقاً بلا فراغ
        let (idx, evicted) = place(&mut order, "c", 2);
        assert_eq!((idx, evicted.as_deref()), (1, Some("a")));
        assert_eq!(order, vec!["b".to_string(), "c".to_string()]);
    }
}

/// إغلاق الإشعار (زر ×) ثم رصف البقية بلا فراغ.
#[tauri::command]
pub fn notif_close(app: tauri::AppHandle, window: tauri::Window) -> bool {
    let label = window.label().to_string();
    let ok = window.close().is_ok();
    release(&label);
    reposition(&app);
    ok
}
