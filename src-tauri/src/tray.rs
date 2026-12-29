//! أيقونة السشبة (بجوار الساعة) — طلب المالك 2026-11-02:
//! أيقونة البرنامج نفسها + قائمة منظّمة تعرض ملخّص الطابور،
//! وسطراً لكل تحميل (يُبرز نافذته المخفيّة أو يفتحها)، مع «إظهار» و«خروج».
//! ⚠️ ترجمة رقيقة: الطابور يُقرأ من مساعدات `commands::queue`،
//! والنوافذ تُعرف من مسمّياتها (`main` و `dl-{id}`) — لا منطق تجاري هنا.

use crate::commands::{download, queue};
use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};
use tauri::menu::{IsMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Listener, Manager, Wry};

/// مسمّى أيقونة السشبة (يُستخدم أيضاً لتحديث قائمتها).
pub(crate) const TRAY_ID: &str = "main-tray";

/// أيقونة البرنامج نفسها — تُولَّد من شعار الحبّة نفسه بأمر `npm run icons`.
const ICON: &[u8] = include_bytes!("../icons/tray.png");

/// لغة نصوص القائمة: 0 = عربي، 1 = إنجليزي.
/// قائمة النظام أصلية فلا تقرأ `localStorage`؛ اللغة تصل من الواجهة عبر `app://locale`.
static LOCALE: AtomicU8 = AtomicU8::new(0);

/// «خروج» من القائمة: يوقف الاختباء عند الإغلاق فلا تبقى العملية معلّقة.
static QUITTING: AtomicBool = AtomicBool::new(false);

fn is_arabic() -> bool {
    LOCALE.load(Ordering::Relaxed) == 0
}

/// نص القائمة حسب لغة الواجهة (الافتراضي: عربي).
fn loc(ar: &'static str, en: &'static str) -> &'static str {
    if is_arabic() {
        ar
    } else {
        en
    }
}

/// عنوان مختصر — قائمة النظام لا تلتف على أسطر (40 حرفاً ثم «…»).
fn short(title: &str) -> String {
    let t = title.trim();
    let mut out: String = t.chars().take(40).collect();
    if t.chars().count() > 40 {
        out.push('…');
    }
    out
}

/// رمز الحالة (لغة محايدة): ▶ جارٍ · ⋯ منتظر · ⏸ موقوف · ✓ منتهٍ · ✗ فاشل/ملغى.
fn glyph(state: &str) -> &'static str {
    match state {
        "running" => "▶",
        "queued" => "⋯",
        "paused" => "⏸",
        "done" => "✓",
        _ => "✗",
    }
}

/// سطر الملخّص: عدّادات الطابور (نشطة/منتهية) أو «الطابور فارغ».
fn summary_text() -> String {
    let (active, finished) = queue::tray_counts();
    if active == 0 && finished == 0 {
        return loc("الطابور فارغ", "Queue is empty").to_string();
    }
    format!(
        "{} {} · {} {}",
        loc("النشطة:", "Active:"),
        active,
        loc("المنتهية:", "Finished:"),
        finished
    )
}

/// بناء القائمة من حالة الطابور الحقيقية (يُعاد بناؤها مع كل تغيّر).
fn build_menu(app: &tauri::AppHandle) -> tauri::Result<Menu<Wry>> {
    let header = MenuItem::with_id(app, "tray:head", "DownUltra", false, None::<&str>)?;
    let counts = MenuItem::with_id(app, "tray:counts", summary_text(), false, None::<&str>)?;
    let sep_jobs = PredefinedMenuItem::separator(app)?;
    let sep_tail = PredefinedMenuItem::separator(app)?;

    // سطر لكل وظيفة نشطة أو لها نافذة مفتوحة: نقرة = إظهار/فتح نافذتها
    let mut job_items: Vec<MenuItem<Wry>> = Vec::new();
    for (id, title, state) in queue::tray_jobs(app) {
        let text = format!("{} {}", glyph(&state), short(&title));
        job_items.push(MenuItem::with_id(
            app,
            format!("dl:{id}"),
            text,
            true,
            None::<&str>,
        )?);
    }

    let show = MenuItem::with_id(
        app,
        "tray:show",
        loc("إظهار التطبيق", "Show DownUltra"),
        true,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, "tray:quit", loc("خروج", "Quit"), true, None::<&str>)?;

    let mut items: Vec<&dyn IsMenuItem<Wry>> = vec![&header, &counts];
    if !job_items.is_empty() {
        items.push(&sep_jobs);
        for item in &job_items {
            items.push(item);
        }
        items.push(&sep_tail);
    }
    items.push(&show);
    items.push(&quit);
    Menu::with_items(app, &items)
}

