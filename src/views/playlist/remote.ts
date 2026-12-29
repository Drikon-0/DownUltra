/**
 * DownUltra — جانب القائمة في النافذة الرئيسية: تقرأ المقاطع من النواة وتُرسل
 * أوامر التشغيل إلى نافذة المشغّل المنفصلة (لأن التشغيل هناك لا هنا)، وتعرض
 * حالتها الموجزة للتمييز البصري. لا عنصر وسائط في هذه النافذة.
 * ⚠️ موديول مستقل: لا يستورد أي عرض (والعرض هو من يستورده).
 */
import { addClips, clearClips, listClips, localClip, removeClip, type Clip } from "./store";
import type { Track } from "../../lib/ipc/playlist";
import { onPlayerState, sendPlayerCmd } from "./bus";

export interface RemoteState {
  clips: Clip[];
  index: number;
  playing: boolean;
}

class PlaylistRemote {
  private st: RemoteState = { clips: [], index: -1, playing: false };
  private subs = new Set<(s: RemoteState) => void>();
  private wired = false;

  get state(): RemoteState {
    return this.st;
  }

  subscribe(fn: (s: RemoteState) => void): () => void {
    this.wire();
    this.subs.add(fn);
    fn(this.st);
    return () => {
      this.subs.delete(fn);
    };
  }

  /** إعادة قراءة القائمة من النواة (أضافت نافذة الاختيار مقطعاً مثلاً). */
  async refresh(): Promise<void> {
    try {
      const clips = await listClips();
      // نفس المفاتيح بنفس الترتيب = القائمة لم تتغيّر، لا إعادة رسم
      const same =
        clips.length === this.st.clips.length &&
        clips.every((c, i) => c.key === this.st.clips[i]?.key);
      if (!same) this.st.clips = clips;
      this.paint();
    } catch {
      /* معاينة المتصفح بلا نواة */
    }
  }

  /** إضافة ملفات محلية — تعيد عدد المضاف، وتُبلغ المشغّل بالقائمة الجديدة. */
  async add(paths: string[]): Promise<number> {
    const before = this.st.clips.length;
    this.st.clips = await addClips(paths.map(localClip));
    this.paint();
    sendPlayerCmd({ type: "refresh" });
    return Math.max(0, this.st.clips.length - before);
  }

  /** إضافة مقاطع أونلاين دفعة واحدة (لصق قائمة) — تعيد عدد المضاف فعلاً. */
  async addTracks(tracks: Track[]): Promise<number> {
    const before = this.st.clips.length;
    this.st.clips = await addClips(tracks);
    this.paint();
    sendPlayerCmd({ type: "refresh" });
    return Math.max(0, this.st.clips.length - before);
  }

  /** تفريغ القائمة كاملة (بعد تأكيد الواجهة). */
  async clearAll(): Promise<void> {
    try {
      this.st.clips = await clearClips();
    } catch {
      return;
    }
    this.st.index = -1;
    this.paint();
    sendPlayerCmd({ type: "refresh" });
  }

  playAll(): void {
    sendPlayerCmd({ type: "playAll" });
  }

  playAt(index: number): void {
    sendPlayerCmd({ type: "playAt", index });
  }

  /** الحذف من هذه النافذة مباشرة: القائمة تتحدّث فوراً بلا تبديل تبويب. */
  async remove(index: number): Promise<void> {
    const clip = this.st.clips[index];
    if (!clip) return;
    try {
      this.st.clips = await removeClip(clip.key);
    } catch {
      return;
    }
    if (this.st.index >= this.st.clips.length) this.st.index = -1;
    this.paint();
    // المشغّل يقرأ القائمة الجديدة فيتوقّف إن كان المحذوف هو الجاري
    sendPlayerCmd({ type: "refresh" });
  }

  private wire(): void {
    if (this.wired) return;
    this.wired = true;
    onPlayerState((s) => {
      this.st.index = s.index;
      this.st.playing = s.playing;
      this.paint();
      void this.refresh();
    });
  }

  private paint(): void {
    for (const fn of this.subs) fn(this.st);
  }
}

export const remote = new PlaylistRemote();
