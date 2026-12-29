/**
 * DownUltra — غلاف IPC لنطاق أوامر `download_*` (المرحلة 3)
 * ⚠️ موديول معياري: لا يستورد من أي عرض (views).
 * أحداث التقدّم: `download://progress` · `download://destination` · `download://done`.
 */
import { invoke } from "@tauri-apps/api/core";
import type { GameInfo } from "./steam";

export interface Choice {
  id: string;
  kind: "video" | "audio";
  height: number | null;
  selector: string;
  /** أخضر = صيغة مكتشفة في الفيديو · رمادي = خارج السلّم فلا تُنقر. */
  available: boolean;
}

export interface VideoMeta {
  title: string;
  thumbnail: string | null;
  duration_secs: number | null;
  webpage_url: string | null;
  extractor: string | null;
  choices: Choice[];
  /** "video" | "playlist" */
  kind: "video" | "playlist";
  /** عناصر قائمة التشغيل (فارغة للفيديو الواحد). */
  entries: PlaylistEntry[];
  /** العدد الكلي في القائمة. */
  playlist_count: number;
  /** لغات الترجمة المتوفرة — خيار اختياري في نافذة الاختيار فقط. */
  subtitles: string[];
  /** `choices` ارتفاعات حقيقية معلنة (صيغ/مانيفست) لا سلّم مصطنع. */
  choices_real?: boolean;
}

export interface PlaylistEntry {
  id: string;
  title: string;
  url: string;
  duration_secs: number | null;
  /** مصغّر العنصر إن وُجد — يُعرض كـ poster في المشغّل. */
  thumb?: string | null;
}

export interface DlProgress {
  percent: number;
  speed: string | null;
  eta: string | null;
  /** (جزء/إجمالي التقطيعات) من سطر ‎(frag X/Y)‎ في yt-dlp — بلا قصّ. */
  frag: [number, number] | null;
}

export interface DlDone {
  ok: boolean;
  path: string | null;
  /** حجم الملف النهائي بالبايت عند النجاح (تفاصيل الاكتمال). */
  size: number | null;
  message: string;
}

/** روابط المعاينة: الفيديو دائماً، وصوت منفصل حين ينفصلان (DASH بلا دمج). */
export interface PreviewUrls {
  video: string;
  audio: string | null;
}

/** مصغّرات شريط القصّ: data-URL لكل إطار عبر ffmpeg (‎-ss‎ قبل ‎-i‎). */
export function fetchThumbs(
  url: string,
  duration: number,
  from?: number,
  to?: number,
): Promise<string[]> {
  return invoke<string[]>("download_thumbs", {
    url,
    duration,
    from: from ?? null,
    to: to ?? null,
  });
}

/** مصغّر قائمة التشغيل إلى data-URL — يُطلب للعناصر المرئية وحدها
 * (WebView2 يمنع نطاق i.ytimg.com فيصل عبر النواة). */
export function fetchThumb(url: string): Promise<string> {
  return invoke<string>("download_thumb", { url });
}

/** المسار الفعلي للحفظ (الإعدادات ← التنزيلات ← المنزل) — سطر «حفظ في». */
export function outputDir(): Promise<string> {
  return invoke<string>("download_output_dir");
}

/** ذاكرة تحليل قصيرة العمر: إعادة اللصق/فتح النافذة للرابط نفسه كانت تعيد
 *  الاستخراج كاملاً (قياس 2026-11-01: ‎~4–6‎ ث للقائمة المسطّحة). الفشل لا يُخزَّن. */
const analyzed = new Map<string, { meta: VideoMeta; at: number }>();
const ANALYZE_TTL_MS = 3 * 60 * 1000;

