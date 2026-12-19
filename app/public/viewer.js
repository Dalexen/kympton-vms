/* ===========================================================================
   viewer.js — the screen page: connects noVNC (public/novnc, downloaded at
   install) to the machine through the app's WebSocket at /vms/<id>/ws.
     • Click the screen to type into the machine; the mouse follows exactly
       (the machines have a USB tablet).
     • Ctrl+Alt+Del, Fit / Real size and Full screen buttons.
     • If the connection drops while the machine still runs (a restart of
       the app, Wi-Fi), it reconnects by itself.
   =========================================================================== */
import RFB from '/novnc/core/rfb.js';

const el = document.getElementById('screen');
const status = document.getElementById('status');
const wsUrl = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + el.dataset.ws;
let rfb = null;
let fit = localStorage.getItem('km-fit') !== 'real';   // fit the window (default) or real size
let tries = 0;

function say(text, kind = '') {
  status.textContent = text;
  status.className = 'km-tb-status' + (kind ? ' ' + kind : '');
}

function connect() {
  say('Connecting\u2026');
  rfb = new RFB(el, wsUrl, { shared: true });
  rfb.scaleViewport = fit;
  rfb.clipViewport = false;
  rfb.resizeSession = false;
  rfb.focusOnClick = true;
  rfb.background = '#000';
  rfb.addEventListener('connect', () => { tries = 0; say('Connected', 'ok'); rfb.focus(); });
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
const fitBtn = document.getElementById('fit');
const showFit = () => { fitBtn.textContent = fit ? 'Real size' : 'Fit to window'; };
fitBtn.addEventListener('click', () => {
  fit = !fit;
  localStorage.setItem('km-fit', fit ? 'fit' : 'real');
  if (rfb) { rfb.scaleViewport = fit; rfb.focus(); }
  showFit();
});
showFit();
document.getElementById('full').addEventListener('click', () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else if (el.requestFullscreen) el.requestFullscreen().then(() => rfb && rfb.focus(), () => {});
});

connect();
