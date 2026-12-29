/**
 * DownUltra — لوحة الإعدادات الكاملة (درج منزلق على يمين المشغّل، طويل
 * وقابل للتمرير): كل إعدادات نسخة المالك — الشكل والقطاعات، الطبقات الثلاث
 * (لون · نمط · عرض · إزاحة)، تغطية الباس وأقواسه، الالتقاط والحساسية
 * والتباين، الحركة والانفصال اللوني — إضافةً إلى الشفافية والمقاس وجودة
 * العرض. القيم في `disc-prefs.ts` وتُقرأ حيّة، والدرج يُفتح من زر الترس.
 */
import { esc } from "../../components/format";
import { icons } from "../../components/icons";
import { t } from "../../lib/i18n";
import { VIEW_HEIGHTS, viewHeight, setViewHeight, type ViewHeight } from "./view-quality";
import {
  BASS_COVERAGES,
  LAYER_STYLES,
  RING_LAYOUTS,
  SECTOR_ORDERS,
  VISUALIZERS,
  discTuning,
  resetDiscPrefs,
  setDiscLayer,
  setDiscPrefs,
  type DiscLayer,
  type DiscPrefs,
  type LayerName,
  type LayerStyle,
} from "./disc-prefs";
import { AUTO_KEYS, autoLive } from "./disc-live";

/** صفّ شريط: عنوان + قيمة حالية + شريط تمرير. */
function rng(
  key: string,
  label: string,
  min: number,
  max: number,
  step: number,
  dec = 0,
  suffix = "",
  mult = 1,
): string {
  return `
    <label class="plx-fld">
      <span class="plx-fld-h"><span>${esc(label)}</span><span class="plx-v" data-v="${key}"></span></span>
      <input class="plx-rng" type="range" data-disc="${key}" min="${min}" max="${max}" step="${step}"
        data-dec="${dec}" data-suffix="${esc(suffix)}" data-mult="${mult}"
        aria-label="${esc(label)}" title="${esc(label)}" />
    </label>`;
}

/** صفّ شريط لخاصية طبقة (data-layer/data-field). */
function lrng(
  layer: LayerName,
  field: "width" | "offset",
  label: string,
  min: number,
  max: number,
  step: number,
): string {
  const key = `${layer}.${field}`;
  return `
    <label class="plx-fld">
      <span class="plx-fld-h"><span>${esc(label)}</span><span class="plx-v" data-v="${key}"></span></span>
      <input class="plx-rng" type="range" data-layer="${layer}" data-field="${field}"
        min="${min}" max="${max}" step="${step}" data-dec="1" data-suffix="px"
        aria-label="${esc(label)}" title="${esc(label)}" />
    </label>`;
}

function sel(key: string, label: string, options: Array<[string, string]>): string {
  return `
    <label class="plx-fld">
      <span class="plx-fld-h"><span>${esc(label)}</span></span>
      <select class="plx-select" data-disc="${key}" aria-label="${esc(label)}" title="${esc(label)}">
        ${options.map(([v, text]) => `<option value="${esc(v)}">${esc(text)}</option>`).join("")}
      </select>
    </label>`;
}

function chk(attrs: string, label: string): string {
  return `<label class="plx-chk"><input type="checkbox" ${attrs} /><span>${esc(label)}</span></label>`;
}

/** نمط الطيف لكل الطبقات دفعةً واحدة (أعمدة · خط · موجات). */
function allStyle(): string {
  return `
    <label class="plx-fld">
      <span class="plx-fld-h"><span>${esc(t("plp.d.allStyle"))}</span></span>
      <select class="plx-select" data-all="style" aria-label="${esc(t("plp.d.allStyle"))}"
        title="${esc(t("plp.d.allStyle"))}">
        ${styleOptions().map(([v, text]) => `<option value="${esc(v)}">${esc(text)}</option>`).join("")}
      </select>
    </label>`;
}

function styleOptions(): Array<[string, string]> {
  const names: Record<LayerStyle, string> = {
    "filled-wave": t("plp.d.style.fill"),
    bars: t("plp.d.style.bars"),
    line: t("plp.d.style.line"),
  };
  return LAYER_STYLES.map((s) => [s, names[s]]);
}

