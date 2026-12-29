#!/usr/bin/env node
/**
 * فحص حدود الأسطر: TypeScript ≤ 500 · CSS ≤ 400 · Rust ≤ 550.
 * أي تجاوز = إخفاق ورسالة باسم الملف.
 * الاستخدام: npm run check:limits   (من جذر المشروع)
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, extname } from "node:path";

const RULES = [
  { dir: "src", exts: [".ts"], limit: 500, label: "TypeScript" },
  { dir: "src/styles", exts: [".css"], limit: 400, label: "CSS" },
  { dir: "src-tauri/src", exts: [".rs"], limit: 550, label: "Rust" },
];

function walk(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

function countLines(file) {
  const text = readFileSync(file, "utf8");
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  return lines.length;
}

const over = [];
for (const { dir, exts, limit } of RULES) {
  for (const file of walk(dir)) {
    if (!exts.includes(extname(file))) continue;
    const n = countLines(file);
    if (n > limit) over.push({ file, n, limit });
  }
}

if (over.length) {
  for (const o of over) console.error(`X ${o.file}: ${o.n} سطر > الحد ${o.limit}`);
  console.error("\nتوقف: ملف فوق حد الأسطر — فكّك أولاً (PLAN.md §9) ثم أعد الفحص.");
  process.exit(1);
}
console.log("OK حدود الأسطر سليمة (TS <= 500 · CSS <= 400 · Rust <= 550)");