export async function analyze(url: string): Promise<VideoMeta> {
  const hit = analyzed.get(url);
  if (hit && Date.now() - hit.at < ANALYZE_TTL_MS) return hit.meta;
  const meta = await invoke<VideoMeta>("download_analyze", { url });
  // رابط قائمة عاد ناقصاً (فيديو واحد/عنصر واحد): لا يُخزَّن كي تُعاد المحاولة
  const wanted = url.includes("list=");
  const full = meta.kind === "playlist" && meta.entries.length > 1;
  if (!wanted || full) analyzed.set(url, { meta, at: Date.now() });
  return meta;
}

/** صفحة إضافية من قائمة/قناة: شريحة `start..end` كما في yt-dlp — بلا كاش،
 *  لأن `--playlist-start` يجعل كل طلب مختلفاً. زرّ «التالي» في القائمة يستعملها. */
export function analyzePage(url: string, start: number, end: number): Promise<VideoMeta> {
  return invoke<VideoMeta>("download_page", { url, start, end });
}

export function startDownload(args: {
  url: string;
  selector: string;
  audioOnly: boolean;
}): Promise<void> {
  return invoke<void>("download_start", {
    url: args.url,
    selector: args.selector,
    audioOnly: args.audioOnly,
  });
}

export function cancelDownload(): Promise<boolean> {
  return invoke<boolean>("download_cancel");
}

/** فتح/إغلاق نافذة التحميل المنبثقة المنعزلة للوظيفة (نمط IDM). */
export function downloadWindow(id: number, open: boolean): Promise<boolean> {
  return invoke<boolean>("download_window", { id, open });
}

/** فتح مجلد الملف وإبرازه — زر «فتح المجلد» في نافذة الاكتمال. */
export function revealPath(path: string): Promise<void> {
  return invoke<void>("download_reveal", { path });
}

/** طلب فتح نافذة الاختيار (يُستدعى فور نجاح التحليل بعد اللصق).
 * `game` موجود فقط لروابط Steam: بطاقة اللعبة أعلى النافذة. */
export function openPicker(args: {
  url: string;
  meta: VideoMeta;
  game?: GameInfo | null;
}): Promise<boolean> {
  return invoke<boolean>("download_picker", {
    url: args.url,
    meta: args.meta,
    game: args.game ?? null,
  });
}

/** محتوى طلب الاختيار المخزّن — تستلمه نافذة الاختيار عند الإقلاع/البثّ. */
export interface PickRequest {
  url: string;
  meta: VideoMeta;
  game?: GameInfo | null;
  /** جودة اختارها المستخدم في إضافة المتصفح (selector) — تُبرز مسبقاً هنا. */
  preselect?: string | null;
}

export function takePicker(): Promise<PickRequest | null> {
  return invoke<PickRequest | null>("download_picker_take");
}

export function closePicker(): Promise<boolean> {
  return invoke<boolean>("download_picker_close");
}

/** جودات **مقطع واحد** الحقيقية (بلا سلّم وهمي): `-J --no-playlist` على المقطع
 *  — تُستخدم لعناصر قائمة التشغيل لأن تحليلها المسطّح بلا صيغ (طلب المالك
 *  2026-11-01: اختيار 4K كان ينزل 1080p). تُحفظ بالذاكرة لكل جلسة. */
const clipChoiceCache = new Map<string, Choice[]>();

export async function clipChoices(url: string): Promise<Choice[]> {
  const hit = clipChoiceCache.get(url);
  if (hit) return hit;
  const list = await invoke<Choice[]>("download_clip_choices", { url });
  clipChoiceCache.set(url, list);
  return list;
}

/** رابط البثّ المباشر لمشغّل المعاينة الحية (`yt-dlp -g`) — زوج فيديو+صوت.
 *  `height` سقف جودة **العرض** (لا التحميل): يقلّل الصيغ فيُحلّ أسرع، و`merged`
 *  يطلب ملفاً مدموجاً بالصوت (نافذة الاختيار) فلا يخرج الاستعراض صامتاً. */
export function previewUrl(
  url: string,
  height?: number,
  merged = false,
): Promise<PreviewUrls> {
  return invoke<PreviewUrls>("download_preview", {
    url,
    height: height ?? null,
    merged: merged ? true : null,
  });
}