/** كتلة طبقة: تمكين · لون · نمط · عرض · إزاحة. */
function layerBlock(name: LayerName, label: string): string {
  return `
    <div class="plx-layer">
      ${chk(`data-layer="${name}" data-field="enabled"`, label)}
      <div class="plx-layer-row">
        <input class="plx-color" type="color" data-layer="${name}" data-field="color"
          aria-label="${esc(t("plp.d.color"))}" title="${esc(t("plp.d.color"))}" />
        <select class="plx-select" data-layer="${name}" data-field="style"
          aria-label="${esc(t("plp.d.style"))}" title="${esc(t("plp.d.style"))}">
          ${styleOptions().map(([v, text]) => `<option value="${v}">${esc(text)}</option>`).join("")}
        </select>
      </div>
      ${lrng(name, "width", t("plp.d.width"), 0.5, 8, 0.1)}
      ${lrng(name, "offset", t("plp.d.offset"), -6, 28, 1)}
    </div>`;
}

/** الدرج كاملاً — يُركَّب داخل `.plx` فوق البطاقة. */
export function settingsPanel(): string {
  const layouts: Record<string, string> = {
    complementary: t("plp.d.layout.complementary"),
    layered: t("plp.d.layout.layered"),
  };
  const orders: Record<string, string> = {
    "high-bass-mid": t("plp.d.order.high"),
    "bass-mid-high": t("plp.d.order.bass"),
    "mid-bass-high": t("plp.d.order.mid"),
  };
  const coverage: Record<string, string> = {
    "upper-split": t("plp.d.cov.split"),
    "top-arc": t("plp.d.cov.top"),
    sides: t("plp.d.cov.sides"),
    full: t("plp.d.cov.full"),
  };
  return `
    <aside class="plx-set" aria-hidden="true" aria-label="${esc(t("plp.settings"))}">
      <div class="plx-set-top">
        <span class="plx-set-title">${esc(t("plp.settings"))}</span>
        <button class="plx-auto" type="button" data-auto-toggle aria-pressed="true"
          title="${esc(t("plp.d.auto"))}" aria-label="${esc(t("plp.d.auto"))}">
          <span>${esc(t("plp.d.autoBtn"))}</span>
        </button>
        <button class="plx-ico plx-set-close" type="button"
          aria-label="${esc(t("plp.close"))}" title="${esc(t("plp.close"))}">${icons.xMark}</button>
      </div>
      <div class="plx-set-scroll">
        <p class="plx-set-group">${esc(t("plp.g.window"))}</p>
        <label class="plx-fld">
          <span class="plx-fld-h"><span>${esc(t("plp.opacity"))}</span><span class="plx-alpha-val">100%</span></span>
          <input class="plx-alpha plx-rng" type="range" min="40" max="100" step="1"
            aria-label="${esc(t("plp.opacity"))}" title="${esc(t("plp.opacity"))}" />
        </label>
        <div class="plx-fld">
          <span class="plx-fld-h"><span>${esc(t("plp.size"))}</span><span class="plx-scale-val">100%</span></span>
          <span class="plx-scale-row">
            <input class="plx-scale plx-rng" type="range" min="70" max="250" step="1"
              aria-label="${esc(t("plp.size"))}" title="${esc(t("plp.size"))}" />
            <button class="plx-scale-apply" type="button" data-scale-apply disabled
              aria-label="${esc(t("plp.size.apply"))}" title="${esc(t("plp.size.apply"))}">${icons.check}</button>
          </span>
        </div>
        <label class="plx-fld">
          <span class="plx-fld-h"><span>${esc(t("plp.viewQuality"))}</span>
            <span class="plx-vq-hint">${esc(t("plp.viewQualityHint"))}</span></span>
          <select class="plx-vq plx-select" aria-label="${esc(t("plp.viewQuality"))}"
            title="${esc(t("plp.viewQualityHint"))}">
            ${VIEW_HEIGHTS.map((h) => `<option value="${h}">${h}p</option>`).join("")}
          </select>
        </label>

        <p class="plx-set-group">${esc(t("plp.g.shape"))}</p>
        ${sel("visualizer", t("plp.d.viz"),
          VISUALIZERS.map((v) => [v, v === "cube" ? t("plp.d.viz.cube") : t("plp.d.viz.disc")]))}
        ${allStyle()}
        ${chk('data-all="show"', t("plp.d.allShow"))}
        ${sel("ringLayout", t("plp.d.layout"), RING_LAYOUTS.map((v) => [v, layouts[v]]))}
        ${rng("barCount", t("plp.d.bars"), 32, 160, 4)}
        ${sel("sectorOrder", t("plp.d.order"), SECTOR_ORDERS.map((v) => [v, orders[v]]))}
        ${rng("topSectorSpan", t("plp.d.topSpan"), 30, 130, 1, 0, "°")}
        ${rng("sectorBlend", t("plp.d.blend"), 0, 30, 1, 0, "°")}
        ${chk('data-disc="mirror"', t("plp.d.mirror"))}
        ${chk('data-disc="showInnerWave"', t("plp.d.inner"))}
        ${chk('data-disc="showVinylGrooves"', t("plp.d.grooves"))}

        <p class="plx-set-group">${esc(t("plp.g.layers"))}</p>
        ${layerBlock("bass", t("plp.d.bass"))}
        ${layerBlock("mid", t("plp.d.mid"))}
        ${layerBlock("high", t("plp.d.high"))}

        <p class="plx-set-group">${esc(t("plp.g.bass"))}</p>
        ${sel("bassCoverage", t("plp.d.coverage"), BASS_COVERAGES.map((v) => [v, coverage[v]]))}
        ${rng("bassLobeCount", t("plp.d.lobes"), 2, 8, 2)}
        ${rng("bassArcSpan", t("plp.d.arc"), 40, 330, 2, 0, "°")}
        ${rng("bassSplitGap", t("plp.d.gap"), 0, 0.82, 0.02, 2)}
        ${rng("bassRotation", t("plp.d.rotation"), -180, 180, 5, 0, "°")}
        ${rng("bassMaxHz", t("plp.d.bassMax"), 60, 300, 5, 0, " Hz")}

        <p class="plx-set-group">${esc(t("plp.g.tune"))}</p>
        ${rng("sensitivity", t("plp.d.sens"), 0.4, 3, 0.05, 2)}
        ${rng("smoothing", t("plp.d.smooth"), 0, 0.95, 0.05, 2)}
        ${rng("contrastCurve", t("plp.d.contrast"), 1, 3.2, 0.05, 2)}
        ${rng("noiseGate", t("plp.d.gate"), 0, 0.3, 0.01, 2)}
        ${rng("bassGain", t("plp.d.bassGain"), 0.5, 3.5, 0.05, 2)}
        ${rng("bassDecay", t("plp.d.bassDecay"), 1, 10, 0.1, 1)}
        ${rng("midGain", t("plp.d.midGain"), 0.3, 2.5, 0.05, 2)}
        ${rng("highGain", t("plp.d.highGain"), 0.3, 2.5, 0.05, 2)}

        <p class="plx-set-group">${esc(t("plp.g.motion"))}</p>
        ${rng("rpm", t("plp.discSpin"), 0, 60, 1, 0, " RPM")}
        ${rng("pulse", t("plp.discPulse"), 0, 200, 5, 0, "%", 100)}
        ${rng("kickPulse", t("plp.d.kick"), 0, 2.5, 0.05, 2)}

        <p class="plx-set-group">${esc(t("plp.g.cube"))}</p>
        ${sel("cubeFaceMode", t("plp.d.cubeFace"), [
          ["neon", t("plp.d.cubeFaceNeon")],
          ["thumbnail", t("plp.d.cubeFaceThumb")],
        ])}
        ${sel("cubeTextureMapping", t("plp.d.cubeMap"), [
          ["split-3x3", t("plp.d.cubeMapGrid")],
          ["per-cubie", t("plp.d.cubeMapCubie")],
        ])}
        ${chk('data-disc="cubeTurns"', t("plp.d.cubeTurns"))}
        ${chk('data-disc="cubeMeters"', t("plp.d.cubeMeters"))}
        ${rng("cubeRotation", t("plp.d.cubeRotation"), 0, 1.4, 0.02, 2)}
        ${rng("cubeGlow", t("plp.d.cubeGlow"), 0.3, 2.5, 0.05, 2)}
        ${rng("cubeSplit", t("plp.d.cubeSplit"), 0, 1, 0.02, 2)}
        ${rng("cubeZoom", t("plp.d.cubeZoom"), 0, 0.5, 0.01, 2)}
        ${rng("cubeScale", t("plp.d.cubeScale"), 0.6, 1.4, 0.01, 2)}
        ${chk('data-disc="cubeHalo"', t("plp.d.cubeHalo"))}
        ${chk('data-disc="cubeStars"', t("plp.d.cubeStars"))}
        ${chk('data-disc="rgbSplitEnabled"', t("plp.discRgb"))}
        ${rng("rgbSplitIntensity", t("plp.d.intensity"), 0, 2, 0.05, 2)}
        ${rng("rgbSplitOpacity", t("plp.d.rgbOpacity"), 0, 1, 0.05, 2)}
        <button class="plx-reset" type="button" data-disc-reset>${icons.reset}<span>${esc(t("plp.d.reset"))}</span></button>
      </div>
    </aside>`;
}

