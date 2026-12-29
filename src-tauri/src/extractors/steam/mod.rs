//! مستخرج Steam (المرحلة 5) — إعادة كتابة نظيفة (clean-room) لسلوك
//! `steam_extractor.js` القديم: صفحة المتجر + واجهة `appdetails` ← بطاقة لعبة
//! + مقاطع (أفلام المتجر + مقاطع وصف الصفحة) مع مدة كل مقطع من مانيفست DASH/HLS.
//! التحليل الخالص واختباراته في `parse`؛ هذا الملف التنفيذ الشبكي فقط.
//! ⚠️ نقي (بلا tauri).

mod manifest;
mod parse;

pub use manifest::*;
pub use parse::*;

use serde_json::Value;
use tokio::task::JoinSet;

/// متصفّح حقيقي: Steam يرفض الطلبات الافتراضية أحياناً.
const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) \
     AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36";

fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .user_agent(USER_AGENT)
        .build()
        .map_err(|e| e.to_string())
}

async fn get_text(client: &reqwest::Client, url: &str) -> Result<String, String> {
    let resp = client.get(url).send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("http {}", resp.status()));
    }
    resp.text().await.map_err(|e| e.to_string())
}

/// قراءة مدة كل مقطع **وارتفاعاته الحقيقية** من مانيفسته — متوازٍ ومهلة قصيرة.
async fn probe_manifests(
    client: &reqwest::Client,
    clips: &[SteamClip],
) -> Vec<(usize, Option<f64>, Vec<u64>)> {
    let mut set = JoinSet::new();
    for (i, c) in clips.iter().enumerate() {
        let Some(manifest) = c.manifest.clone() else {
            continue;
        };
        let client = client.clone();
        set.spawn(async move {
            let body = get_text(&client, &manifest).await.ok();
            let duration = body
                .as_deref()
                .and_then(|b| duration_from_manifest(&manifest, b));
            let heights = body
                .as_deref()
                .map(|b| manifest_heights(&manifest, b))
                .unwrap_or_default();
            (i, duration, heights)
        });
    }
    let mut out = Vec::new();
    while let Some(r) = set.join_next().await {
        if let Ok(x) = r {
            out.push(x);
        }
    }
    out
}

/// تضميد مجموعة صور إلى data-URLs — متوازٍ؛ ما يفشل يبقى رابطه الأصلي دون إخفاق.
async fn inline_thumbs(
    urls: Vec<String>,
) -> std::collections::HashMap<String, String> {
    let mut set = JoinSet::new();
    for u in urls {
        set.spawn(async move {
            let data = crate::core::analyze::fetch_image_data_url(&u).await;
            (u, data)
        });
    }
    let mut out = std::collections::HashMap::new();
    while let Some(r) = set.join_next().await {
        if let Ok((u, Ok(d))) = r {
            out.insert(u, d);
        }
    }
    out
}

