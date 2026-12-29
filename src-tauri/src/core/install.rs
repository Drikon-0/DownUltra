//! تنزيل المحركات تلقائياً: HTTP + (فك أرشيف) — بلا tauri.
//! التقدّم يُمرَّر عبر callback يادئي تُستدعيه طبقة الأوامر لإرسال الأحداث.

use crate::core::engine::{Asset, Source};
use std::fmt;
use std::io::Write;
use std::path::{Path, PathBuf};

#[derive(Debug)]
pub enum InstallError {
    Http(reqwest::Error),
    Io(std::io::Error),
    Archive(String),
    Cancelled,
}

impl fmt::Display for InstallError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            InstallError::Http(e) => write!(f, "download failed: {e}"),
            InstallError::Io(e) => write!(f, "disk error: {e}"),
            InstallError::Archive(e) => write!(f, "archive error: {e}"),
            InstallError::Cancelled => write!(f, "cancelled by user"),
        }
    }
}

/// إلغاء تنزيل جارٍ: علامة ذرّية واحدة يفحصها حلقة الشظايا.
pub mod cancel {
    use std::sync::atomic::{AtomicBool, Ordering};
    static CANCEL: AtomicBool = AtomicBool::new(false);
    pub fn request() { CANCEL.store(true, Ordering::SeqCst); }
    pub fn reset() { CANCEL.store(false, Ordering::SeqCst); }
    pub fn requested() -> bool { CANCEL.load(Ordering::SeqCst) }
}

impl std::error::Error for InstallError {}

impl From<reqwest::Error> for InstallError {
    fn from(e: reqwest::Error) -> Self {
        InstallError::Http(e)
    }
}

impl From<std::io::Error> for InstallError {
    fn from(e: std::io::Error) -> Self {
        InstallError::Io(e)
    }
}

#[derive(Debug, Clone, Copy)]
pub struct Progress {
    pub received: u64,
    pub total: Option<u64>,
}

/// اختيار الملف داخل الأرشيف: لاحقة مسار، وإلا أول ملف غير دلالي (نسبة أرشيفات الإصدار).
pub fn pick_entry(names: &[String], entry_suffix: &str) -> Option<usize> {
    names
        .iter()
        .position(|n| n.ends_with(entry_suffix) && !n.ends_with('/'))
        .or_else(|| names.iter().position(|n| !n.ends_with('/')))
}

/// تنزيل `source` إلى `dest_dir/file_name` (يُفكّ الأرشيفات في المسار نفسه).
/// يكتب عبر ملف ‎.part‎ مؤقت ثم يُعيد التسمية، فلا يظهر نصف ملف أبداً.
pub async fn install(
    source: &Source,
    dest_dir: &Path,
    file_name: &str,
    mut on_progress: impl FnMut(Progress),
) -> Result<PathBuf, InstallError> {
    std::fs::create_dir_all(dest_dir)?;

    let client = reqwest::Client::builder()
        .user_agent(concat!("DownUltra/", env!("CARGO_PKG_VERSION")))
        .build()?;
    let mut response = client.get(&source.url).send().await?.error_for_status()?;
    let total = response.content_length();

    let mut received: u64 = 0;
    let mut bytes: Vec<u8> = Vec::new();
    while let Some(chunk) = response.chunk().await? {
        if cancel::requested() {
            return Err(InstallError::Cancelled);
        }
        received += chunk.len() as u64;
        bytes.extend_from_slice(&chunk);
        on_progress(Progress { received, total });
    }

    let final_path = match &source.asset {
        Asset::Binary => {
            let part = dest_dir.join(format!(".{file_name}.part"));
            let mut file = std::fs::File::create(&part)?;
            file.write_all(&bytes)?;
            drop(file);
            let final_path = dest_dir.join(file_name);
            std::fs::rename(&part, &final_path)?;
            final_path
        }
        Asset::Zip { entry_suffix } => {
            let cursor = std::io::Cursor::new(bytes.as_slice());
            let mut archive =
                zip::ZipArchive::new(cursor).map_err(|e| InstallError::Archive(e.to_string()))?;
            let names: Vec<String> = (0..archive.len())
                .map(|i| {
                    archive
                        .by_index(i)
                        .map(|f| f.name().to_string())
                        .unwrap_or_default()
                })
                .collect();
            let index = pick_entry(&names, entry_suffix)
                .ok_or_else(|| InstallError::Archive(format!("no entry matching {entry_suffix}")))?;
            let mut entry = archive
                .by_index(index)
                .map_err(|e| InstallError::Archive(e.to_string()))?;
            let final_path = dest_dir.join(file_name);
            let mut out = std::fs::File::create(&final_path)?;
            std::io::copy(&mut entry, &mut out)?;
            final_path
        }
    };

    make_executable(&final_path)?;
    Ok(final_path)
}

#[cfg(unix)]
fn make_executable(path: &Path) -> Result<(), InstallError> {
    use std::os::unix::fs::PermissionsExt;
    let mut perms = std::fs::metadata(path)?.permissions();
    perms.set_mode(0o755);
    std::fs::set_permissions(path, perms)?;
    Ok(())
}

#[cfg(not(unix))]
fn make_executable(_path: &Path) -> Result<(), InstallError> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_the_versioned_inner_binary_by_suffix() {
        let names: Vec<String> = [
            "ffmpeg-7.1-essentials_build/",
            "ffmpeg-7.1-essentials_build/bin/",
            "ffmpeg-7.1-essentials_build/bin/ffmpeg.exe",
            "ffmpeg-7.1-essentials_build/bin/ffplay.exe",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        assert_eq!(pick_entry(&names, "bin/ffmpeg.exe"), Some(2));
    }

    #[test]
    fn falls_back_to_the_first_real_file() {
        let names: Vec<String> = ["pkg/", "pkg/ffmpeg"].iter().map(|s| s.to_string()).collect();
        assert_eq!(pick_entry(&names, "bin/ffmpeg.exe"), Some(1));
    }

    #[test]
    fn empty_archive_picks_nothing() {
        assert_eq!(pick_entry(&[], "anything"), None);
    }

    /// تنزيل حقيقي من الإنترنت — يُشغَّل يدوياً: `cargo test -- --ignored`
    #[tokio::test]
    #[ignore = "network: run explicitly"]
    async fn downloads_real_ytdlp() {
        let source = crate::core::engine::Target::YtDlp
            .source(crate::core::engine::Platform::current())
            .unwrap();
        let dir = std::env::temp_dir().join(format!("du-install-{}", std::process::id()));
        let name = crate::core::engine::Target::YtDlp
            .file_name(crate::core::engine::Platform::current());
        let mut last = 0u64;
        let path = install(&source, &dir, &name, |p| last = p.received)
            .await
            .expect("install must succeed");
        assert!(path.is_file());
        assert!(last > 0, "progress must have reported bytes");
        let version = crate::core::engine::check_version(
            crate::core::engine::Target::YtDlp,
            &path,
        );
        assert!(version.is_some(), "downloaded binary must report a version");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