/** عرض رقم الشريط بصيغته (القيمة في الحقل معروضة أصلاً؛ suffix للوحدة). */
function value(input: HTMLInputElement): string {
  const dec = Number(input.dataset.dec ?? 0);
  return `${Number(input.value).toFixed(dec)}${input.dataset.suffix ?? ""}`;
}

/** معامل العرض↔التخزين (النبض يُعرض نسبةً 0–200% ويُخزّن 0–2). */
function multOf(input: HTMLInputElement): number {
  return Number(input.dataset.mult ?? 1) || 1;
}

function paint(input: HTMLInputElement): void {
  const key = input.dataset.layer
    ? `${input.dataset.layer}.${input.dataset.field ?? ""}`
    : (input.dataset.disc ?? "");
  const holder = input.closest(".plx-set")?.querySelector<HTMLElement>(`[data-v="${key}"]`);
  if (holder) holder.textContent = value(input);
}

function color(name: LayerName, field: keyof DiscLayer): string {
  return discTuning().layers[name][field] as string;
}

/** مفاتيح يعدّلها التلقائي — سحب شريط منها يعني تحكّماً يدوياً. */
const AUTO_SET = new Set<string>(AUTO_KEYS);

/**
 * عرض قيم التلقائي الحيّة في شرائح قسم الالتقاط: أثناء الدوران تُرى الحساسية
 * والتباين والبوابة والمعايرات تتغيّر وتُضخّم فعلاً (لا قيم المستخدم المجمّدة).
 */
