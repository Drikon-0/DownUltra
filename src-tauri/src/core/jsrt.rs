//! حلاّ تحديات JavaScript (نظام EJS الجديد) — يوتيوب يفرضه اليوم على بعض
//! الروابط (المقيدة بالعمر مثل `watch?v=JJ3fDz_xCio`)؛ yt-dlp يُمكّن deno
//! فقط افتراضياً، وغياب حلاّ صريح يجعله يُخفق الحلّ فيبلّغ بوابة كاذبة
//! «Sign in to confirm your age» التي تبدو كطلب تسجيل دخول. تجربتنا
//! A/B على نفس المحرك ونفس الرابط: بلا `--js-runtimes` يفشل، ومعه ينجح —
//! وytDownloader يسلّك سلوكه نفسه (بلا أي كوكيز).
//! ⚠️ نقي (بلا tauri) — مدخلات الاختبار مُحقونة كما في `engine::find_in_paths`.

use crate::core::engine::{find_in_paths, Platform};
use std::path::{Path, PathBuf};

/// اسم ملف node حسب المنصة (‎node.exe‎ على ويندوز).
pub fn node_file_name() -> &'static str {
    if cfg!(windows) {
        "node.exe"
    } else {
        "node"
    }
}

/// بحث node على قيمة PATH **مُحقونة** ثم في مسار التثبيت الشائع (ويندوز).
pub fn find_node(path_value: &str, sep: char) -> Option<PathBuf> {
    find_in_paths(node_file_name(), path_value, sep).or_else(common_node)
}

/// تثبيت MSI القياسي على ويندوز (‎%ProgramFiles%\nodejs\node.exe‎): يُضاف لـ PATH
/// عادة لكن تطبيق GUI قد يُشغَّل ببيئة مقطوعة فيبقى هذا ملاذاً أخيراً.
fn common_node() -> Option<PathBuf> {
    if !cfg!(windows) {
        return None;
    }
    let program_files = std::env::var("ProgramFiles").ok()?;
    let candidate = Path::new(&program_files).join("nodejs").join(node_file_name());
    candidate.is_file().then_some(candidate)
}

/// أعلام runtime المُولَّدة من مسار node مُكتشف — فارغة إن غاب node:
/// لا نُغيّر شكل الأمر حين لا نملك حلاّاً بديلاً (سلوك yt-dlp كما هو).
pub fn js_runtime_args(node: Option<&Path>) -> Vec<String> {
    match node {
        Some(path) => vec![
            "--js-runtimes".to_string(),
            format!("node:{}", path.display()),
        ],
        None => Vec::new(),
    }
}

/// النسخة الحيّة ل بنّاي الأوامر: تقرأ PATH البيئة (‎;‎ على ويندوز و‎:‎ غيره)
/// ثم تبني الأعلام. المسار الصريح مُفضَّل على الاسم العاري لأن yt-dlp
/// يبحث في PATH الخاص به وقد يختلف عن PATH الجدول الذي وُلد منه التطبيق.
pub fn current_args() -> Vec<String> {
    let sep = Platform::current().path_sep();
    let path_value = std::env::var("PATH").unwrap_or_default();
    js_runtime_args(find_node(&path_value, sep).as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn node_name_matches_platform_contract() {
        // الاسم يُستعمل في بحث PATH وفي fallback معاً — لا يختلف بينهما
        let name = node_file_name();
        assert!(name == "node" || name == "node.exe");
        assert_eq!(name == "node.exe", cfg!(windows));
    }

    #[test]
    fn finds_node_in_injected_path() {
        let dir = std::env::temp_dir().join(format!("du_jsrt_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let bin = dir.join(node_file_name());
        std::fs::write(&bin, b"stub").unwrap();

        let sep = Platform::current().path_sep();
        let injected = format!("/does/not/exist{sep}{}", dir.display());
        let found = find_in_paths(node_file_name(), &injected, sep);
        assert_eq!(found.as_deref(), Some(bin.as_path()), "يُعثر عليه على PATH المُحقن");

        // تنظيف — الاختبار لا يترك أثراً
        let _ = std::fs::remove_file(&bin);
        let _ = std::fs::remove_dir(&dir);
    }

    #[test]
    fn args_are_absent_without_node_and_exact_with_it() {
        // بلا node: لا أعلام أبداً (لا نكسر ما كان يعمل)
        assert!(js_runtime_args(None).is_empty(), "بلا node = بلا أعلام");

        let args = js_runtime_args(Some(Path::new(
            "C:\\Program Files\\nodejs\\node.exe",
        )));
        assert_eq!(
            args,
            vec![
                "--js-runtimes".to_string(),
                "node:C:\\Program Files\\nodejs\\node.exe".to_string(),
            ],
            "المسار الصريح مُقدَّم كقيمة واحدة (بمسافات آمنة بلا shell)"
        );
    }

    #[test]
    fn args_stay_out_of_the_url_tail() {
        // فاصل `--` يأتي في آخر الأوامر — أعلام runtime يجب أن تسبقّه دائماً
        let mut args = vec!["--newline".to_string(), "--no-warnings".to_string()];
        args.extend(js_runtime_args(Some(Path::new("/usr/bin/node"))));
        args.push("--".to_string());
        args.push("https://youtu.be/x".to_string());
        let sep = args.iter().position(|a| a == "--").unwrap();
        assert!(sep >= 2, "الأعلام قبل الفاصل");
        assert_eq!(
            args[sep - 2],
            "--js-runtimes",
            "runtime قبل الفاصل بحرف واحد: node:/usr/bin/node"
        );
        assert_eq!(args[sep + 1], "https://youtu.be/x");
    }
}
