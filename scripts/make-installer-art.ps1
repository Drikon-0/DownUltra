# DownUltra — يرسم صور واجهة المثبّت بهوية البرنامج (BMP 24-bit لواجهة NSIS).
# يُشغَّل: powershell -ExecutionPolicy Bypass -File scripts/make-installer-art.ps1
# المخرجات: src-tauri/installer/header.bmp · sidebar.bmp · uninstaller.bmp

Add-Type -AssemblyName System.Drawing

$out = Join-Path $PSScriptRoot "..\src-tauri\installer"
New-Item -ItemType Directory -Force -Path $out | Out-Null

$bg      = [System.Drawing.ColorTranslator]::FromHtml("#09090b")
$panel   = [System.Drawing.ColorTranslator]::FromHtml("#18181b")
$line    = [System.Drawing.ColorTranslator]::FromHtml("#3f3f46")
$orange  = [System.Drawing.ColorTranslator]::FromHtml("#ff5338")
$red     = [System.Drawing.ColorTranslator]::FromHtml("#ff1744")
$blue    = [System.Drawing.ColorTranslator]::FromHtml("#00b0ff")
$dim     = [System.Drawing.ColorTranslator]::FromHtml("#a1a1aa")
$faint   = [System.Drawing.ColorTranslator]::FromHtml("#71717a")

function New-Canvas([int]$w, [int]$h) {
  $bmp = New-Object System.Drawing.Bitmap $w, $h, ([System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::ClearTypeGridFit
  $g.Clear($bg)
  return @{ Bmp = $bmp; G = $g }
}

function Save-Canvas($c, [string]$name) {
  $path = Join-Path $out $name
  $c.Bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Bmp)
  $c.G.Dispose()
  $c.Bmp.Dispose()
  Write-Output "wrote $path"
}

# ── ترويسة 150×57: اسم البرنامج + «by Drikon» + شريط برتقالي ──
$c = New-Canvas 150 57
$g = $c.G
$g.FillRectangle((New-Object System.Drawing.SolidBrush $panel), 0, 0, 150, 57)
$g.FillRectangle((New-Object System.Drawing.SolidBrush $orange), 0, 0, 3, 57)
$fDown  = New-Object System.Drawing.Font "Segoe UI", 15, ([System.Drawing.FontStyle]::Bold)
$fSmall = New-Object System.Drawing.Font "Segoe UI", 7.5
$fMono  = New-Object System.Drawing.Font "Consolas", 7
$bRed   = New-Object System.Drawing.SolidBrush $red
$bBlue  = New-Object System.Drawing.SolidBrush $blue
$bDim   = New-Object System.Drawing.SolidBrush $dim
$bFaint = New-Object System.Drawing.SolidBrush $faint
$g.DrawString("Down", $fDown, $bRed, 12, 8)
$w = $g.MeasureString("Down", $fDown).Width - 4
$g.DrawString("Ultra", $fDown, $bBlue, 12 + $w, 8)
$g.DrawString("by Drikon", $fSmall, $bDim, 13, 36)
$conf = Get-Content (Join-Path $PSScriptRoot "..\src-tauri\tauri.conf.json") -Raw -Encoding UTF8 | ConvertFrom-Json
$g.DrawString("v$($conf.version)", $fMono, $bFaint, 108, 37)
Save-Canvas $c "header.bmp"

# ── صورة جانبية 164×314: صفحة الترحيب والنهاية ──
$c = New-Canvas 164 314
$g = $c.G
$brushPanel = New-Object System.Drawing.SolidBrush $panel
$g.FillRectangle($brushPanel, 0, 0, 164, 314)
$g.FillRectangle((New-Object System.Drawing.SolidBrush $line), 0, 0, 164, 1)
$fBrand = New-Object System.Drawing.Font "Segoe UI", 24, ([System.Drawing.FontStyle]::Bold)
$fBy    = New-Object System.Drawing.Font "Segoe UI", 9
$fCap   = New-Object System.Drawing.Font "Consolas", 8
$g.DrawString("Down", $fBrand, $bRed, 18, 96)
$g.DrawString("Ultra", $fBrand, $bBlue, 18, 132)
$g.FillRectangle((New-Object System.Drawing.SolidBrush $orange), 18, 178, 40, 2)
$g.DrawString("by Drikon", $fBy, $bDim, 18, 188)
$g.DrawString("MULTI-SITE", $fCap, $bFaint, 18, 258)
$g.DrawString("DOWNLOADER", $fCap, $bFaint, 18, 272)
# شريط سفلي مائل بلون البرتقالي (توقيع بصري)
$pts = @(
  (New-Object System.Drawing.Point 0, 306),
  (New-Object System.Drawing.Point 164, 290),
  (New-Object System.Drawing.Point 164, 314),
  (New-Object System.Drawing.Point 0, 314)
)
$g.FillPolygon((New-Object System.Drawing.SolidBrush $orange), $pts)
Save-Canvas $c "sidebar.bmp"

# ── ترويسة نافذة إلغاء التثبيت 150×57 ──
$c = New-Canvas 150 57
$g = $c.G
$g.FillRectangle((New-Object System.Drawing.SolidBrush $panel), 0, 0, 150, 57)
$g.FillRectangle((New-Object System.Drawing.SolidBrush $red), 0, 0, 3, 57)
$g.DrawString("Down", $fDown, $bRed, 12, 8)
$g.DrawString("Ultra", $fDown, $bBlue, 12 + $w, 8)
$g.DrawString("uninstall - by Drikon", $fSmall, $bDim, 13, 36)
Save-Canvas $c "uninstaller.bmp"
