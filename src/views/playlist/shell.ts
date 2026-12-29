/**
 * DownUltra — هيكل بطاقة المشغّل (HTML فقط). فُكِّك من player.ts وsetpanel.ts
 * لحفظ حدّ الأسطر؛ لا حالة ولا مستمعات هنا — الرسم والربط في player.ts.
 */
import { esc } from "../../components/format";
import { icons } from "../../components/icons";
import { t } from "../../lib/i18n";

/** البطاقة كاملة: نافذة فيديو منزلقة + أدوات + شريط صوت + درج الإعدادات. */
export function playerShell(): string {
  return `
    <div class="plx-main">
      <div class="plx-video" data-hud="0">
      <video class="plx-media" playsinline preload="auto"></video>
      <div class="plx-dstage" hidden>
        <canvas class="plx-spec" aria-hidden="true"></canvas>
        <canvas class="plx-cube" aria-hidden="true"></canvas>
        <div class="plx-cmeter" hidden>
          <div class="plx-cm"><span class="plx-cm-h"><b>BASS</b><i data-val>0.00</i></span>
            <span class="plx-cm-track"><span data-band="bass"></span></span></div>
          <div class="plx-cm"><span class="plx-cm-h"><b>MIDS</b><i data-val>0.00</i></span>
            <span class="plx-cm-track"><span data-band="mids"></span></span></div>
          <div class="plx-cm"><span class="plx-cm-h"><b>HIGHS</b><i data-val>0.00</i></span>
            <span class="plx-cm-track"><span data-band="highs"></span></span></div>
          <div class="plx-cm"><span class="plx-cm-h"><b>ENERGY</b><i data-val>0.00</i></span>
            <span class="plx-cm-track"><span data-band="energy"></span></span></div>
        </div>
        <div class="plx-dbig">
          <span class="plx-dgrooves" aria-hidden="true"></span>
          <img class="plx-dcover" alt="" hidden />
          <span class="plx-dfallback">${icons.music}</span>
          <img class="plx-dred plx-drgb" alt="" hidden />
          <img class="plx-dcyan plx-drgb" alt="" hidden />
          <span class="plx-dspindle" aria-hidden="true"></span>
        </div>
      </div>
      <button class="plx-ico plx-vfull" type="button" data-act="full" data-i18n-title="plp.full">
        <span class="plx-full-on">${icons.expand}</span><span class="plx-full-off">${icons.compress}</span>
      </button>
      <button class="plx-ico plx-vsolo" type="button" data-act="solo" aria-pressed="false"
        data-i18n-title="plp.solo">
        <span class="plx-solo-on">${icons.cast}</span><span class="plx-solo-off">${icons.compress}</span>
      </button>
      <button class="plx-ico plx-vtop" type="button" data-act="top" aria-pressed="true"
        data-i18n-title="plp.topOn">${icons.pin}</button>
      <button class="plx-ico plx-vclose" type="button" data-act="stageOff"
        data-i18n-title="plp.video.close">${icons.chevronDown}</button>
      </div>
      <div class="plx-card">
      <div class="plx-row1">
        <button class="plx-grip" type="button" data-act="drag" data-i18n-title="plp.drag">${icons.grip}</button>
        <button class="plx-disc" type="button" data-act="toggle" data-i18n-title="plp.playpause">
          <img class="plx-cover" alt="" hidden />
          <span class="plx-cover-fb">${icons.music}</span>
          <span class="plx-disc-ov">
            <span class="plx-i-play">${icons.play}</span><span class="plx-i-pause">${icons.pause}</span>
          </span>
          <canvas class="plx-ring" aria-hidden="true"></canvas>
        </button>
        <div class="plx-meta">
          <div class="plx-title"><span class="plx-title-in"></span></div>
          <div class="plx-sub">
            <span class="plx-idx"></span>
            <span class="plx-q" data-level="0" data-i18n-title="plp.quality"><i></i><i></i><i></i></span>
            <span class="plx-qnum"></span>
            <span class="plx-mode"></span>
          </div>
        </div>
        <div class="plx-tools">
          <button class="plx-ico plx-speed" type="button" data-act="speed"
            data-i18n-title="plp.speed"><span class="plx-rate">1×</span></button>
          <button class="plx-ico plx-vbtn" type="button" data-act="video" data-i18n-title="plp.video">
            <span class="plx-v-open">${icons.film}</span><span class="plx-v-disc">${icons.music}</span>
            <span class="plx-v-shut">${icons.chevronDown}</span>
          </button>
          <button class="plx-ico plx-lock" type="button" data-act="lock" data-i18n-title="plp.lock">
            <span class="plx-lock-off">${icons.unlock}</span><span class="plx-lock-on">${icons.lock}</span>
          </button>
          <button class="plx-ico plx-settings" type="button" data-act="set"
            data-i18n-title="plp.appearance" aria-expanded="false">${icons.settings}</button>
          <button class="plx-ico" type="button" data-act="mini" data-i18n-title="plp.mini">${icons.minimize}</button>
          <button class="plx-ico" type="button" data-act="close" data-i18n-title="plp.close">${icons.xMark}</button>
        </div>
      </div>
      <div class="plx-dock"><div class="plx-dock-in"></div></div>
      <div class="plx-wavebox">
        <canvas class="plx-wave" data-act="seek"></canvas>
        <div class="plx-times"><span class="plx-cur">0:00</span><span class="plx-dur">0:00</span></div>
      </div>
      <div class="plx-row2">
        <div class="plx-ctrl">
          <button class="plx-ico" type="button" data-act="shuffle" data-i18n-title="plp.shuffle">${icons.shuffle}</button>
          <button class="plx-ico" type="button" data-act="prev" data-i18n-title="plp.prev">${icons.skipBack}</button>
          <button class="plx-ico" type="button" data-act="back" data-i18n-title="plp.back">${icons.rewind10}</button>
          <button class="plx-play" type="button" data-act="toggle" data-i18n-title="plp.playpause">
            <span class="plx-i-play">${icons.play}</span><span class="plx-i-pause">${icons.pause}</span>
          </button>
          <button class="plx-ico" type="button" data-act="fwd" data-i18n-title="plp.fwd">${icons.forward10}</button>
          <button class="plx-ico" type="button" data-act="next" data-i18n-title="plp.next">${icons.skipForward}</button>
          <button class="plx-ico" type="button" data-act="repeat" data-i18n-title="plp.repeat">
            <span class="plx-i-rep">${icons.repeat}</span><span class="plx-i-one">${icons.repeatOne}</span>
          </button>
        </div>
        <div class="plx-vol">
          <button class="plx-ico" type="button" data-act="mute" data-i18n-title="plp.mute">
            <span class="plx-v-on">${icons.volume}</span><span class="plx-v-off">${icons.volumeMute}</span>
          </button>
          <input class="plx-vol-range" type="range" min="0" max="100" step="1"
            aria-label="${esc(t("plp.volume"))}" title="${esc(t("plp.volume"))}" />
        </div>
      </div>
        <div class="plx-err" hidden></div>
      </div>
    </div>`;
}
