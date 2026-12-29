/**
 * DownUltra — غلاف IPC لمشغّل البلاي ليست والقائمة المشتركة بين النوافذ.
 * ⚠️ موديول معياري: لا يستورد من أي عرض.
 * القائمة تعيش في النواة (ملف JSON) لأن نافذة الاختيار نافذة منفصلة عن
 * الرئيسية، فيجب أن يرى الاثنان نفس المقاطع (أونلاين + محلية).
 */
import { invoke } from "@tauri-apps/api/core";

/** مقطع مشترك: `online` يُشغَّل بالبثّ من رابطه، و`local` من ملف على القرص. */
export interface Track {
  key: string;
  kind: "local" | "online";
  path: string | null;
  url: string | null;
  name: string;
  dur: number | null;
  /** مصغّر الفيديو (data-URL أو رابط المصدر). */
  thumb: string | null;
}

export function playlistItems(): Promise<Track[]> {
  return invoke<Track[]>("playlist_items");
}

/** زر واحد يضيف أو يُلغي — يعيد القائمة الجديدة كاملة. */
export function playlistToggle(track: Track): Promise<Track[]> {
  return invoke<Track[]>("playlist_toggle", { track });
}

/** دفعة ملفات محلية (المسار الموجود يُترك بلا تكرار). */
export function playlistAdd(tracks: Track[]): Promise<Track[]> {
  return invoke<Track[]>("playlist_add", { tracks });
}

export function playlistRemove(key: string): Promise<Track[]> {
  return invoke<Track[]>("playlist_remove", { key });
}

/** تفريغ القائمة كاملة — تعيد القائمة الفارغة. */
export function playlistClear(): Promise<Track[]> {
  return invoke<Track[]>("playlist_clear");
}

/** نسخة صوتية محلية للتحليل الحقيقي (طيف القرص): تُنزَّل مرة لكل رابط
 *  بجودة منخفضة وتبقى في ذاكرة النواة المؤقتة. `null` = تعذّر/تجاوز السقف. */
const audioProbes = new Map<string, Promise<string | null>>();
export function playlistAudioProbe(url: string): Promise<string | null> {
  const hit = audioProbes.get(url);
  if (hit) return hit;
  const job = invoke<string | null>("playlist_audio_probe", { url }).catch((e) => {
    // فشل عابر (شبكة/تحميل مزدحم): لا نثبّت الفشل في الذاكرة
    audioProbes.delete(url);
    throw e;
  });
  audioProbes.set(url, job);
  return job;
}

/** نسخة MP4 مؤقتة لمقطع لا يشغّله WebView2 (تُبنى مرة وتُخزَّن). */
export function playlistRemux(path: string): Promise<string> {
  return invoke<string>("playlist_remux", { path });
}

const waves = new Map<string, Promise<number[]>>();
const urlWaves = new Map<string, Promise<number[]>>();
const posters = new Map<string, Promise<string>>();

/** سقف ذاكرة الموجات: الموجة الواحدة عالية الدقّة (‎88k‎ عموداً لزوم الشريط)،
 *  فإبقاء كل مقاطع قائمة طويلة في الذاكرة يكبر بلا داعٍ — آخر ثمانٍ تكفي. */
const WAVE_CACHE = 8;
function trimWaves(map: Map<string, unknown>): void {
  while (map.size > WAVE_CACHE) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) return;
    map.delete(oldest);
  }
}

/** أعمدة الموجة الصوتية الحقيقية 0..100 — من عيّنات الملف نفسه. */
export function playlistWaveform(path: string): Promise<number[]> {
  const hit = waves.get(path);
  if (hit) return hit;
  const job = invoke<number[]>("playlist_waveform", { path }).catch((e) => {
    waves.delete(path);
    throw e;
  });
  waves.set(path, job);
  trimWaves(waves);
  return job;
}

/** موجة مقطع أونلاين من رابط البثّ — بلا تنزيل الملف. */
export function playlistWaveformUrl(url: string): Promise<number[]> {
  const hit = urlWaves.get(url);
  if (hit) return hit;
  const job = invoke<number[]>("playlist_waveform_url", { url }).catch((e) => {
    urlWaves.delete(url);
    throw e;
  });
  urlWaves.set(url, job);
  trimWaves(urlWaves);
  return job;
}

/** إطار غلاف المقطع كـ data-URL (ملفات صوتية بلا فيديو ترفضها النواة). */
export function playlistPoster(path: string): Promise<string> {
  const hit = posters.get(path);
  if (hit) return hit;
  const job = invoke<string>("playlist_poster", { path }).catch((e) => {
    posters.delete(path);
    throw e;
  });
  posters.set(path, job);
  return job;
}
