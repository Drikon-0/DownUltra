/**
 * DownUltra — عرض الإعدادات (المرحلة 2: أدوات المحرك + المسارات اليدوية)
 * ⚠️ معيار: لا يستورد من أي عرض آخر — مشتركاته من components/ و tokens.css فقط.
 * الهوية البصرية: ريزوغراف حبران (نفس ألوان وحبيبات home).
 */
import { t, getLocale, setLocale, type Locale } from "../../lib/i18n";
import {
  engineStatus,
  engineInstall,
  engineCancel,
  type EngineTarget,
  type ToolStatus,
  type ProgressEvent,
  type DoneEvent,
} from "../../lib/ipc/engine";
import { settingsGet, settingsSet, settingsReset, type Settings } from "../../lib/ipc/settings";
import { compressBench } from "../../lib/ipc/compress";
import { icons } from "../../components/icons";
import { notifyCardHtml, wireNotify } from "./notify";
import { mountExtension } from "./extension";

/** مستمعات الأحداث تُنظَّف مع كل إعادة تركيب للعرض. */
const cleanups: Array<() => void> = [];
/** التنزيل يعمل في Rust حتى لو غادر المستخدم الصفحة — حالته module-level. */
let busy: EngineTarget | null = null;
/** بلا تاوري (تبويب متصفح عادي): لا IPC — تُبلّغ البطاقة بصدق بدل فحص لا ينتهي. */
let noBackend = false;

function dispose(): void {
  while (cleanups.length) {
    const fn = cleanups.pop();
    fn?.();
  }
}

function applyI18n(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>("[data-i18n]").forEach((el) => {
    el.textContent = t(el.dataset.i18n!);
  });
  root.querySelectorAll<HTMLInputElement>("[data-i18n-placeholder]").forEach((el) => {
    el.placeholder = t(el.dataset.i18nPlaceholder!);
  });
}

function fillCard(card: HTMLElement, status: ToolStatus | null): void {
  const target = card.dataset.tool as EngineTarget;
  const pill = card.querySelector<HTMLElement>("[data-pill]")!;
  const micro = card.querySelector<HTMLElement>("[data-micro]")!;
  const pathEl = card.querySelector<HTMLElement>("[data-path]")!;
  const installBtn = card.querySelector<HTMLButtonElement>('[data-act="install"]')!;
  const cancelBtn = card.querySelector<HTMLButtonElement>('[data-act="cancel"]')!;

  if (!status) {
    pill.className = "pill";
    pill.textContent = noBackend
      ? t("settings.status.nobackend")
      : t("settings.status.checking");
    micro.textContent = "";
    pathEl.textContent = "";
  } else {
    pill.className = status.installed ? "pill pill-ok" : "pill pill-warn";
    pill.textContent = t(
      status.installed ? "settings.status.installed" : "settings.status.missing",
    );
    const mode = t(`settings.mode.${status.mode}`);
    micro.textContent = status.version ? `v${status.version} · ${mode}` : mode;
    pathEl.textContent = status.path ?? "";
  }

  card.querySelector<HTMLElement>("[data-bar]")!.hidden = busy !== target;

  const canAuto = status?.source != null;
  // أيقونة صرفة: التسمية في title/aria بدل مسح الأيقونة بالنصّ
  const label = status?.installed ? t("settings.reinstall") : t("settings.install");
  installBtn.title = label;
  installBtn.setAttribute("aria-label", label);
  installBtn.hidden = busy === target;
  installBtn.disabled = noBackend || busy !== null || (status != null && !canAuto && !status.installed);
  cancelBtn.hidden = busy !== target;
}

/** صفّر أرقام الشريط قبل جولة تنزيل جديدة. */
function resetBar(card: HTMLElement): void {
  card.querySelector<HTMLElement>("[data-fill]")!.style.width = "0%";
  card.querySelector<HTMLElement>("[data-pct]")!.textContent = "0%";
  card.querySelector<HTMLElement>("[data-bytes]")!.textContent = "—";
}

/** بايت → ميغابايت بخانة عشرية (وحدة MiB كما يطبعها yt-dlp). */
function fmtMiB(bytes: number): string {
  return (bytes / 1048576).toFixed(1);
}

