/**
 * يبني `src-tauri/installer/setup.ico` من صور PNG بأحجام ويندوز القياسية.
 * الاستعمال: node scripts/make-setup-ico.mjs <مجلد PNG>
 * أسماء الملفات: 16.png · 24.png · 32.png · 48.png · 64.png · 128.png · 256.png
 * الحاويات PNG داخل ICO مدعومة من Vista فما فوق، وتحفظ الشفافية.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2] || ".tmp-setup-icons";
const sizes = [16, 24, 32, 48, 64, 128, 256];

const images = sizes
  .map((size) => {
    const path = join(dir, `${size}.png`);
    if (!existsSync(path)) throw new Error(`missing ${path}`);
    return { size, data: readFileSync(path) };
  })
  .filter((image) => image.data.length < 16 * 1024 * 1024);

const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0); // reserved
header.writeUInt16LE(1, 2); // type = icon
header.writeUInt16LE(images.length, 4);

const table = Buffer.alloc(16 * images.length);
let offset = header.length + table.length;
images.forEach((image, i) => {
  const at = i * 16;
  table.writeUInt8(image.size >= 256 ? 0 : image.size, at); // width
  table.writeUInt8(image.size >= 256 ? 0 : image.size, at + 1); // height
  table.writeUInt8(0, at + 2); // palette
  table.writeUInt8(0, at + 3); // reserved
  table.writeUInt16LE(1, at + 4); // color planes
  table.writeUInt16LE(32, at + 6); // bits per pixel
  table.writeUInt32LE(image.data.length, at + 8);
  table.writeUInt32LE(offset, at + 12);
  offset += image.data.length;
});

const out = join("src-tauri", "installer", "setup.ico");
writeFileSync(out, Buffer.concat([header, table, ...images.map((i) => i.data)]));
console.log(`wrote ${out} (${images.length} sizes: ${images.map((i) => i.size).join(", ")})`);
