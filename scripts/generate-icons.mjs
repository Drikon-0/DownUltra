/**
 * يولّد أيقونات التطبيق من شعار المشروع `public/icon.svg` (مصدر واحد للحقيقة).
 * يتطلب sharp:  npm i -D sharp
 * الاستخدام: npm run icons
 */
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import path from "node:path";

const PROJECT_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const OUT_DIR = path.join(PROJECT_DIR, "src-tauri", "icons");
const PUBLIC_DIR = path.join(PROJECT_DIR, "public");
const svgPath = path.join(PUBLIC_DIR, "icon.svg");
const icoPath = path.join(OUT_DIR, "icon.ico");

let sharp;
try {
  const require = createRequire(import.meta.url);
  sharp = require("sharp");
} catch {
  console.error("sharp غير مثبّت. شغّل أولاً:  npm i -D sharp");
  process.exit(1);
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const sizes = [
    { file: "32x32.png", size: 32 },
    { file: "128x128.png", size: 128 },
    { file: "128x128@2x.png", size: 256 },
    { file: "icon.png", size: 512 },
  ];

  for (const { file, size } of sizes) {
    await sharp(svgPath)
      .resize(size, size, {
        fit: "contain",
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .png()
      .toFile(path.join(OUT_DIR, file));
    console.log(`✓ ${file}`);
  }

  // أيقونة السشبة (tray.png): نفس شعار البرنامج وألوانه
  await sharp(svgPath)
    .resize(64, 64, {
      fit: "contain",
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toFile(path.join(OUT_DIR, "tray.png"));
  console.log("✓ tray.png");

  // أيقونة مشغّل قوائم التشغيل في السشبة: مربّع داكن بإطار متدرّج ونوتة بيضاء
  const noteSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ff1744"/><stop offset="1" stop-color="#00b0ff"/>
    </linearGradient></defs>
    <rect x="3" y="3" width="58" height="58" rx="15" fill="#14141a"/>
    <rect x="3" y="3" width="58" height="58" rx="15" fill="none" stroke="url(#g)" stroke-width="3.5"/>
    <path d="M26 42V20l20-4v22" fill="none" stroke="#ffffff" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>
    <ellipse cx="20.5" cy="43.5" rx="6" ry="5" fill="#ffffff"/>
    <ellipse cx="40.5" cy="39.5" rx="6" ry="5" fill="#ffffff"/>
  </svg>`;
  await sharp(Buffer.from(noteSvg))
    .resize(64, 64)
    .png()
    .toFile(path.join(OUT_DIR, "player-tray.png"));
  console.log("✓ player-tray.png");

  if (!fs.existsSync(icoPath)) {
    console.warn("! icon.ico غير موجود — لم يُعدَّل");
  } else {
    console.log("✓ icon.ico موجود (يُحفظ كما هو)");
  }

  console.log("\nتم توليد الأيقونات في src-tauri/icons/");
}

main().catch((err) => {
  console.error("فشل توليد الأيقونات:", err.message);
  process.exit(1);
});