/// تحديث قائمة السشبة (تغيير الطابور أو لغة الواجهة).
pub(crate) fn refresh(app: &tauri::AppHandle) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        if let Ok(menu) = build_menu(app) {
            let _ = tray.set_menu(Some(menu));
        }
    }
}

/// إظهار نافذة موجودة وإبرازها (كانت مخفية أو مصغّرة).
fn restore(w: &tauri::WebviewWindow) {
    let _ = w.show();
    let _ = w.unminimize();
    let _ = w.set_focus();
}

/// إظهار النافذة الرئيسية — وإن كانت قد دُمِّرت في جلسة سابقة أعاد بناءها
/// بنفس مقاسات التهيئة، فلا يبقى زرّ «إظهار التطبيق» بلا أثر (طلب المالك
/// 2026-11-07: ضغط السطر فلم يظهر البرنامج لأن النافذة لم تكن موجودة).
fn show_main(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        restore(&w);
        return;
    }
    // ⚠️ البناء في خيط منفصل: WebviewWindowBuilder يتعطّل داخل خيط الأحداث على Windows
    let handle = app.clone();
    std::thread::spawn(move || {
        let _ = tauri::WebviewWindowBuilder::new(
            &handle,
            "main",
            tauri::WebviewUrl::App("/".into()),
        )
        .title("DownUltra")
        .inner_size(980.0, 660.0)
        .min_inner_size(860.0, 600.0)
        .resizable(true)
        .center()
        // بار النظام داكن مثل بقية الواجهة (شكوى المالك 2026-11-28)
        .theme(Some(tauri::Theme::Dark))
        .additional_browser_args(crate::webview::BROWSER_ARGS)
        .background_color(download::theme_background())
        .build();
    });
}

/// هل إغلاق هذه النافذة يعني الاختباء في السشبة بدل تدميرها؟
/// الرئيسية والمشغّل فقط: نوافذ التحميل والاختيار تُغلق فعلياً كالعادة.
fn hides_on_close(label: &str) -> bool {
    label == "main" || label == "player"
}

/// حدث نافذة عام (يُسجَّل في `lib.rs`): إغلاق الرئيسية يخفيها ويُبقيها حيّة،
/// فيعود زرّ السشبة يعرضها بدل أن يجد نافذة مدمرة.
pub(crate) fn on_window_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
        if hides_on_close(window.label()) && !QUITTING.load(Ordering::Relaxed) {
            api.prevent_close();
            let _ = window.hide();
        }
    }
}

