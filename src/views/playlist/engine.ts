/**
 * DownUltra — محرّك مشغّل البلاي ليست: حالة واحدة تشاركها صفحة القائمة
 * والبطاقة العائمة (نمط إشعار التحميل). عنصر `<video>` واحد يبقى في البطاقة
 * كي لا ينقطع التشغيل عند تبديل التبويبات أو عند طيّ نافذة الفيديو.
 * يدعم المحلي (`media://`) والأونلاين (`download_preview`) بلا تحميل مسبق.
 * ⚠️ بلا DOM هنا: المحرك يحفظ الحالة ويبثّها، والرسم في player.ts/index.ts.
 */
import { attachStream, detachStream, streamUrls } from "../../lib/stream";
import { loadArt } from "./art";
import { attachMedia } from "./media";
import { recoverSource } from "./recover";
import { upgradeStream, warmNext } from "./stream-session";
import {
  RATES,
  STAGES,
  addClips,
  listClips,
  localClip,
  mediaSrc,
  saveSettings,
  type Clip,
  type Repeat,
  type Stage,
} from "./store";
import { initial, type PlayerState } from "./state";
import { viewHeight } from "./view-quality";

export { RATES };
export type { Clip, Repeat };
export type { PlayerState } from "./state";

class PlaylistEngine {
  private st = initial();
  private media: HTMLVideoElement | null = null;
  /** ترتيب التشغيل (قد يكون عشوائياً) — المؤشر `pos` داخله. */
  private order: number[] = [];
  private pos = -1;
  /** رقم طلب التشغيل: نتيجة متأخرة لمقطع غادر تُهمَل. */
  private token = 0;
  /** مقاطع جُرِّبت إعادة محاولتها مرة (رابط جديد / نسخة mp4) فلا حلقة. */
  private retried = new Set<string>();
  /** مصدر الوسائط المتوقّع الآن: خطأ لأصل آخر متأخر يُهمل. */
  private want = "";
  /** هل نريد التشغيل فعلاً؟ (إعادة محاولة عند الجهوزية إن رُفض الأول) */
  private wantPlay = false;
  /** سقف جودة العرض للمقطع الجاري (px) — يرفعه ملء الشاشة إلى 1080. */
  private view = 0;
  /** حلّ رابط بثّ جارٍ: أخطاء الوسائط الآن تخصّ المصدر القديم لا الجديد. */
  private resolving = false;
  private recovering = false;
  private subs = new Set<(s: PlayerState) => void>();

  get state(): PlayerState { return this.st; }

  subscribe(fn: (s: PlayerState) => void): () => void {
    this.subs.add(fn);
    fn(this.st);
    return () => {
      this.subs.delete(fn);
    };
  }

  private emit(save = false): void {
    if (save) {
      saveSettings({
        shuffle: this.st.shuffle,
        repeat: this.st.repeat,
        rate: this.st.rate,
        volume: this.st.volume,
        muted: this.st.muted,
        stage: this.st.stage,
      });
    }
    for (const fn of this.subs) fn(this.st);
  }

  /** ربط عنصر الوسائط الواحد بالبطاقة (يُستدعى مرة عند تركيب المشغّل). */
  attach(el: HTMLVideoElement): void {
    this.media = el;
    attachMedia(el, {
      state: this.st,
      want: () => this.want,
      wants: () => this.wantPlay,
      setWant: (on) => { this.wantPlay = on; },
      busy: () => this.resolving || this.recovering,
      emit: () => this.emit(),
      persist: () => this.emit(true),
      meta: () => this.onMeta(),
      ended: () => this.ended(),
      failed: () => void this.recover(),
    });
  }

  /** إعادة قراءة القائمة من النواة (أضاف مقطعاً من نافذة الاختيار مثلاً). */
  async refresh(): Promise<void> {
    try {
      this.applyList(await listClips());
    } catch {
      /* معاينة المتصفح بلا نواة */
    }
  }

  /** إضافة ملفات محلية (دفعة) — تعيد عدد المضاف. */
  async add(paths: string[]): Promise<number> {
    const before = this.st.clips.length;
    this.applyList(await addClips(paths.map(localClip)));
    return Math.max(0, this.st.clips.length - before);
  }

