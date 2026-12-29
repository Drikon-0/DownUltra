//! أوامر نطاق `steam_*` (المرحلة 5) — ترجمة رقيقة فوق `extractors::steam`.
//! ⚠️ لا منطق تجاري هنا؛ كل السلوك واختباراته في النواة.

use crate::extractors::steam;
use serde_json::Value;

/// استخراج صفحة لعبة Steam: بطاقة اللعبة + المقاطع (مع المدد)
/// كميتاداتا جاهزة لنافذة الاختيار — تُفتح فور اللصق مثل أي رابط آخر.
#[tauri::command]
pub async fn steam_extract(url: String) -> Result<Value, String> {
    let out = steam::extract(&url).await?;
    serde_json::to_value(&out).map_err(|e| e.to_string())
}
