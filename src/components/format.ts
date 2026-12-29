/**
 * DownUltra — تنسيقات نصية مشتركة بين العروض
 * مُجرَّدة هنا حتى لا يخترع كل عرض شكله (طلب المالك 2026-10-26).
 * ⚠️ لا ألوان ولا مظهر هنا: مظهر أي عنصر من components.css و tokens.css فقط.
 */

/** ترميز آمن لحقن HTML (يبقى سليماً حتى مع نص مضبوط على HTML). */
export function esc(s: string): string {
  const A = String.fromCharCode(38);
  return s
    .split(A).join(A + "#38;")
    .split("<").join(A + "#60;")
    .split(">").join(A + "#62;")
    .split(String.fromCharCode(34)).join(A + "#34;");
}

/** مدة مختصرة: m:ss أو h:mm:ss حسب اللزوم (قوائم الفيديو). */
export function fmtDuration(secs: number): string {
  const total = Math.floor(secs);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  return `${h > 0 ? `${h}:` : ""}${mm}:${String(s).padStart(2, "0")}`;
}

/** ساعة مفتاحية ‎HH:MM:SS‎ بساعتين مبسوطتين — صيغة حقول القصّ. */
export function fmtClock(secs: number): string {
  const total = Math.max(0, Math.floor(Number.isFinite(secs) ? secs : 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/** قراءة وقت مكتوب: "1:02:03" | "02:03" | "90" → ثوانٍ؛ فارغ/خبيث → null. */
export function parseClock(text: string): number | null {
  const raw = text.trim();
  if (!raw) return null;
  if (/^\d+$/.test(raw)) return Number(raw);
  const parts = raw.split(":");
  if (parts.length > 3 || !parts.every((p) => /^\d+$/.test(p))) return null;
  let total = 0;
  for (const p of parts) total = total * 60 + Number(p);
  return total;
}

/** بايت → حجم مختصر (B/KB/MB/GB بعشرية) — تفاصيل حوار الاكتمال ونافذة التحميل. */
export function fmtBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes)) return "";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return i === 0 ? `${v} ${units[i]}` : `${v.toFixed(1)} ${units[i]}`;
}
