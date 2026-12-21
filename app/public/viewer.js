/* ===========================================================================
   viewer.js — the screen page: connects noVNC (public/novnc, downloaded at
   install) to the machine through the app's WebSocket at /vms/<id>/ws.
     • Click the screen to type into the machine; the mouse follows exactly
       (the machines have a USB tablet).
     • Scale: Freeform (the default) stretches the machine's screen to fill
       the window, whatever its shape; Fit keeps its shape; Real size shows
       it pixel for pixel (scroll if it's bigger). Remembered per browser.
     • Pop out: the screen in its own window, resizable to any shape.
     • Ctrl+Alt+Del and Full screen buttons.
     • A warning when the machine is about to shut down for being idle.
     • If the connection drops while the machine still runs (a restart of
       the app, Wi-Fi), it reconnects by itself.
   =========================================================================== */
import RFB from '/novnc/core/rfb.js';

const el = document.getElementById('screen');
const status = document.getElementById('status');
const csrf = document.querySelector('[data-csrf]').dataset.csrf;
const wsUrl = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + el.dataset.ws;
let rfb = null;
let tries = 0;
// The scale: 'free' (default), 'fit' or 'real'. (Older choice "fit"/"real" from before kept.)
let scale = localStorage.getItem('km-scale') || 'free';
if (!['free', 'fit', 'real'].includes(scale)) scale = 'free';

function say(text, kind = '') {
  status.textContent = text;
  status.className = 'km-tb-status' + (kind ? ' ' + kind : '');
}

// ---- Freeform: stretch the picture to the whole area, each way on its own ----
// noVNC scales evenly (Fit). For Freeform its display is told to size the
// picture to the area, and mouse positions are turned back into the
// machine's pixels separately across and down.
function stretch(on) {
  if (!rfb || !rfb._display) return;
  const d = rfb._display;
  if (!d.__orig) d.__orig = { rescale: d._rescale, absX: d.absX, absY: d.absY };
  if (on) {
    const canvas = rfb._canvas;
    d._rescale = function (factor) {
      const vp = this._viewportLoc;
      const w = rfb._screen.clientWidth;
      const h = rfb._screen.clientHeight;
      this._scale = factor;
      if (!vp.w || !vp.h || !w || !h) return;
      this._scale = Math.min(w / vp.w, h / vp.h);
      canvas.style.width = w + 'px';
      canvas.style.height = h + 'px';
    };
    d.absX = function (x) {
      const r = canvas.getBoundingClientRect();
      return r.width ? Math.round((x * this._viewportLoc.w) / r.width + this._viewportLoc.x) : 0;
    };
    d.absY = function (y) {
      const r = canvas.getBoundingClientRect();
      return r.height ? Math.round((y * this._viewportLoc.h) / r.height + this._viewportLoc.y) : 0;
    };
  } else {
    d._rescale = d.__orig.rescale;
    d.absX = d.__orig.absX;
    d.absY = d.__orig.absY;
  }
}
function applyScale() {
  if (!rfb) return;
  stretch(scale === 'free');
  // Setting scaleViewport makes noVNC size the picture again (through _rescale).
  rfb.scaleViewport = false;
  rfb.scaleViewport = scale !== 'real';
  el.classList.toggle('km-real', scale === 'real');
}

function connect() {
  say('Connecting\u2026');
  rfb = new RFB(el, wsUrl, { shared: true });
  rfb.clipViewport = false;
  rfb.resizeSession = false;
  rfb.focusOnClick = true;
  rfb.background = '#000';
  applyScale();
  rfb.addEventListener('connect', () => { tries = 0; say('Connected', 'ok'); applyScale(); rfb.focus(); });
  rfb.addEventListener('disconnect', async () => {
    rfb = null;
    // Still running? Then reconnect; off? Then say so.
    let state = 'stopped';
    try { state = (await (await fetch(el.dataset.stateUrl, { cache: 'no-store' })).json()).state; } catch { state = 'unknown'; }
    if (state === 'stopped') { say('The machine is off', 'bad'); setTimeout(() => location.reload(), 1500); return; }
    tries += 1;
    say(tries > 3 ? 'Disconnected: retrying\u2026' : 'Reconnecting\u2026', tries > 3 ? 'bad' : '');
    setTimeout(connect, Math.min(10000, 1000 * tries));
  });
}

document.getElementById('cad').addEventListener('click', () => { if (rfb) { rfb.sendCtrlAltDel(); rfb.focus(); } });
const pick = document.getElementById('scale');
pick.value = scale;
pick.addEventListener('change', () => {
  scale = pick.value;
  localStorage.setItem('km-scale', scale);
  applyScale();
  if (rfb) rfb.focus();
});
// The picture follows the window's size in Freeform (noVNC watches its own area too).
window.addEventListener('resize', () => { if (rfb && scale !== 'real') applyScale(); });
document.getElementById('popout').addEventListener('click', () => {
  const w = window.open(location.pathname + '?popped=1', 'km-' + location.pathname, 'popup=yes,width=1100,height=800,resizable=yes');
  if (w) { if (rfb) rfb.disconnect(); say('Opened in its own window'); }
});
if (new URLSearchParams(location.search).get('popped') === '1') document.body.classList.add('km-popped');
document.getElementById('full').addEventListener('click', () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else if (el.requestFullscreen) el.requestFullscreen().then(() => rfb && rfb.focus(), () => {});
});

// ---- Idle shutdown warning ----
const idle = document.getElementById('idle');
const idleText = document.getElementById('idle-text');
const awake = document.getElementById('awake');
async function checkIdle() {
  try {
    const j = await (await fetch(el.dataset.stateUrl, { cache: 'no-store' })).json();
    const left = j.idleLeft;
    if (left !== null && left !== undefined && left < 180) {
      idleText.textContent = `Nobody has used this machine for a while: it shuts down in ${left < 60 ? 'under a minute' : Math.ceil(left / 60) + ' minutes'}. Move the mouse in it, or:`;
      idle.hidden = false;
    } else idle.hidden = true;
  } catch { /* try again later */ }
}
awake.addEventListener('click', async () => {
  const body = new URLSearchParams({ csrf });
  await fetch(awake.dataset.url, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }).catch(() => {});
  idle.hidden = true;
  if (rfb) rfb.focus();
});
setInterval(checkIdle, 20000);
checkIdle();

connect();