/// نافذة تحميل: تُفتح إن كانت مغلقة، وتُظهر وتُبرز إن كانت مخفيّة في السشبة.
fn focus_job(app: &tauri::AppHandle, id: u64) {
    download::open_job_window(app, id);
    if let Some(w) = app.get_webview_window(&download::job_window_label(id)) {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

/// إنشاء الأيقونة + ربط تحديثها بالطابور ولغة الواجهة.
pub(crate) fn init(app: &tauri::AppHandle) -> tauri::Result<()> {
    let icon = tauri::image::Image::from_bytes(ICON)?;
    let menu = build_menu(app)?;
    TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .tooltip("DownUltra")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "tray:quit" => {
                QUITTING.store(true, Ordering::Relaxed);
                app.exit(0);
            }
            "tray:show" => show_main(app),
            id if id.starts_with("dl:") => {
                if let Ok(job_id) = id["dl:".len()..].parse::<u64>() {
                    focus_job(app, job_id);
                }
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            // نقرتان = إظهار التطبيق (النقرة الواحدة تفتح القائمة)
            if matches!(event, TrayIconEvent::DoubleClick { .. }) {
                show_main(tray.app_handle());
            }
        })
        .build(app)?;

    // نافذة المشغّل المستقلة تُبنى مخفيّة وتظهر عند التشغيل
    build_player_window(app)?;

    // أيقونة المشغّل (جنب الساعة) تُبنى مخفيّة وتظهر عند تصغير البطاقة
    build_player_tray(app)?;

    // الطابور تغيّر → قائمة جديدة (العدّادات والأسطر)
    let on_queue = app.clone();
    app.listen("queue://changed", move |_| refresh(&on_queue));

    // لغة الواجهة تغيّرت → نصوص القائمة بلغة المستخدم
    let on_locale = app.clone();
    app.listen("app://locale", move |event| {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(event.payload()) {
            let arabic = v.get("locale").and_then(|x| x.as_str()) == Some("ar");
            LOCALE.store(u8::from(!arabic), Ordering::Relaxed);
            refresh(&on_locale);
        }
    });
    Ok(())
}

/// ── نافذة المشغّل المستقلة ────────────────────────────────────────────────
/// إطار شفّاف بلا زخرفة دائماً فوق النوافذ وبلا زرّ في شريط المهام: البطاقة
/// هي شكل النافذة نفسها، وتُحرَّك بسحبها (طلب المالك 2026-11-21: «يجب أن
/// تكون النافذة منفصلة تنبثق ويمكن تحريكها بحرية»). تبقى حيّة بعد الإخفاء
/// فلا ينقطع الصوت.
pub(crate) fn build_player_window(app: &tauri::AppHandle) -> tauri::Result<()> {
    tauri::WebviewWindowBuilder::new(
        app,
        "player",
        tauri::WebviewUrl::App("index.html".into()),
    )
    .title("DownUltra Player")
    .inner_size(560.0, 300.0)
    .min_inner_size(380.0, 150.0)
    .resizable(true)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .focused(false)
    .visible(false)
    .additional_browser_args(crate::webview::BROWSER_ARGS)
    .build()?;
    Ok(())
}

/// ── أيقونة مشغّل البلاي ليست (جنب الساعة) ────────────────────────────────
/// تظهر فقط أثناء «تصغير» البطاقة العائمة، ونقرها يعيد النافذة الرئيسية
/// ويطلب من الواجهة إعادة البطاقة (`player://show`).
pub(crate) const PLAYER_TRAY_ID: &str = "player-tray";
const PLAYER_ICON: &[u8] = include_bytes!("../icons/player-tray.png");

/// إنشاء الأيقونة مرة واحدة عند البدء (مخفيّة): إنشاؤها لاحقاً من أمر
/// الواجهة قد يقع خارج خيط الواجهة على ويندوز، فنتفادى ذلك كلياً.
fn build_player_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    let tray = TrayIconBuilder::with_id(PLAYER_TRAY_ID)
        .icon(tauri::image::Image::from_bytes(PLAYER_ICON)?)
        .tooltip("DownUltra")
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            let wake = matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    ..
                } | TrayIconEvent::DoubleClick { .. }
            );
            if wake {
                let app = tray.app_handle();
                // البطاقة وحدها تعود (طلب المالك 2026-11-21: لا تُفتح الرئيسية
                // على تبويب البلاي ليست عند الرجوع من التصغير)
                if let Some(w) = app.get_webview_window("player") {
                    restore(&w);
                }
                let _ = app.emit_to("player", "player://show", ());
            }
        })
        .build(app)?;
    let _ = tray.set_visible(false);
    Ok(())
}

/// إظهار/إخفاء أيقونة المشغّل وتحديث تلميحها باسم المقطع.
pub(crate) fn set_player_tray(
    app: &tauri::AppHandle,
    show: bool,
    title: Option<&str>,
) -> tauri::Result<()> {
    let Some(tray) = app.tray_by_id(PLAYER_TRAY_ID) else {
        return Ok(());
    };
    if !show {
        let _ = tray.set_visible(false);
        return Ok(());
    }
    let name = title
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .unwrap_or(loc("قائمة التشغيل", "Playlist"));
    let tooltip = format!("{} — {}", loc("مشغّل DownUltra", "DownUltra player"), short(name));
    let _ = tray.set_tooltip(Some(&tooltip));
    let _ = tray.set_visible(true);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn short_keeps_short_titles_and_elides_long_ones() {
        assert_eq!(short("  clip  "), "clip");
        let long = "x".repeat(60);
        let cut = short(&long);
        assert_eq!(cut.chars().count(), 41, "40 حرفاً + «…»");
        assert!(cut.ends_with('…'));
    }

    #[test]
    fn glyphs_cover_every_state() {
        assert_eq!(glyph("running"), "▶");
        assert_eq!(glyph("queued"), "⋯");
        assert_eq!(glyph("paused"), "⏸");
        assert_eq!(glyph("done"), "✓");
        // فاشلة وملغاة تشتركان في رمز الخطأ
        assert_eq!(glyph("failed"), glyph("canceled"));
    }

    #[test]
    fn only_main_and_player_hide_on_close() {
        assert!(hides_on_close("main"));
        assert!(hides_on_close("player"), "إغلاق نافذة المشغّل لا يقطع الصوت");
        assert!(!hides_on_close("picker"));
        assert!(!hides_on_close("dl-7"));
        assert!(!hides_on_close("notif"));
    }

    #[test]
    fn locale_defaults_to_arabic() {
        assert!(is_arabic(), "لغة المالك الافتراضية عربي");
        assert_eq!(loc("ع", "e"), "ع");
    }
}