export function renderSettingsView(container: HTMLElement): void {
  dispose();
  container.innerHTML = `
    <div class="page-view settings-view">
      <h1 data-i18n="settings.title"></h1>
      <p class="page-subtitle" data-i18n="settings.subtitle"></p>

      <section class="panel">
        <header class="panel-head">
          <h2 data-i18n="settings.engine.title"></h2>
          <span class="micro" data-i18n="settings.engine.sub"></span>
        </header>
        <div class="tools" id="engine-tools"></div>
      </section>

      <section class="panel">
        <header class="panel-head">
          <h2 data-i18n="settings.paths.title"></h2>
          <span class="micro" data-i18n="settings.paths.sub"></span>
        </header>
        <div class="paths">
          <label>
            <span data-i18n="settings.path.ytdlp"></span>
            <input id="path-ytdlp" type="text" dir="ltr" spellcheck="false" data-i18n-placeholder="settings.path.ytdlp" />
          </label>
          <label>
            <span data-i18n="settings.path.ffmpeg"></span>
            <input id="path-ffmpeg" type="text" dir="ltr" spellcheck="false" data-i18n-placeholder="settings.path.ffmpeg" />
          </label>
        </div>
        <div class="panel-foot">
          <span class="foot-note" id="save-note" hidden></span>
          <button class="btn-ghost btn-icon" id="reset-paths" title="${t("settings.reset")}" aria-label="${t("settings.reset")}">${icons.reset}</button>
          <button class="btn-primary btn-icon" id="save-paths" title="${t("settings.save")}" aria-label="${t("settings.save")}">${icons.save}</button>
        </div>
      </section>

      <section class="panel">
        <header class="panel-head">
          <h2 data-i18n="settings.conn.title"></h2>
          <span class="micro" data-i18n="settings.conn.sub"></span>
        </header>
        <div class="paths">
          <label>
            <span data-i18n="settings.conn.rate"></span>
            <select id="set-rate"></select>
          </label>
          <label>
            <span data-i18n="settings.conn.threads"></span>
            <select id="set-threads"></select>
          </label>
          <label>
            <span data-i18n="settings.conn.active"></span>
            <select id="set-active"></select>
          </label>
        </div>
        <div class="panel-foot">
          <span class="foot-note" id="conn-note" hidden></span>
          <button class="btn-primary btn-icon" id="save-conn" title="${t("settings.save")}" aria-label="${t("settings.save")}">${icons.save}</button>
        </div>
      </section>

      <section class="panel">
        <header class="panel-head">
          <h2 data-i18n="settings.compress.title"></h2>
          <span class="micro" data-i18n="settings.compress.sub"></span>
        </header>
        <label class="opt-row">
          <input id="set-compress" type="checkbox" />
          <span data-i18n="settings.compress.label"></span>
        </label>
        <p class="opt-note" data-i18n="settings.compress.note"></p>
        <div class="paths">
          <label>
            <span data-i18n="settings.compress.quality"></span>
            <select id="set-quality">
              <option value="max" data-i18n="settings.compress.q.max"></option>
              <option value="high" data-i18n="settings.compress.q.high"></option>
              <option value="balanced" data-i18n="settings.compress.q.balanced"></option>
            </select>
          </label>
          <label>
            <span data-i18n="settings.compress.engine"></span>
            <select id="set-engine">
              <option value="auto" data-i18n="settings.compress.e.auto"></option>
              <option value="cpu" data-i18n="settings.compress.e.cpu"></option>
              <option value="gpu" data-i18n="settings.compress.e.gpu"></option>
            </select>
          </label>
        </div>
        <div class="panel-foot">
          <div class="bench-slot">
            <span class="bench-chip" id="bench-chip" hidden></span>
            <span class="foot-note" id="compress-note" hidden></span>
          </div>
          <button class="btn-quiet btn-icon" id="bench-btn" title="${t("settings.compress.bench")}" aria-label="${t("settings.compress.bench")}">${icons.gauge}</button>
        </div>
      </section>

${notifyCardHtml()}

      <section class="panel">
        <header class="panel-head">
          <h2 data-i18n="settings.lang.title"></h2>
          <span class="micro" data-i18n="settings.lang.sub"></span>
        </header>
        <div class="paths">
          <label>
            <span data-i18n="settings.lang.label"></span>
            <select id="set-lang">
              <option value="en">English</option>
              <option value="ar">العربية</option>
            </select>
          </label>
        </div>
      </section>
    </div>
  `;
  applyI18n(container);

  // بطاقتا الأداة
  const toolsRoot = container.querySelector<HTMLElement>("#engine-tools")!;
  for (const id of ["ytdlp", "ffmpeg"] as const) {
    const card = document.createElement("div");
    card.className = "tool";
    card.dataset.tool = id;
    card.innerHTML = `
      <header>
        <span class="lbl">${t(`settings.tool.${id}`)}</span>
        <span class="pill" data-pill>${t("settings.status.checking")}</span>
      </header>
      <span class="micro" data-micro></span>
      <span class="path" data-path></span>
      <div class="bar-wrap" data-bar hidden>
        <div class="bar"><i data-fill></i></div>
        <div class="bar-stats">
          <span class="bar-pct" data-pct>0%</span>
          <span class="bar-meta" data-bytes>—</span>
          <span class="bar-meta bar-lbl" data-i18n="settings.downloading"></span>
        </div>
      </div>
      <footer>
        <span class="tool-actions">
          <button class="btn-quiet btn-icon" data-act="cancel" hidden title="${t("settings.cancel")}" aria-label="${t("settings.cancel")}">${icons.xMark}</button>
          <button class="btn-primary btn-icon" data-act="install" title="${t("settings.install")}" aria-label="${t("settings.install")}">${icons.download}</button>
        </span>
      </footer>`;
    applyI18n(card);
    toolsRoot.appendChild(card);

    card
      .querySelector<HTMLButtonElement>('[data-act="install"]')!
      .addEventListener("click", () => {
        if (busy) return;
        busy = id;
        fillCard(card, lastStatus[id]);
        resetBar(card);
        engineInstall(id)
          .catch(() => {
            /* إلغاء/خطأ يظهر عبر حدث done */ })
          .finally(() => {
            if (busy === id) {
              busy = null;
              void refresh();
            }
          });
      });
    card
      .querySelector<HTMLButtonElement>('[data-act="cancel"]')!
      .addEventListener("click", () => {
        void engineCancel();
      });
  }

  // المسارات اليدوية
  const ytdlpInput = container.querySelector<HTMLInputElement>("#path-ytdlp")!;
  const ffmpegInput = container.querySelector<HTMLInputElement>("#path-ffmpeg")!;
  const note = container.querySelector<HTMLElement>("#save-note")!;
  void settingsGet()
    .then((s) => {
      ytdlpInput.value = s.ytdlp_path ?? "";
      ffmpegInput.value = s.ffmpeg_path ?? "";
    })
    .catch(() => {
      /* وضع المتصفح: بلا IPC */ });
  container.querySelector("#save-paths")!.addEventListener("click", () => void savePaths());
  container.querySelector("#reset-paths")!.addEventListener("click", () => {
    void settingsReset()
      .then(() => {
        ytdlpInput.value = "";
        ffmpegInput.value = "";
        flashNote(t("settings.saved"));
        void refresh();
      })
      .catch(() => undefined);
  });

  function flashNote(text: string, el: HTMLElement = note): void {
    el.textContent = text;
    el.hidden = false;
    window.setTimeout(() => {
      el.hidden = true;
    }, 1600);
  }

  async function savePaths(): Promise<void> {
    try {
      await settingsSet({
        ytdlp_path: ytdlpInput.value.trim() || null,
        ffmpeg_path: ffmpegInput.value.trim() || null,
      });
      flashNote(t("settings.saved"));
      await refresh();
    } catch {
      /* وضع المتصفح أو تحقق مرفوض */ }
  }

  // إعدادات الاتصال: خيارات تظهر وتُطبَّق بزر الحفظ العام (طلب المالك 2026-10-28)
  const rateSel = container.querySelector<HTMLSelectElement>("#set-rate")!;
  const thrSel = container.querySelector<HTMLSelectElement>("#set-threads")!;
  const actSel = container.querySelector<HTMLSelectElement>("#set-active")!;
  const rates: Array<[string, string]> = [
    ["", t("settings.conn.unlimited")],
    ["64K", "512 Kbps"],
    ["128K", "1 Mbps"],
    ["256K", "2 Mbps"],
    ["640K", "5 Mbps"],
    ["1.25M", "10 Mbps"],
    ["3M", "25 Mbps"],
    ["6M", "50 Mbps"],
    ["12M", "100 Mbps"],
    ["25M", "200 Mbps"],
  ];
  rateSel.innerHTML = rates
    .map(([v, label]) => `<option value="${v}">${label}</option>`)
    .join("");
  for (const [sel, vals] of [
    [thrSel, [1, 2, 3, 4, 5, 8, 16, 32]],
    [actSel, [1, 2, 3, 4, 5, 6, 8]],
  ] as const) {
    sel.innerHTML = vals.map((v) => `<option value="${v}">${v}</option>`).join("");
  }
  void settingsGet()
    .then((s) => {
      rateSel.value = s.limit_rate ?? "";
      thrSel.value = String(s.concurrent_fragments);
      actSel.value = String(s.max_active);
    })
    .catch(() => undefined);
  const connNote = container.querySelector<HTMLElement>("#conn-note")!;
  container.querySelector("#save-conn")!.addEventListener("click", () => {
    void settingsSet({
      limit_rate: rateSel.value || null,
      concurrent_fragments: Number(thrSel.value),
      max_active: Number(actSel.value),
    })
      .then(() => flashNote(t("settings.saved"), connNote))
      .catch(() => flashNote(t("settings.conn.bad"), connNote));
  });

  // الضغط بـ x264: مفتاح واحد يُحفَظ فوراً ويطبّق على التحميلات التالية
  const compressBox = container.querySelector<HTMLInputElement>("#set-compress")!;
  const compressNote = container.querySelector<HTMLElement>("#compress-note")!;
  void settingsGet()
    .then((s) => {
      compressBox.checked = s.compress_x264;
    })
    .catch(() => undefined);
  compressBox.addEventListener("change", () => {
    void settingsSet({ compress_x264: compressBox.checked })
      .then(() => flashNote(t("settings.saved"), compressNote))
      .catch(() => {
        compressBox.checked = !compressBox.checked; // رفض ⇒ لا كذب على المستخدم
        flashNote(t("settings.conn.bad"), compressNote);
      });
  });
  // الجودة والمحرّك: يُحفَظان فوراً؛ وزر «اختبار السرعة» يقيس CPU/GPU ويُلوّن الأسرع
  wireNotify(container); mountExtension(container);
  const qualitySel = container.querySelector<HTMLSelectElement>("#set-quality")!;
  const engineSel = container.querySelector<HTMLSelectElement>("#set-engine")!;
  const benchBtn = container.querySelector<HTMLButtonElement>("#bench-btn")!;
  const benchChip = container.querySelector<HTMLElement>("#bench-chip")!;

  /** تلوين نتيجة القياس: الأسرع أخضر والآخر رمادي + الأحزمنة. */
  const paintBench = (faster: "cpu" | "gpu" | null, cpu?: number | null, gpu?: number | null): void => {
    if (!faster) {
      benchChip.hidden = true;
      return;
    }
    const ms = (v?: number | null) => (v == null ? "—" : `${Math.round(v)}ms`);
    const win = faster === "cpu" ? `CPU ${ms(cpu)}` : `GPU ${ms(gpu)}`;
    const lose = faster === "cpu" ? `GPU ${ms(gpu)}` : `CPU ${ms(cpu)}`;
    // الأسرع أخضر والأبطأ أحمر (طلب المالك)
    benchChip.innerHTML = `<b class="is-win">${win}</b><b class="is-slow">${lose}</b>`;
    benchChip.dataset.winner = faster;
    benchChip.hidden = false;
    benchChip.title = `${t("settings.compress.faster")}: ${faster.toUpperCase()}`;
  };

  void settingsGet()
    .then((s) => {
      qualitySel.value = s.compress_quality ?? "high";
      engineSel.value = s.compress_engine ?? "auto";
      paintBench(s.compress_engine_faster ?? null);
    })
    .catch(() => undefined);

  const saveCompress = (
    patch: Partial<Pick<Settings, "compress_quality" | "compress_engine">>,
  ) => {
    void settingsSet(patch)
      .then(() => flashNote(t("settings.saved"), compressNote))
      .catch(() => flashNote(t("settings.conn.bad"), compressNote));
  };
  qualitySel.addEventListener("change", () =>
    saveCompress({ compress_quality: qualitySel.value as Settings["compress_quality"] }),
  );
  engineSel.addEventListener("change", () =>
    saveCompress({ compress_engine: engineSel.value as Settings["compress_engine"] }),
  );

  benchBtn.addEventListener("click", () => {
    benchBtn.disabled = true;
    // يبقى ظاهراً حتى تصل النتيجة — لا ظهور ثم اختفاء أثناء القياس
    compressNote.textContent = t("settings.compress.bench.run");
    compressNote.hidden = false;
    void compressBench()
      .then((r) => {
        if (r.error) {
          flashNote(r.error, compressNote);
          return;
        }
        paintBench(r.winner, r.cpu_ms, r.gpu_ms);
        // auto يعتمد الأسرع المقاس — والقياس محفوظ في Rust بالفعل
        engineSel.value = "auto";
        flashNote(t("settings.saved"), compressNote);
      })
      .catch(() => flashNote(t("settings.conn.bad"), compressNote))
      .finally(() => {
        benchBtn.disabled = false;
      });
  });

  // اللغة: من الإعدادات فقط — بلا زر في الشريط العلوي (طلب المالك)
  const langSel = container.querySelector<HTMLSelectElement>("#set-lang")!;
  langSel.value = getLocale();
  langSel.addEventListener("change", () => {
    setLocale(langSel.value as Locale);
    renderSettingsView(container); // إعادة تركيب باللغة الجديدة
  });

  // حالة الأدوات
  const lastStatus: Record<EngineTarget, ToolStatus | null> = {
    ytdlp: null,
    ffmpeg: null,
  };

  async function refresh(): Promise<void> {
    try {
      const status = await engineStatus();
      noBackend = false;
      lastStatus.ytdlp = status.ytdlp;
      lastStatus.ffmpeg = status.ffmpeg;
    } catch {
      noBackend = true;
    }
    for (const card of toolsRoot.querySelectorAll<HTMLElement>(".tool")) {
      fillCard(card, lastStatus[card.dataset.tool as EngineTarget]);
    }
  }

  // أحداث التقدّم من Rust: شريط بلا إعادة تركيب
  void (async () => {
    try {
      const { listen } = await import("@tauri-apps/api/event");
      const un1 = await listen<ProgressEvent>("download_engine://progress", (e) => {
        const card = toolsRoot.querySelector<HTMLElement>(
          `[data-tool="${e.payload.target}"]`,
        );
        if (!card || busy !== e.payload.target) return;
        const fill = card.querySelector<HTMLElement>("[data-fill]")!;
        const pctEl = card.querySelector<HTMLElement>("[data-pct]")!;
        const bytesEl = card.querySelector<HTMLElement>("[data-bytes]")!;
        const { received, total } = e.payload;
        if (total) {
          // ≤99% حتى الحدث done (الاكتمال الحقيقي يأتي من الحدث نفسه)
          const pct = Math.min(99, Math.floor((received / total) * 100));
          fill.style.width = `${pct}%`;
          pctEl.textContent = `${pct}%`;
          bytesEl.textContent = `${fmtMiB(received)} / ${fmtMiB(total)} MiB`;
        } else {
          pctEl.textContent = "…";
          bytesEl.textContent = `${fmtMiB(received)} MiB`;
        }
      });
      const un2 = await listen<DoneEvent>("download_engine://done", () => {
        busy = null;
        void refresh();
      });
      cleanups.push(un1, un2);
    } catch {
      /* وضع المتصفح: بلا أحداث */ }
  })();

  container.addEventListener("du:before-dispose", dispose, { once: true });
  void refresh();
}
