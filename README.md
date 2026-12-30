<div align="center">
  <img src="assets/banner.svg" alt="DownUltra — Multi-site video &amp; audio downloader by Drikon" width="100%">
</div>

<p align="center">
  <img src="https://img.shields.io/badge/version-0.0.3-ff1744?style=for-the-badge" alt="v0.0.3">
  <img src="https://img.shields.io/badge/platform-Windows%20x64-00b0ff?style=for-the-badge" alt="Windows x64">
  <img src="https://img.shields.io/badge/Tauri-2-24C8DB?style=for-the-badge&logo=tauri&logoColor=white" alt="Tauri 2">
  <img src="https://img.shields.io/badge/Rust-stable-b7410e?style=for-the-badge&logo=rust&logoColor=white" alt="Rust">
  <img src="https://img.shields.io/badge/TypeScript-5-3178c6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript">
</p>

<h3 align="center">برنامج سطح مكتب واحد: نزّل الفيديو والصوت، اختر الجودة الحقيقية، قصّ ما تريد، ورتّب تحميلاتك في طابور — بواجهة عربية وإنجليزية خفيفة.</h3>

<p align="center"><sub>© 2026 Drikon — تطوير وتصميم: Drikon ♥</sub></p>

---

## نظرة عامة

**DownUltra** برنامج تنزيل فيديو وصوت لأجهزة ويندوز، مبني على **Tauri 2** (نواة Rust + واجهة TypeScript/Vite)، لا Electron. حجم المثبّت ≈ 3.6MB، والبرنامج يدير محرّكيه بنفسه: **yt-dlp** لمئات المواقع و**ffmpeg** للدمج والتحويل، فينزّلهما ويحدّثهما دون أن يثبّت المستخدم شيئاً.

يدعم الواجهتين **العربية (RTL)** و**الإنجليزية (LTR)**، بثيم داكن افتراضي بهوية بصرية ثابتة (أحمر `#ff1744` وأزرق `#00b0ff`).

---

## كيف يعمل

<div align="center">
  <img src="assets/how-it-works.svg" alt="كيف يعمل DownUltra: الصق الرابط، اختر الجودة، قص المقاطع، حمّل أو أضف للطابور" width="100%">
</div>

1. **الصق الرابط** (أو أرسله من إضافة المتصفح بضغطة واحدة).
2. **حلّل الرابط** — يستخرج البرنامج الجودات الحقيقية المتاحة (Best · 1080p · 720p · ... · صوت فقط).
3. **اختر واقتطع** — حدّد الجودة، قصّ المقاطع بدقّة عبر شريط زمني بمعاينة مصوّرة.
4. **حمّل أو أضف للطابور** — تتبّع التقدّم والسرعة والوقت المتوقّع، أو رتّب عدة تحميلات مع إيقاف/استئناف/إلغاء.

---

## لقطات الشاشة

<div align="center">
  <img src="assets/screenshots/home.png" alt="DownUltra — الشاشة الرئيسية" width="82%">
  <br><sub>الشاشة الرئيسية — الصق الرابط، اختر الجودة، حمّل</sub>
</div>

<table align="center">
  <tr>
    <td align="center"><img src="assets/screenshots/playlists.png" alt="قوائم التشغيل" width="420"></td>
    <td align="center"><img src="assets/screenshots/compressor.png" alt="الضاغط" width="420"></td>
  </tr>
  <tr>
    <td align="center"><sub>قوائم التشغيل — مشغّل عائم</sub></td>
    <td align="center"><sub>الضاغط — تقليل حجم الفيديو محلياً</sub></td>
  </tr>
</table>

---

## المزايا

