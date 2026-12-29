/**
 * DownUltra — جودات الهدف الحقيقي في نافذة الاختيار (طلب المالك 2026-11-01:
 * «يجب أن تظهر فقط الجودات المتاحة فعلياً لكل مقطع»).
 * السبب: تحليل القائمة مسطّح (`--flat-playlist`) بلا صيغ، فكان السلّم كله
 * يُعرض «متاحاً» ثم ينزل `bestvideo[height<=H]` بأقرب جودة فعلية (1080p)
 * فيبدو الاختيار كذباً. الآن يُسأل المقطع نفسه (`download_clip_choices`).
 * ⚠️ موديور داخل نافذة الاختيار: لا يستورد من أي عرض — المشتركات من lib/.
 */
import { clipChoices, type Choice, type VideoMeta } from "../../lib/ipc/download";
import { repaintQuality } from "./quality";

export interface ChoiceHost {
  root(): HTMLElement;
  meta(): VideoMeta | null;
  /** رابط الهدف الحالي (الفيديو أو المقطع المختار من القائمة). */
  url(): string;
  /** عدد المحدَّد للتحميل — يظهر في زر السطر. */
  pickedN(): number;
  setPicked(c: Choice | null): void;
  act(action: string): void;
}

export interface ChoiceBoard {
  /** الرقاقات المعروضة الآن (لبناء سطر الجودات عند الرسم الكامل). */
  list(): Choice[];
  /** حالة الانتظار: «الأفضل» + صوت فقط — لا سلّم وهمي. */
  reset(): void;
  /** قراءة الجودات الحقيقية للمقطع ثم رسم السطر وحده. */
  load(): void;
  /** نية المستخدم (ارتفاع اختاره يدوياً) — تُحفظ بين المقاطع. */
  remember(c: Choice | null): void;
}

/** ذاكرة جودات المقاطع: الرجوع إلى مقطع سبق فتحه لا يكلّف طلب `-J` جديداً
 *  (‎~4.5‎ث لكل نقرة). تُمسح مع تغيير القائمة لأن مقاطعها تتغيّر. */
const knownChoices = new Map<string, Choice[]>();

/** «الأفضل» (بلا ارتفاع): متاح دائماً، وبديل آمن قبل معرفة الجودات. */
function bestOf(m: VideoMeta | null): Choice | null {
  return (
    m?.choices.find((c) => c.kind === "video" && c.height == null) ??
    m?.choices[0] ??
    null
  );
}

/** الرقاقة المختارة: ارتفاع المستخدم إن وُجد فعلاً، وإلا 1080، وإلا الأعلى. */
export function preferred(list: Choice[], wanted: number | null): Choice | null {
  const videos = list.filter((c) => c.kind === "video" && c.available !== false);
  if (wanted != null) {
    const same = videos.find((c) => c.height === wanted);
    if (same) return same;
  }
  return (
    videos.find((c) => c.height === 1080) ??
    videos.find((c) => c.height != null) ??
    videos[0] ??
    null
  );
}

export function createChoiceBoard(host: ChoiceHost): ChoiceBoard {
  /** صيغ المقطع الحالي الحقيقية (فارغة = لم تُقرأ بعد). */
  let real: Choice[] = [];
  /** ارتفاع اختاره المستخدم يدوياً — يبقى مع تبديل المقاطع. */
  let wanted: number | null = null;

  /**
   * المعروض: **لا جودة غير مؤكدة أبداً**. قبل قراءة جودات المقطع تُعرض
   * الارتفاعات المعلَنة في التحليل نفسه إن كانت حقيقية (`choices_real` — ستيم
   * من المانيفست)، وإلا فـ«الأفضل» + «صوت فقط» فقط. كان السلّم المصطنع
   * (4320…144) يُعرض ما دامت القراءة جارية أو فاشلة، فيبدو 8K متاحاً على
   * صفحة كل ما فيها 1080p (شكوى المالك 2026-11-27).
   */
  function shown(m: VideoMeta): Choice[] {
    if (m.kind !== "playlist") return m.choices;
    if (real.length) return real.filter((c) => c.height == null || c.available !== false);
    if (m.choices_real) return m.choices.filter((c) => c.available !== false);
    return m.choices.filter((c) => c.height == null);
  }

  /** تثبيت جودات مقطع ووضع الرقاقة المختارة فيه ثم رسم السطر وحده. */
  function apply(list: Choice[]): void {
    real = list;
    const m = host.meta();
    if (!m || m.kind !== "playlist") return;
    const next = preferred(shown(m), wanted);
    host.setPicked(next);
    repaintQuality(host.root(), {
      meta: m,
      choices: shown(m),
      picked: next,
      pickedN: host.pickedN(),
      onPick: (c) => board.remember(c),
      act: host.act,
    });
  }

  const board: ChoiceBoard = {
    list() {
      const m = host.meta();
      return m ? shown(m) : [];
    },
    reset() {
      real = [];
      const m = host.meta();
      if (m?.kind !== "playlist") return;
      // انتظار: 1080 كسقف حين تكون الارتفاعات معلَنة فعلاً (‎height<=1080‎ لا
      // يتجاوز المسموح)، وإلا «الأفضل» فلا اختيار غير موجود على الشاشة
      host.setPicked(
        m.choices_real
          ? (m.choices.find((c) => c.height === 1080) ?? bestOf(m))
          : bestOf(m),
      );
    },
    remember(c) {
      wanted = c?.height ?? null;
      host.setPicked(c);
    },
    load() {
      const m = host.meta();
      // الفيديو الواحد يحمل جوداته الحقيقية من التحليل نفسه — لا طلب ثانٍ
      if (!m || m.kind !== "playlist") return;
      const url = host.url();
      const hit = knownChoices.get(url);
      if (hit) {
        apply(hit);
        return;
      }
      void clipChoices(url)
        .then((list) => {
          knownChoices.set(url, list);
          // نتيجة متأخرة بعد تبديل المقطع أو نافذة جديدة — تُنبذ
          if (host.url() !== url || host.meta()?.kind !== "playlist") return;
          apply(list);
        })
        // تعذّر الطلب: يبقى السلّم المعتاد قابلاً للاستخدام (لا سطر مقعّد)
        .catch(() => undefined);
    },
  };
  return board;
}