function syncLive(panel: HTMLElement, on: boolean): void {
  for (const key of AUTO_KEYS) {
    const input = panel.querySelector<HTMLInputElement>(`.plx-rng[data-disc="${key}"]`);
    if (!input) continue;
    input.classList.toggle("live", on);
    if (on) input.value = String(Number((autoLive[key] * multOf(input)).toFixed(2)));
    const holder = panel.querySelector<HTMLElement>(`[data-v="${key}"]`);
    if (holder) {
      holder.textContent = value(input);
      holder.classList.toggle("live", on);
    }
  }
}

const LAYERS: readonly LayerName[] = ["bass", "mid", "high"];

/** زر الأوتو: مضغوط = الضبط التلقائي يعمل (الافتراضي). */
function syncAuto(panel: HTMLElement, on: boolean): void {
  const btn = panel.querySelector<HTMLElement>("[data-auto-toggle]");
  if (!btn) return;
  btn.setAttribute("aria-pressed", String(on));
  btn.classList.toggle("on", on);
}

/**
 * إتاحة عناصر التخطيط المرتّب: تغطية الباس وأقواسه وعكس نصفه لا تعني شيئاً
 * في المسار الملحوم — فتُعطَّل وتُخفَّت بدل أن تبدو أشرطة لا تفعل شيئاً.
 */
const LAYERED_ONLY = ["bassCoverage", "bassLobeCount", "bassSplitGap", "mirror"] as const;
/** إعدادات لا تعني شيئاً إلا في وضع المكعّب. */
const CUBE_ONLY = [
  "cubeRotation",
  "cubeSplit",
  "cubeZoom",
  "cubeScale",
  "cubeHalo",
  "cubeStars",
  "cubeTurns",
  "cubeMeters",
  "cubeFaceMode",
  "cubeTextureMapping",
] as const;

