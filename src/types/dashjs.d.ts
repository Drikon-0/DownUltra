/** أنواع مصغّرة لحزمة dashjs 5 — الحزمة لا تُصدّر أنواعها (package.json بلا types).
 *  نغطّي الوظيفة الوحيدة المستعملة: إرساء مصدر DASH داخل عنصر `<video>`. */
declare module "dashjs" {
  export interface Player {
    initialize(video: HTMLVideoElement, url: string, autoPlay?: boolean): void;
    destroy(): void;
    seek(time: number): void;
    pause(): void;
    play(): void;
  }
  export function MediaPlayer(): { create(): Player };
}