  playAt(index: number): void {
    if (index < 0 || index >= this.st.clips.length) return;
    const el = this.media;
    const same = el && index === this.st.index && el.getAttribute("src") && !this.st.error;
    if (same) {
      this.st.open = true;
      this.wantPlay = true;
      if (el.paused) void el.play().catch(() => undefined);
      this.emit();
      return;
    }
    this.rebuild(index);
    this.load(index, true);
  }

  playAll(): void {
    if (!this.st.clips.length) return;
    this.rebuild(-1);
    this.pos = 0;
    this.load(this.order[0] ?? 0, true);
  }

  toggle(): void {
    if (this.st.index < 0) {
      this.playAt(0);
      return;
    }
    const el = this.media;
    if (!el) return;
    this.st.open = true;
    // خطأ سابق: الضغط على التشغيل = إعادة محاولة من البداية
    if (this.st.error && this.st.index >= 0) {
      this.load(this.st.index, true);
      return;
    }
    if (!el.getAttribute("src")) {
      this.load(this.st.index, true);
      return;
    }
    if (el.paused) {
      this.wantPlay = true;
      void el.play().catch(() => undefined);
    } else {
      this.wantPlay = false;
      el.pause();
    }
  }

  next(): void {
    this.step(1, false);
  }

  prev(): void {
    const el = this.media;
    // في المقطع الأول لا إعادة من البداية: الرجوع يلتفّ إلى الأخير
    if (el && el.currentTime > 3 && this.pos > 0) {
      this.seek(0);
      return;
    }
    this.step(-1, false);
  }

  seek(time: number): void {
    const el = this.media;
    const max = this.st.dur > 0 ? this.st.dur : time;
    const at = Math.min(Math.max(time, 0), max);
    if (!Number.isFinite(at)) return;
    if (el) {
      try {
        el.currentTime = at;
      } catch {
        /* المقطع لم يصبح قابلاً للبحث بعد */
      }
    }
    this.st.time = at;
    this.emit();
  }

  seekBy(delta: number): void {
    this.seek(this.st.time + delta);
  }

  /** دورة السرعة: تسريع/تبطيء بخطوات ثابتة تُعرض على الزر. */
  cycleRate(): void {
    const nearest = RATES.reduce(
      (best, r) => (Math.abs(r - this.st.rate) < Math.abs(best - this.st.rate) ? r : best),
      RATES[0],
    );
    this.setRate(RATES[(RATES.indexOf(nearest) + 1) % RATES.length]);
  }

  /** سرعة صريحة (اختصار `[` و`]`): تُطبَّق على الفيديو والصوت معاً. */
  setRate(rate: number): void {
    const next = RATES.includes(rate) ? rate : this.st.rate;
    this.st.rate = next;
    if (this.media) this.media.playbackRate = next;
    this.emit(true);
  }

  setVolume(value: number): void {
    const v = Math.min(Math.max(value, 0), 1);
    this.st.volume = v;
    if (v > 0) this.st.muted = false;
    if (this.media) {
      this.media.volume = v;
      this.media.muted = this.st.muted;
    }
    this.emit(true);
  }

  toggleMute(): void {
    const muted = !(this.st.muted || this.st.volume === 0);
    this.st.muted = muted;
    if (this.media) this.media.muted = muted;
    if (!muted && this.st.volume === 0) this.setVolume(0.6);
    this.emit(true);
  }

  toggleShuffle(): void {
    this.st.shuffle = !this.st.shuffle;
    this.rebuild(this.st.index);
    this.emit(true);
  }

  cycleRepeat(): void {
    this.st.repeat =
      this.st.repeat === "off" ? "all" : this.st.repeat === "all" ? "one" : "off";
    this.emit(true);
  }

  /** دورة المسرح: فيديو ← قرص عائم ← قرص ملصق ← إغلاق (طلب المالك). */
  cycleStage(): void {
    this.setStage(STAGES[(STAGES.indexOf(this.st.stage) + 1) % STAGES.length]);
  }
  setStage(stage: Stage): void {
    if (this.st.stage === stage) return;
    this.st.stage = stage;
    this.emit(true);
  }

  close(): void {
    // إلغاء أي بثّ لم يصل بعد: لا يبدأ صوت بعد إغلاق البطاقة
    this.token += 1;
    this.wantPlay = false;
    this.media?.pause();
    this.st.open = false;
    this.emit();
  }