function syncAvailability(panel: HTMLElement, layered: boolean): void {
  for (const key of LAYERED_ONLY) {
    const field = panel.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-disc="${key}"]`);
    if (!field) continue;
    field.disabled = !layered;
    field.title = layered ? "" : t("plp.d.onlyLayered");
    field.closest(".plx-fld")?.classList.toggle("na", !layered);
  }
  // في الملحوم موضع الطبقات موحّد حول القرص، فإزاحتها لا تعني شيئاً (كالمرجع)
  panel
    .querySelectorAll<HTMLInputElement>('.plx-rng[data-layer][data-field="offset"]')
    .forEach((field) => {
      field.disabled = !layered;
      field.title = layered ? "" : t("plp.d.onlyLayered");
      field.closest(".plx-fld")?.classList.toggle("na", !layered);
    });
}

/** الحقول التي تعمل في وضع المكعّب وحده تُطفأ في وضع القرص بدل أن تُبدو كاذبة. */
function syncCubeFields(panel: HTMLElement, cube: boolean): void {
  for (const key of CUBE_ONLY) {
    const field = panel.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-disc="${key}"]`);
    if (!field) continue;
    field.disabled = !cube;
    field.closest(".plx-fld, .plx-chk")?.classList.toggle("na", !cube);
  }
}

/** تعبئة كل عناصر اللوحة من التفضيلات الحالية. */
export function applySettings(el: HTMLElement): void {
  const p = discTuning();
  const panel = el.querySelector<HTMLElement>(".plx-set");
  if (!panel) return;
  panel.querySelectorAll<HTMLInputElement>(".plx-rng[data-disc]").forEach((input) => {
    const key = input.dataset.disc as keyof DiscPrefs;
    input.value = String(Number(p[key]) * multOf(input));
    paint(input);
  });
  panel.querySelectorAll<HTMLInputElement>('.plx-rng[data-layer]').forEach((input) => {
    const name = input.dataset.layer as LayerName;
    const field = input.dataset.field as "width" | "offset";
    input.value = String(p.layers[name][field]);
    paint(input);
  });
  panel.querySelectorAll<HTMLSelectElement>(".plx-select[data-disc]").forEach((input) => {
    const key = input.dataset.disc as keyof DiscPrefs;
    input.value = String(p[key]);
  });
  panel.querySelectorAll<HTMLSelectElement>(".plx-select[data-layer]").forEach((input) => {
    const name = input.dataset.layer as LayerName;
    input.value = String(p.layers[name].style);
  });
  panel.querySelectorAll<HTMLInputElement>(".plx-color").forEach((input) => {
    input.value = color(input.dataset.layer as LayerName, "color");
  });
  panel.querySelectorAll<HTMLInputElement>('input[type="checkbox"][data-disc]').forEach((input) => {
    const key = input.dataset.disc as keyof DiscPrefs;
    input.checked = !!p[key];
  });
  panel.querySelectorAll<HTMLInputElement>('input[type="checkbox"][data-layer]').forEach((input) => {
    input.checked = !!discTuning().layers[input.dataset.layer as LayerName].enabled;
  });
  const allStyle = panel.querySelector<HTMLSelectElement>('[data-all="style"]');
  if (allStyle) allStyle.value = p.layers.bass.style;
  const allShow = panel.querySelector<HTMLInputElement>('[data-all="show"]');
  if (allShow) allShow.checked = LAYERS.every((n) => p.layers[n].enabled);
  syncAuto(panel, p.autoTune);
  syncAvailability(panel, p.ringLayout === "layered");
  syncCubeFields(panel, p.visualizer === "cube");
}

/** إعادة رسم قيم الضبط التلقائي الحيّة — تستدعيها نافذة الإعدادات عند
 *  وصول دفعة من نافذة المشغّل (`plx:auto`). */
export function refreshLive(el: HTMLElement): void {
  const panel = el.querySelector<HTMLElement>(".plx-set");
  if (panel) syncLive(panel, discTuning().autoTune);
}

