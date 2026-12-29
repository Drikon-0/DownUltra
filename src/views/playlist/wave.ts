/**
 * DownUltra — رسم الموجة الصوتية الحقيقية على بطاقة المشغّل.
 * الأعمدة تأتي من النواة (قمة كل شريحة من عيّنات الملف)؛ هنا الشكل والتلوين
 * فقط: الجزء المسموع بتدرّج الهوية (أحمر ← أزرق) والباقي رمادي.
 * ⚠️ بلا بيانات حقيقية لا تُرسم أعمدة وهمية (كانت تبدو موجة كاذبة): خطّ
 * أفقي رفيع حتى يصل التحليل الحقيقي.
 *
 * الرسم ثابت على المقطع كله: لا زوم ولا تقريب ولا نافذة تتحرك (طلب المالك
 * 2026-11-25: «ازل الزوم … ابقه عادي بدون ذلك الزوم»).
 */

function token(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

/** قمة أعلى عيّنة في نطاق [from, to) — تحفظ ضربات الطبول بدل تنعيمها. */
function peak(source: number[], from: number, to: number): number {
  const a = Math.max(0, Math.floor(from));
  const b = Math.min(source.length, Math.max(a + 1, Math.ceil(to)));
  let top = 0;
  for (let k = a; k < b; k += 1) {
    const v = source[k] ?? 0;
    if (v > top) top = v;
  }
  return Math.min(1, top / 100);
}

export function drawWave(canvas: HTMLCanvasElement, wave: number[] | null, progress: number): void {
  const dpr = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
  // مقياس المشغّل (transform) يكبّر اللوحة بصرياً: نرسم بدقّة المقياس كي لا تنعم
  const rect = canvas.getBoundingClientRect();
  const ratioPx = Math.min(3, Math.max(1, rect.width / width));
  const pxW = Math.round(width * dpr * ratioPx);
  const pxH = Math.round(height * dpr * ratioPx);
  if (canvas.width !== pxW || canvas.height !== pxH) {
    canvas.width = pxW;
    canvas.height = pxH;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr * ratioPx, 0, 0, dpr * ratioPx, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const mid = height / 2;
  const at = Math.min(Math.max(progress, 0), 1);
  const playedColor = ctx.createLinearGradient(0, 0, width, 0);
  playedColor.addColorStop(0, token("--brand-down", "#ff1744"));
  playedColor.addColorStop(1, token("--brand-ultra", "#00b0ff"));
  const restColor = token("--border-secondary", "#3f3f46");

  // خط موضع التشغيل (يُظهر بدقة أين نحن حتى على مقطع صامت أو قبل التحليل)
  const mark = (x: number): void => {
    if (x <= 0 || x >= width) return;
    ctx.fillStyle = token("--text-primary", "#fafafa");
    ctx.globalAlpha = 0.5;
    ctx.fillRect(Math.min(x, width - 1), 2, 1, height - 4);
    ctx.globalAlpha = 1;
  };

  const source = wave && wave.length > 1 ? wave : null;
  if (!source) {
    // التحليل لم يصل بعد: خطّ أفقي رفيع (المسموع بتدرّج الهوية) — بلا أعمدة مصطنعة
    ctx.fillStyle = restColor;
    ctx.globalAlpha = 0.45;
    ctx.fillRect(0, Math.round(mid), width, 1);
    ctx.globalAlpha = 1;
    if (at > 0) {
      ctx.fillStyle = playedColor;
      ctx.fillRect(0, Math.round(mid), at * width, 1);
    }
    mark(at * width);
    return;
  }

  const step = Math.max(3, width / 110);
  const gap = Math.max(1, step * 0.36);
  const bar = Math.max(1.5, step - gap);
  const count = Math.max(8, Math.floor(width / step));

  for (let i = 0; i < count; i += 1) {
    const a = (i / count) * source.length;
    const b = ((i + 1) / count) * source.length;
    const shaped = Math.pow(peak(source, a, b), 1.2);
    const h = Math.max(1.5, shaped * (height - 4));
    const x = i * step;
    const isPlayed = (i + 0.5) / count <= at;
    ctx.fillStyle = isPlayed ? playedColor : restColor;
    ctx.globalAlpha = isPlayed ? 1 : 0.5;
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") ctx.roundRect(x, mid - h / 2, bar, h, Math.min(bar / 2, 1.5));
    else ctx.rect(x, mid - h / 2, bar, h);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  mark(at * width);
}
