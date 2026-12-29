/**
 * DownUltra — نشاط الوظيفة الحقيقي لشريط حالتها (طلب المالك 2026-11-03):
 * كل شريط حالة يقول ما يفعله الآن — تنزيل · قصّ مقطع · ضغط x264 · معالجة —
 * بدل كلمة «جارٍ التحميل» الجامعة التي كانت تخفي القصّ والضغط.
 * ⚠️ موديور مستقل: i18n فقط، والمظهر من components.css.
 */
import { t } from "../lib/i18n";

/** الحد الأدنى من حقول الوظيفة التي يقرؤها النشاط (TuistJob متوافق). */
export interface ActivityInput {
  state: string;
  stage: string | null;
  section: [number, number] | null;
  audio_only: boolean;
  compress_state: string | null;
}

/** مفتاح نشاط الوظيفة، أو null حين لا تكون جارية (تُعرض حالة الطابور العادية). */
export function activityKey(job: ActivityInput): string | null {
  // الضغط يجري بعد اكتمال التنزيل وقد تكون الحالة done — يُقدَّم على غيره
  if (job.compress_state === "running") return "queue.act.compress";
  if (job.state !== "running") return null;
  if (job.stage === "resolve") return "queue.act.resolve";
  // القصّ يمر بمرحلتي download وprocess فكلتاهما «قصّ» من منظور المستخدم
  if (job.section) return "queue.act.clip";
  if (job.audio_only) return "queue.act.audio";
  if (job.stage === "process") return "queue.act.process";
  return "queue.act.download";
}

/** نص النشاط المترجم (فارغ = لا نشاط خاص). */
export function activityLabel(job: ActivityInput): string {
  const key = activityKey(job);
  return key ? t(key) : "";
}