  /** إيقاف كامل: لا صوت، لا بثّ، لا طلب معلّق (المقطع الجاري حُذف مثلاً). */
  private stopPlayback(): void {
    this.token += 1;
    this.wantPlay = false;
    this.want = "";
    this.media?.pause();
    detachStream();
    this.media?.removeAttribute("src");
    Object.assign(this.st, { open: false, playing: false, time: 0, dur: 0, error: null });
  }

  // ── الداخل ──────────────────────────────────────────────────────────────

  /** تطبيق قائمة جديدة من النواة مع الحفاظ على المقطع الحالي إن بقي. */
  private applyList(clips: Clip[], keep?: string | null): void {
    const current = this.st.index >= 0 ? (this.st.clips[this.st.index]?.key ?? null) : null;
    const key = keep !== undefined ? keep : current;
    const before = this.st.clips.length;
    this.st.clips = clips;
    const idx = key ? clips.findIndex((c) => c.key === key) : -1;
    if (key && idx < 0 && before > 0) {
      // المقطع الجاري اختفى من النواة (حُذف من صفحة القائمة): توقّف ولا ننتقل
      this.stopPlayback();
      this.st.index = -1;
    } else {
      this.st.index =
        keep === null || !clips.length
          ? -1
          : idx >= 0
            ? idx
            : Math.min(Math.max(this.st.index, 0), clips.length - 1);
    }
    this.rebuild(this.st.index);
    // قائمة تغيّرت: خطأ القائمة السابقة لا يخصّ الجديدة (كان يبقى بعد حذفها)
    if (before !== clips.length || key !== (clips[this.st.index]?.key ?? null)) {
      this.st.error = null;
    }
    if (!clips.length) Object.assign(this.st, { open: false, playing: false, time: 0, dur: 0 });
    this.emit();
  }

  private load(index: number, autoplay: boolean): void {
    const clip = this.st.clips[index];
    if (!clip) return;
    this.st.index = index;
    this.st.open = true;
    this.st.time = 0;
    this.st.dur = clip.dur ?? 0;
    this.st.wave = null;
    this.st.poster = null;
    this.st.error = null;
    this.wantPlay = autoplay;
    this.want = "";
    this.view = viewHeight();
    this.token += 1;
    const token = this.token;
    this.emit();
    void loadArt(clip, () => token === this.token, {
      poster: (src) => { this.st.poster = src; this.emit(); },
      wave: (bars) => { this.st.wave = bars; this.emit(); },
    });

    const el = this.media;
    if (!el) return;
    el.pause();
    detachStream();
    el.removeAttribute("src");
    // تفريغ المسار القديم: بلا load() قد تصل أحداث error متأخرة للمقطع السابق
    el.load();
    el.playbackRate = this.st.rate;
    el.volume = this.st.volume;
    el.muted = this.st.muted;
    if (clip.kind === "local") {
      // ملف محلي: لا crossOrigin (كان يمنع media:// من العمل في WebView2)
      el.removeAttribute("crossorigin");
      const src = mediaSrc(clip.path ?? "");
      if (!src) {
        this.st.error = "plp.nobackend";
        this.emit();
        return;
      }
      this.want = src;
      el.src = src;
      if (autoplay) void el.play().catch(() => undefined);
      this.emit();
      return;
    }
    void this.openStream(clip, token, autoplay);
  }

  /** بثّ الأونلاين: رابط الفيديو + الصوت المنفصل (أو dashjs) بلا تنزيل. */
  private async openStream(clip: Clip, token: number, autoplay: boolean): Promise<void> {
    this.resolving = true;
    try {
      const urls = await streamUrls(clip.url ?? "", viewHeight());
      if (token !== this.token || !this.media) return;
      this.want = urls.video;
      await attachStream(this.media, urls, true);
      if (token !== this.token || !this.media) return;
      this.media.playbackRate = this.st.rate;
      this.media.volume = this.st.volume;
      this.media.muted = this.st.muted;
      if (autoplay) void this.media.play().catch(() => undefined);
      this.emit();
      // لا موجة أونلاين هنا: كانت ffmpeg تقرأ البثّ كاملاً أثناء التشغيل
      // فتزاحم الشبكة وتقطع الصوت. الموجة الحقيقية للملفات المحلية فقط.
      warmNext(this.st.clips, this.order, this.pos, () => this.st.open);
    } catch {
      if (token !== this.token) return;
      // البثّ السابق قد يكون ما زال يعمل: لا نُظهر خطأً كاذباً
      if (this.media?.getAttribute("src")) return;
      this.st.error = "plp.err";
      this.st.playing = false;
      this.emit();
    } finally {
      if (token === this.token) this.resolving = false;
    }
  }

