/**
 * DownUltra — نسخ نص إلى الحافظة (رابط التحميل مثلاً).
 * ⚠️ مشترك: كل عرض يستورده من components/ — لا يستورد عرضاً آخر.
 * الفشل لا يرمي استثناءً: القارئ يقرّر الرسالة بنفسه.
 * احتياطي `execCommand`: بعض سياقات WebView ترفض واجهة الحافظة بلا إذن،
 * والتحديد المؤقت يعمل دائماً (نفس ما تفعله المتصفحات القديمة).
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return legacyCopy(text);
  }
}

function legacyCopy(text: string): boolean {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.cssText = "position:fixed;top:-1000px;opacity:0";
  document.body.appendChild(area);
  try {
    area.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
  }
}