- **تنزيل من مئات المواقع** — YouTube وغيره عبر محرّك yt-dlp المُدار تلقائياً.
- **مستخرج Steam** بطرق متعددة (DASH / HLS / API) لتنزيل مقاطع Steam بجودتها الأصلية.
- **اختيار الجودة الحقيقية** — قراءة الجودات الفعلية من المصدر لا تخميناً.
- **قصّ المقاطع (Trim)** — شريط زمني، معاينة مقطعية، وتحديد بدايات/نهايات قابلة للتحرير.
- **طابور تحميلات** — تزامن، إيقاف، استئناف، إلغاء، وكشف التكرار.
- **ضاغط فيديو** بتسريع عتادي (GPU) مع مقارنة جودة.
- **مشغّل قوائم تشغيل** — تشغيل الصوت من روابط أو ملفات محلية، مع مشهد صوتي تفاعلي (قرص/طيف/مكعّب) وإعدادات مظهر.
- **سجلّ التحميلات** مع تصدير JSON/CSV وإعادة التحميل.
- **إشعارات اكتمال** وأيقونة **صينية (Tray)** للتحكّم السريع.
- **إضافة متصفح** (Chrome/Edge، Manifest V3) تظهر في مواقع الوسائط وتُرسل الفيديو الذي تشاهده إلى البرنامج.
- **واجهة عربية RTL وإنجليزية LTR** بتبديل فوري.

---

## الأمان والخصوصية

- **لا حساب ولا تتبّع ولا تحليلات** — كل شيء يعمل محلياً على جهازك.
- **الكوكيز مشفّرة** عند الحاجة، ولا تُشارك مع أي طرف.
- **أذونات Tauri مصغّرة** إلى ما يحتاجه البرنامج فقط.
- **الإضافة محصورة** في مواقع الوسائط المعروفة، ولا تتصل إلا بجسر محلي على `127.0.0.1`.
- **لا تنفيذ أكواد خارجية** — المحرّكات تُنزَّل من مصادرها الرسمية فقط.
- **لا أسرار في المستودع** — لا مفاتيح ولا مسارات شخصية في الكود.

---

## التثبيت