  /** رفع جودة العرض لمقطع أونلاين جارٍ (ملء الشاشة) بلا فقد الموضع. */
  async upgrade(height: number): Promise<void> {
    const clip = this.st.clips[this.st.index];
    const el = this.media;
    if (!clip || clip.kind !== "online" || !el || !this.st.open || this.view >= height) return;
    this.view = height;
    // قد يُطلب التكبير قبل وصول البثّ: نحافظ على رغبة التشغيل الأصلية
    this.wantPlay = !el.paused || this.wantPlay;
    const token = (this.token += 1);
    this.resolving = true;
    await upgradeStream({
      clip,
      media: el,
      height,
      rate: this.st.rate,
      volume: this.st.volume,
      muted: this.st.muted,
      alive: () => token === this.token && this.media === el,
      attach: (video) => { this.want = video; },
      play: this.wantPlay,
    });
    if (token === this.token) this.resolving = false;
  }

  /** استرداد بعد فشل الوسائط: رابط بثّ جديد للأونلاين، ونسخة MP4 مؤقتة
   *  للملف المحلي (حاوية MKV/AVI أو ترميز لا يفهمه WebView2). */
  private async recover(): Promise<void> {
    const clip = this.st.clips[this.st.index];
    const el = this.media;
    if (!clip || !el || this.recovering) return;
    this.recovering = true;
    const token = this.token;
    const ok = await recoverSource({
      clip,
      media: el,
      retried: this.retried,
      alive: () => token === this.token && this.media === el,
      prep: () => { this.st.error = "plp.prep"; this.emit(); },
      apply: () => { el.playbackRate = this.st.rate; el.volume = this.st.volume; el.muted = this.st.muted; },
    });
    this.recovering = false;
    if (token !== this.token) return;
    if (!ok) {
      this.fail();
      return;
    }
    this.want = el.currentSrc || this.want;
    this.st.error = null;
    this.emit();
  }

  private fail(): void {
    this.wantPlay = false;
    this.st.error = "plp.err";
    // لا نُعلن «توقّفاً» إن كان الصوت يعمل فعلاً (خطأ مسار لا يوقف التشغيل)
    if (this.media?.paused) this.st.playing = false;
    this.emit();
  }

  private onMeta(): void {
    const el = this.media;
    if (!el) return;
    const clip = this.st.clips[this.st.index];
    if (clip && Number.isFinite(el.duration) && el.duration > 0) {
      clip.dur = el.duration;
      this.st.dur = el.duration;
    }
    this.emit();
  }

  private ended(): void {
    if (this.st.repeat === "one") {
      this.seek(0);
      void this.media?.play().catch(() => undefined);
      return;
    }
    this.step(1, true);
  }

  private step(dir: 1 | -1, auto: boolean): void {
    const total = this.order.length;
    if (!total) return;
    let next = this.pos + dir;
    if (next < 0 || next >= total) {
      if (auto) {
        if (this.st.repeat !== "all") {
          this.st.playing = false;
          this.st.time = this.st.dur;
          this.emit();
          return;
        }
        this.rebuild(-1);
        next = 0;
      } else {
        // التنقّل اليدوي يلتفّ دائماً: بعد الأخير الأول، وقبل الأول الأخير
        if (this.st.repeat === "all") this.rebuild(-1);
        next = dir === 1 ? 0 : total - 1;
      }
    }
    this.pos = Math.min(Math.max(next, 0), this.order.length - 1);
    this.load(this.order[this.pos], true);
  }

  /** إعادة بناء ترتيب التشغيل حول `focus` (‎-1‎ = من البداية). */
  private rebuild(focus: number): void {
    const n = this.st.clips.length;
    if (!this.st.shuffle) {
      this.order = Array.from({ length: n }, (_, i) => i);
      this.pos = focus >= 0 && focus < n ? this.order.indexOf(focus) : -1;
      return;
    }
    const rest = Array.from({ length: n }, (_, i) => i).filter((i) => i !== focus);
    for (let i = rest.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }
    this.order = focus >= 0 && focus < n ? [focus, ...rest] : rest;
    this.pos = this.order.length ? 0 : -1;
  }
}

/** مفرد التطبيق — الصفحة والبطاقة تتشاركانه. */
export const player = new PlaylistEngine();