/** ربط الدرج: كل تغيير يُحفظ ويُقرأ في الرسم فوراً (بلا إعادة بناء). */
export function installSettings(el: HTMLElement): void {
  const panel = el.querySelector<HTMLElement>(".plx-set");
  if (!panel) return;
  applySettings(el);

  const write = (input: HTMLInputElement | HTMLSelectElement): void => {
    // القوائم (`select`) ليست `HTMLInputElement`، وكانت تُسقط هنا قبل الحفظ:
    // نمط الطبقة يبقى على افتراضيه ويُحفظ اللون والعرض وحدهما.
    if (input.dataset.layer) {
      const name = input.dataset.layer as LayerName;
      const field = input.dataset.field as keyof DiscLayer;
      const raw =
        input instanceof HTMLSelectElement
          ? input.value
          : input.type === "checkbox"
            ? input.checked
            : input.type === "color"
              ? input.value
              : Number(input.value);
      setDiscLayer(name, { [field]: raw } as Partial<DiscLayer>);
      return;
    }
    const key = input.dataset.disc as keyof DiscPrefs;
    if (!key) return;
    if (input instanceof HTMLInputElement) {
      const raw =
        input.type === "checkbox" ? input.checked : Number(input.value) / multOf(input);
      setDiscPrefs({ [key]: raw } as Partial<DiscPrefs>);
    } else {
      setDiscPrefs({ [key]: input.value } as Partial<DiscPrefs>);
    }
  };

  panel.querySelectorAll<HTMLInputElement>("input, select").forEach((input) => {
    const event = input.type === "range" ? "input" : "change";
    input.addEventListener(event, () => {
      // سحب شريط يعدّله التلقائي = تحكّم يدوي: نوقفه كي لا يعيده في اللحظة التالية
      const key = input instanceof HTMLInputElement && input.type === "range" ? (input.dataset.disc ?? "") : "";
      if (key && AUTO_SET.has(key) && discTuning().autoTune) {
        setDiscPrefs({ autoTune: false });
        syncAuto(panel, false);
      }
      write(input);
      if (input instanceof HTMLInputElement && input.type === "range") paint(input);
      // تبديل التخطيط أو الشكل يعطّل/يُتاح عناصر الآخر فوراً
      if (input.dataset.disc === "ringLayout" || input.dataset.disc === "visualizer") applySettings(el);
    });
  });

  // نمط الطيف لكل الطبقات دفعةً واحدة (أعمدة · خط · موجات)
  panel.querySelector<HTMLSelectElement>('[data-all="style"]')?.addEventListener("change", (e) => {
    const style = (e.target as HTMLSelectElement).value as LayerStyle;
    for (const n of LAYERS) setDiscLayer(n, { style });
    applySettings(el);
  });

  // إظهار/إخفاء كل طبقات الطيف
  panel.querySelector<HTMLInputElement>('[data-all="show"]')?.addEventListener("change", (e) => {
    const enabled = (e.target as HTMLInputElement).checked;
    for (const n of LAYERS) setDiscLayer(n, { enabled });
    applySettings(el);
  });

  // زر الأوتو في رأس الدرج: نفس `autoTune` — يتبع النوتات ويضبط التباين
  panel.querySelector<HTMLElement>("[data-auto-toggle]")?.addEventListener("click", () => {
    setDiscPrefs({ autoTune: discTuning().autoTune !== true });
    syncAuto(panel, discTuning().autoTune);
    applySettings(el);
  });

  // جودة العرض: تُطبَّق من المقطع الأونلاين التالي (نفس سلوك chrome.ts)
  panel.querySelector<HTMLSelectElement>(".plx-vq")?.addEventListener("change", (e) => {
    const h = Number((e.target as HTMLSelectElement).value) as ViewHeight;
    if ((VIEW_HEIGHTS as readonly number[]).includes(h)) setViewHeight(h);
  });
  panel.querySelector<HTMLSelectElement>(".plx-vq")!.value = String(viewHeight());

  panel.querySelector<HTMLElement>("[data-disc-reset]")?.addEventListener("click", () => {
    resetDiscPrefs();
    applySettings(el);
  });

  // القيم الحيّة تتغيّر كل إطار: نعرضها ~9 مرات/ثانية بينما الدرج مفتوح
  const timer = window.setInterval(() => {
    if (!panel.isConnected) {
      window.clearInterval(timer);
      return;
    }
    // في نافذة الإعدادات المنفصلة لا يوجد `.plx` أصلاً واللوحة ظاهرة دائماً:
    // كان الشرط يُسقط التحديث هناك فلا تتحرك أي قيمة حيّة (تشخيص 2026-11-28)
    const drawer = panel.closest(".plx");
    if (drawer && drawer.getAttribute("data-set") !== "1") return;
    syncLive(panel, discTuning().autoTune);
  }, 110);
}