/// الاستخراج الكامل — كل المسارات متوازية من اللحظة الأولى لتقليص زمن اللصق:
/// الصفحة (للبديل HTML) ∥ الواجهة ← المدد ∥ تضميد الصور ← فلترة ← ميتاداتا.
/// فشل الصفحة لا يُسقط الأفلام؛ فشل الواجهة أو خلوّ المقاطع = خطأ صريح.
pub async fn extract(url: &str) -> Result<SteamExtract, String> {
    let app_id = extract_app_id(url).ok_or("not a Steam app link (…/app/…)")?;
    // نطاق محكم: لا جلب إلا من نطاق Steam نفسه (منع SSRF من رابط مُحقون)
    if !url.to_ascii_lowercase().contains("steampowered.com") {
        return Err("link is not on store.steampowered.com".into());
    }
    let client = http_client()?;
    let api_url =
        format!("https://store.steampowered.com/api/appdetails?appids={app_id}&l=english");

    // الصفحة تبدأ فوراً وتتعرّج مع الواجهة (تُلغى لاحقاً إن لم تُحتج)
    let pc = client.clone();
    let pu = url.to_string();
    let page_task = tokio::spawn(async move { get_text(&pc, &pu).await });

    let api_json = get_text(&client, &api_url)
        .await
        .map_err(|e| format!("Steam API failed: {e}"))?;
    let api: Value =
        serde_json::from_str(&api_json).map_err(|e| format!("bad Steam response: {e}"))?;
    let mut game =
        parse_game_info(&api, &app_id).ok_or("Steam returned no data for this app")?;

    // أولاً: أفلام الواجهة (تسمية صحيحة + مدة من المانيفست)
    let mut clips = collect_clips(&api, "", &app_id);
    if clips.is_empty() {
        // لا أفلام ← ننتظر الصفحة ونقرأ مقاطع الوصف منها (بديل)
        if let Ok(Ok(html)) = page_task.await {
            clips = collect_clips(&api, &html, &app_id);
        }
    } else {
        page_task.abort();
    }
    clips.truncate(MAX_CLIPS);
    if clips.is_empty() {
        return Err("no videos found on this Steam page".into());
    }

    // تضميد كل الصور معاً — انطلق مع قراءة المدد لا بعدها (زمن اللصق = الأكبر لا المجموع)
    let mut images: Vec<String> = Vec::new();
    if !game.header_image.is_empty() {
        images.push(game.header_image.clone());
    }
    for c in &clips {
        if let Some(t) = &c.thumbnail {
            images.push(t.clone());
        }
    }
    images.sort();
    images.dedup();
    let thumbs_task = tokio::spawn(inline_thumbs(images));

    let mut heights: Vec<u64> = Vec::new();
    for (i, d, hs) in probe_manifests(&client, &clips).await {
        if let Some(x) = d {
            clips[i].duration_secs = Some(x);
        }
        heights.extend(hs);
    }
    heights.sort_unstable_by(|a, b| b.cmp(a));
    heights.dedup();
    let mut clips = filter_short(clips);
    if clips.is_empty() {
        return Err("all videos on this page are shorter than 5 seconds".into());
    }
    let inlined = thumbs_task.await.unwrap_or_default();

    if let Some(d) = inlined.get(&game.header_image) {
        game.header_image = d.clone();
    }
    let fallback = non_empty(&game.header_image);
    for c in &mut clips {
        let replaced = c.thumbnail.as_ref().and_then(|t| inlined.get(t)).cloned();
        if let Some(d) = replaced {
            c.thumbnail = Some(d);
        }
        let live = c
            .thumbnail
            .as_deref()
            .map_or(false, |t| t.starts_with("data:") || t.starts_with("http"));
        if !live {
            c.thumbnail = fallback.clone();
        }
    }

    let store_url = format!("https://store.steampowered.com/app/{}/", game.app_id);
    let meta = build_meta(&game, &clips, &heights, &store_url);
    Ok(SteamExtract { game, meta })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// فحص شبكة حقيقي على Steam (يُستدعى صراحة):
    /// `cargo test live_steam -- --ignored --nocapture`
    /// الهدف افتراضي Portal 2 ويُغيَّر بمتغيّر البيئة `STEAM_URL` (تشخيص).
    #[tokio::test]
    #[ignore = "شبكة حقيقية — يُستدعى صراحة"]
    async fn live_steam_extraction_for_known_app() {
        let url = std::env::var("STEAM_URL").unwrap_or_else(|_| {
            "https://store.steampowered.com/app/620/Portal_2/".to_string()
        });
        let t0 = std::time::Instant::now();
        let out = extract(&url).await.expect("الاستخراج من Steam المباشر");
        eprintln!(
            "steam: {} — {} entries in {} ms",
            out.game.name,
            out.meta.entries.len(),
            t0.elapsed().as_millis()
        );
        for e in &out.meta.entries {
            eprintln!("  [{}] {} — {:?}", e.id, e.title, e.duration_secs);
        }
        let ids: Vec<&str> = out.meta.choices.iter().map(|c| c.id.as_str()).collect();
        eprintln!("  qualities: {}", ids.join(", "));
        assert!(
            !out.meta.entries.is_empty(),
            "لا يمكن فتح نافذة بلا مقاطع"
        );
        let thumb = out.meta.thumbnail.as_deref().unwrap_or("");
        assert!(
            thumb.starts_with("data:") || thumb.starts_with("http"),
            "صورة اللعبة مضمّنة أو رابط صالح"
        );
    }
}