**أسهل طريقة:** نزّل `DownUltra_0.0.3_x64-setup.exe` من [صفحة الإصدارات](https://github.com/Drikon-0/DownUltra/releases/latest).

أو ابنِ المثبّت (NSIS · x64 · تثبيت لكل الأجهزة) من المصدر:

```
npm run tauri build -- --bundles nsis
```

الناتج: `src-tauri/target/release/bundle/nsis/DownUltra_<version>_x64-setup.exe`

**المتطلبات لتشغيل البرنامج:** Windows 10/11 (x64) مع WebView2 (مثبّت افتراضياً في ويندوز 11).
yt-dlp و ffmpeg **لا تحتاج تثبيتهما** — البرنامج يتولّاهما.

---

## البناء من المصدر

**المتطلبات:** [Node.js](https://nodejs.org) 20+ · [Rust](https://rustup.rs) (stable + MSVC) · Visual Studio Build Tools (C++) · WebView2.

```bash
# 1) التبعيات
npm install

# 2) تشغيل نسخة التطوير
npm run tauri dev

# 3) بناء المثبّت
npm run tauri build -- --bundles nsis
```

### فحوص وأوامر

| الأمر | الوظيفة |
| --- | --- |
| `npm run build` | فحص الأنواع `tsc --noEmit` + بناء الواجهة |
| `npm run check:limits` | فحص حدود طول الملفات (TS ≤ 500 · CSS ≤ 400 · Rust ≤ 550 سطر) |
| `npm run icons` | توليد الأيقونات من `public/icon.svg` (يتطلب `npm i -D sharp`) |
| `cd src-tauri && cargo test` | اختبارات نواة Rust |

---

## هيكل المشروع

```
.
├── index.html
├── src/                      # الواجهة (TypeScript + Vite بلا إطار عمل)
│   ├── views/                # home · picker · dlwindow · history · playlist · settings · notify · compressor
│   ├── lib/                  # الجسر مع Rust (ipc) · i18n · مساعدات
│   ├── components/ · styles/ · types/
├── src-tauri/                # نواة Rust (Tauri 2)
│   ├── src/core/             # download · queue · playlist · compress · probe · engine · history · settings ...
│   ├── src/extractors/steam/ # مستخرج Steam (DASH / HLS / API)
│   ├── src/commands/         # أوامر Tauri المكشوفة للواجهة
│   ├── extension/            # إضافة المتصفح (Chrome/Edge · Manifest V3)
│   ├── installer/            # صور وأيقونة المثبّت NSIS
│   └── icons/                # أيقونات التطبيق والسشبة
├── scripts/                  # فحص الحدود · توليد الأيقونات · صور المثبّت
├── public/icon.svg           # الشعار (المصدر الوحيد)
└── assets/                   # صور README
```

---

## التقنيات

| الطبقة | التقنية |
| --- | --- |
| الغلاف المكتبي | Tauri 2 (Rust) · WebView2 |
| الواجهة | TypeScript · Vite (بلا React/Vue) |
| المحرّكات | yt-dlp · ffmpeg (يُداران داخل البرنامج) |
| الصوت والمشهد | تحليل طيفي وحلقي (Ring · Bars · Waveform · Cube) |
| التوزيع | NSIS (perMachine · عربي/إنجليزي) |

---

## شكر وتقدير

شكراً للمشاريع مفتوحة المصدر التي استعنا بها كمراجع وأفكار في التطوير الأولي:

- **[YouClipper](https://github.com/Abhijit-Jha/youclipper)** — MIT — مرجع لفكرة قصّ مقاطع الفيديو.
- **[ytDownloader](https://github.com/aandrew-me/ytDownloader)** — GPL-3.0 — مرجع لتجربة واجهة التحميل.
- **[FreeTube](https://github.com/FreeTubeApp/FreeTube)** — AGPL-3.0 — مرجع لتجربة المشغّل (استُخدم منه `ytplayer` في التطوير الأولي).
- **[yt-dlp](https://github.com/yt-dlp/yt-dlp)** — Unlicense — محرّك التنزيل.
- **[FFmpeg](https://github.com/FFmpeg/FFmpeg)** — LGPL/GPL — الدمج والتحويل.

الكود الحالي (Tauri 2 · Rust · TypeScript) مكتوب من جديد بشكل مستقل. التفاصيل في [CREDITS.md](CREDITS.md).

---

## الترخيص والحقوق

© 2026 **Drikon**. مرخَّص تحت **[MIT License](LICENSE)**.

- **مجاني للجميع** — يحق لأي شخص استخدام البرنامج والكود وتعديلهما ومشاركتهما، بما في ذلك الاستخدام التجاري.
- **الإشعارات** — يجب إبقاء إشعار حقوق النشر ورابط الترخيص مع أي نسخة أو جزء كبير من البرنامج.
- **بلا ضمان** — البرنامج يُقدَّم «كما هو» دون أي ضمانات.

النص الكامل: [LICENSE](LICENSE).

## إخلاء مسؤولية

DownUltra أداة تنزيل للمحتوى الذي تحقّق لك الحق في تنزيله. المستخدم مسؤول عن احترام حقوق النشر وشروط استخدام كل موقع. البرنامج لا يستضيف أي محتوى ولا يتجاوزه.

---

<div dir="ltr" align="left">

## English

**DownUltra** is a lightweight Windows desktop downloader built with **Tauri 2** (Rust core + TypeScript/Vite UI, no Electron). It manages **yt-dlp** and **ffmpeg** automatically, so users install nothing.

**Features:** multi-site video/audio download · real quality detection · clip trimming with visual timeline · download queue (pause/resume/cancel, duplicate detection) · GPU video compressor · local playlist player with audio-reactive visuals · history with JSON/CSV export · completion notifications & tray · Chrome/Edge extension (MV3) · Arabic RTL + English LTR UI.

**Privacy:** no account, no tracking, no telemetry. Cookies are stored encrypted. Tauri permissions are minimal. The browser extension only talks to the local bridge on `127.0.0.1`.

**Build:**
```bash
npm install
npm run tauri build -- --bundles nsis
```

**Requirements:** Node.js 20+, Rust (stable, MSVC), Visual Studio Build Tools, WebView2.

**Acknowledgments:** thanks to [YouClipper](https://github.com/Abhijit-Jha/youclipper) (MIT), [ytDownloader](https://github.com/aandrew-me/ytDownloader) (GPL-3.0), and [FreeTube](https://github.com/FreeTubeApp/FreeTube) (AGPL-3.0) as early-development references, plus [yt-dlp](https://github.com/yt-dlp/yt-dlp) (Unlicense) and [FFmpeg](https://github.com/FFmpeg/FFmpeg) as engines. See [CREDITS.md](CREDITS.md).

**License:** [MIT](LICENSE) — free for everyone, including commercial use. Keep the copyright notice.

© 2026 **Drikon**.

</div>
