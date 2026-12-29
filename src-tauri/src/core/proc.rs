//! تشغيل الأدوات الخارجية بلا نوافذ سوداء تظهر للمستخدم.
//!
//! كل عمليات yt-dlp/ffmpeg تُنشأ من هنا: على ويندوز يُضاف `CREATE_NO_WINDOW`
//! فلا تُفتح نافذة كونسول لكل نداء (شكوى المالك 2026-11-28: «أي إجراء يظهر
//! هذه النافذة السوداء والعديد منها»). على الأنظمة الأخرى الدالة تمرّ كما هي.

use std::ffi::OsStr;
use std::process::Command;

/// `CREATE_NO_WINDOW` من `winbase.h` — تشغيل بلا نافذة كونسول.
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// أمر جاهز للتشغيل بلا نافذة كونسول.
pub fn hidden(program: impl AsRef<OsStr>) -> Command {
    let mut cmd = Command::new(program);
    silent(&mut cmd);
    cmd
}

/// إضافة منع النافذة إلى أمر مبني يدوياً (بعد إضافة الوسائط).
pub fn silent(cmd: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn hidden_command_runs_without_a_console_window() {
        let out = hidden("cmd").args(["/c", "echo", "ok"]).output().expect("spawn");
        assert!(out.status.success());
        assert!(String::from_utf8_lossy(&out.stdout).contains("ok"));
    }
}
