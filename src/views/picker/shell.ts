/**
 * DownUltra — قالب نافذة الاختيار (HTML فقط). فُصل عن `index.ts` بحدود الأسطر
 * (AGENTS.md §3): الأجزاء تُبنى في النافذة (معاينة/قصّ/مقاطع/جودة) وتُمرَّر هنا
 * كما هي، والقالب يجمعها في هيكل واحد. لا حالة ولا أحداث في هذا الملف.
 */
import { esc } from "../../components/format";
import { volOverlayHtml } from "./volume";

export interface ShellParts {
  /** عنوان النافذة (المقطع أو الفيديو، أو الاسم المكتوب في حقل المسار). */
  title: string;
  /** مدة الهدف منسّقة (فارغة حين لا تُعرف). */
  durLabel: string;
  /** HTML المصغّر (صورة أو بديل). */
  thumb: string;
  /** سمات الوسم `<video>` (poster/…) كما تُنتجها `posterAttr`. */
  videoAttrs: string;
  /** لوحة القصّ (فارغة حين لا مدة معروفة). */
  trim: string;
  /** شريط المقاطع (فارغ في الفيديو المفرد). */
  clips: string;
  /** لوحة الترجمة (فارغة حين لا ترجمات). */
  subs: string;
  /** سطر «حفظ في» (مجلد + اسم). */
  saveRow: string;
  /** سطر الجودة وزر التنزيل. */
  qualityRow: string;
  /** زر قوائم التشغيل للهدف المعروض (فارغ حين لا هدف). */
  playlistBtn: string;
  /** نص الملاحظة السائلة الحالية. */
  note: string;
  /** هل الملاحظة خطأ؟ */
  isError: boolean;
}

export function pickShellHtml(p: ShellParts): string {
  return `
      <div class="pick-head">
        <div class="dl-head">
          ${p.thumb}
          <div class="dl-meta">
            <h2 class="dl-title">${esc(p.title)}</h2>
            <span class="micro">${esc(p.durLabel)}</span>
          </div>
        </div>
        ${p.playlistBtn}
      </div>

      <div class="pick-body${p.clips ? " has-rail" : ""}">
        <div class="pick-main">
          <div class="pick-stage">
            <video class="pick-video" id="pick-video" controls controlslist="nodownload noplaybackrate noremoteplayback" disablepictureinpicture playsinline preload="metadata"${p.videoAttrs}></video>
            ${volOverlayHtml()}
          </div>
          ${p.trim}
        </div>
        ${p.clips}
      </div>

      <footer class="pick-foot">
        <span class="foot-note${p.isError ? " foot-note-err" : ""}" data-note>${esc(p.note)}</span>
        <div class="pick-opts">
          ${p.saveRow}
          ${p.subs}
        </div>
        ${p.qualityRow}
      </footer>
    `;
}
