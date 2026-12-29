; DownUltra — خطّافات مثبّت NSIS: إلغاء تثبيت نظيف من الجذور.
; يربطها Tauri عبر bundle.windows.nsis.installerHooks (مراجع Tauri v2).
;
; نمط التثبيت: perMachine → كل ملفات البرنامج داخل
;   %ProgramFiles%\DownUltra (x64: C:\Program Files\DownUltra)
; مع طلب صلاحيات المدير (UAC) مرة واحدة عند التثبيت/الإزالة، واختصارات لكل المستخدمين.
;
; بيانات التشغيل تبقى للمستخدم لأن مجلد Program Files غير قابل للكتابة بدون مدير:
;   • %APPDATA%\DownUltra          → settings.json/environment · مجلد الإضافة ·
;                                    محرّك yt-dlp/ffmpeg · رمز الجسر
;   • %LOCALAPPDATA%\com.drikon.downultra → ذاكرة WebView2 (كاش/جلسة)
;
; ماذا يُحذف عند الإلغاء؟
;   • $INSTDIR (Program Files\DownUltra) → البرنامج نفسه بكل ملفاته
;   • %APPDATA%\DownUltra · %LOCALAPPDATA%\DownUltra · %LOCALAPPDATA%\com.drikon.downultra
; لا يُلمس مجلد تنزيلات المستخدم ولا أي ملف خارجه.

!macro NSIS_HOOK_PREUNINSTALL
  ; إغلاق البرنامج إن كان يعمل، وإلا فشل حذف الملفات المشغولة
  nsExec::Exec 'taskkill /IM "DownUltra.exe" /F'
  Sleep 600
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  RMDir /r "$INSTDIR"
  RMDir /r "$LOCALAPPDATA\DownUltra"
  RMDir /r "$APPDATA\DownUltra"
  RMDir /r "$LOCALAPPDATA\com.drikon.downultra"
  ; مجلدات فارغة قد تبقى بعد حذف مجلد التثبيت
  RMDir "$PROGRAMFILES64\DownUltra"
  RMDir "$PROGRAMFILES\DownUltra"
!macroend
