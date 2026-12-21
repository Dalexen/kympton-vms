'use strict';
// ============================================================================
// server.js — Virtual Machines (codename Kympton): run virtual machines on
// the home server and use their screens in the browser.
//
//  • Machines are QEMU processes this app starts and stops (lib/qemu.js),
//    with KVM for full speed. Presets give each kind of system hardware it
//    has drivers for (lib/presets.js), down to Windows 2000.
//  • Screens: the noVNC viewer in the page, connected through this app's
//    own WebSocket bridge (lib/vnc.js), only after signing in.
//  • CD images: ISO files to install from (lib/isos.js), uploaded,
//    downloaded or shared with other apps' folders (e.g. NetBoot).
//  • Import: disks from other VM apps, or uploaded from a computer; and
//    clones of machines here (lib/importer.js).
//  • Idle machines shut down by themselves (25 minutes without keyboard or
//    mouse, unless a machine is set otherwise).
//  • Machines can start from the network (the NetBoot app's menu).
// The pages are on port 8095. No frameworks: just Node's built-in http module.
// ============================================================================
const http = require('http');
const fs = require('fs');
const path = require('path');
const config = require('./lib/config');
const U = require('./lib/util');
const store = require('./lib/store');
const qemu = require('./lib/qemu');
const vnc = require('./lib/vnc');
const isos = require('./lib/isos');
const importer = require('./lib/importer');
const presets = require('./lib/presets');
const V = require('./lib/views');
const signin = require('./lib/signin');

const PUBLIC = path.join(__dirname, 'public');
const STATIC = {
  '/classic.css': ['classic.css', 'text/css; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/icons.js': ['icons.js', 'text/javascript; charset=utf-8'],
  '/dialog.js': ['dialog.js', 'text/javascript; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/viewer.js': ['viewer.js', 'text/javascript; charset=utf-8'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
};
const NOVNC = path.join(PUBLIC, 'novnc');   // the noVNC viewer, downloaded at install (see Dockerfile)

// ---------------------------------------------------------------------------
// Signing in: home accounts (Accounts or WebMail), or the app's own admin
// password. Administrators manage everything; others use the machines that
// are shared with everyone.
// ---------------------------------------------------------------------------
const auth = signin.create({
  updates: { repo: 'Dalexen/kympton-vms' },
  // Updating restarts the app, which would stop running machines: not while any run.
  canRestart: () => (qemu.procs.size ? `Turn off the running machines first (${qemu.procs.size} running): updating restarts Virtual Machines.` : ''),
  appName: config.APP_NAME,
  appId: 'vms',
  cookie: 'km_session',
  dataDir: config.DATA_DIR,
  webmailUrl: config.WEBMAIL_URL,
  accountsUrl: config.ACCOUNTS_URL,
  page: V.signinPage,
  // The first-use screens when Virtual Machines runs on its own (see lib/signin.js).
  welcome: {
    about: 'Run virtual machines on this server, from Windows 2000 to current Linux, and use their screens right in the browser.',
    next: [
      { href: '/isos', label: 'Add a CD image', text: 'upload the ISO file of the system you want to install' },
      { href: '/new', label: 'Make a machine', text: 'choose what will run on it; it gets matching hardware' },
      { href: '/import', label: 'Import', text: 'bring in a machine from another VM app' },
    ],
  },
});

const flashes = new WeakMap();
const takeFlash = (s) => { const f = flashes.get(s) || {}; flashes.delete(s); return f; };
const setFlash = (s, msg, kind = 'ok') => flashes.set(s, { msg, kind });

// May this person see and use this machine? Administrators, everyone if it's
// shared, and the people it's given to.
const mayUse = (s, vm) => Boolean(vm && (s.admin || vm.shared || (vm.users || []).includes(s.username)));
// Minutes without keyboard or mouse before a machine shuts itself down; 0 = never.
// Not chosen: IDLE_MINUTES, except for machines that start with the server (they stay on).
const idleLimit = (vm) => (Number.isFinite(vm.idleMinutes) ? vm.idleMinutes : vm.autostart ? 0 : config.IDLE_MINUTES);
// Seconds left before an idle shutdown, or null.
function idleLeft(vm) {
  const rec = qemu.procs.get(vm.id);
  const limit = idleLimit(vm);
  if (!rec || !limit || rec.state !== 'running') return null;
  return Math.max(0, Math.round((rec.lastInput + limit * 60e3 - Date.now()) / 1000));
}
// The people this app knows (from Accounts), for "who can use it"; null if it doesn't know.
const peopleList = () => {
  const list = auth.people();
  return list ? list.filter((u) => u.role !== 'admin').map((u) => ({ username: u.username, displayName: u.displayName || u.username })) : null;
};
// The full path of a machine's CD, or '' (an ISO that's gone counts as no CD).
const cdPath = (vm) => (vm.cdrom ? isos.resolve(vm.cdrom) || '' : '');
// Who did it, for the activity list.
const who = (s) => s.displayName || s.username;

// Start a machine and note it.
async function startVm(vm, s) {
  const iso = cdPath(vm);
  await qemu.start(vm, { isoPath: iso, onStop });
  store.event(`${vm.name} started${s ? ` (${who(s)})` : ''}${vm.cdrom && !iso ? ` without its CD (${isos.nameOf(vm.cdrom)} is gone)` : ''}`);
}
// Called whenever a machine stops.
function onStop(vm, info) {
  if (shuttingDown) return;
  if (info.expected) store.event(`${vm.name} stopped`);
  else store.event(`${vm.name} stopped by itself${info.message ? `: ${info.message}` : ''}`);
}

// ---------------------------------------------------------------------------
// The pages.
// ---------------------------------------------------------------------------
async function pages(req, res, url, s, csrf) {
  const p = url.pathname;
  const admin = Boolean(s.admin);
  const st = store.load();

  // A machine uploaded from this computer: the raw file, like ISO uploads.
  if (p === '/upload' && req.method === 'POST') {
    if (!admin || !U.csrfOk(req, req.headers['x-csrf'])) return U.json(res, { ok: false, error: 'This page expired. Reload it and try again.' }, 403);
    const file = importer.cleanUpload(decodeURIComponent(String(req.headers['x-filename'] || '')));
    const name = decodeURIComponent(String(req.headers['x-name'] || '')).trim().slice(0, 60);
    const preset = String(req.headers['x-preset'] || 'other');
    try {
      const vm = await importer.upload(req, file, Number(req.headers['content-length']) || 0, { name, preset });
      store.event(`${who(s)} uploaded ${file}`);
      return U.json(res, { ok: true, url: `/vms/${vm.id}` });
    } catch (e) { return U.json(res, { ok: false, error: e.message }, 400); }
  }
  // Uploads come as the raw file, not as a form.
  if (p === '/isos/upload' && req.method === 'POST') {
    if (!admin || !U.csrfOk(req, req.headers['x-csrf'])) return U.json(res, { ok: false, error: 'This page expired. Reload it and try again.' }, 403);
    const name = isos.cleanName(decodeURIComponent(String(req.headers['x-filename'] || '')));
    if (!name) return U.json(res, { ok: false, error: 'Choose an ISO file.' }, 400);
    try {
      isos.checkFree(name);
      await isos.save(req, name, Number(req.headers['content-length']) || 0, 'upload');
      store.event(`Added the CD image ${name} (${who(s)})`);
      setFlash(s, `${name} was added.`);
      return U.json(res, { ok: true });
    } catch (e) { return U.json(res, { ok: false, error: e.message }, 400); }
  }

  const form = req.method === 'POST' ? await U.readForm(req) : {};
  if (req.method === 'POST' && !U.csrfOk(req, form.csrf)) { setFlash(s, 'This page expired. Try again.', 'error'); return U.redirect(res, '/'); }

  if (p === '/' && req.method === 'GET') {
    const items = Object.values(st.vms).filter((vm) => mayUse(s, vm)).sort((a, b) => a.name.localeCompare(b.name))
      .map((vm) => ({ vm, state: qemu.state(vm.id), cdName: vm.cdrom ? isos.nameOf(vm.cdrom) : '' }));
    const f = takeFlash(s);
    return U.html(res, V.machinesPage({ csrf, admin, items, kvm: qemu.hasKvm(), version: qemu.version(), flashMsg: f.msg, flashKind: f.kind }));
  }
  // Every machine's state, for the Machines page to follow.
  if (p === '/state.json' && req.method === 'GET') {
    return U.json(res, Object.fromEntries(Object.values(st.vms).filter((vm) => mayUse(s, vm)).map((vm) => [vm.id, vm.importing ? 'importing' : qemu.state(vm.id)])));
  }

  // ---- One machine ----
  const m = p.match(/^\/vms\/([a-z0-9-]{1,48})(\/[a-z./]*)?$/);
  if (m) {
    const vm = st.vms[m[1]];
    const sub = m[2] || '';
    if (!mayUse(s, vm)) return U.html(res, V.errorPage({ csrf, admin, title: 'Not found', message: 'There\u2019s no machine here, or it isn\u2019t shared with you.' }), 404);
    const b = `/vms/${vm.id}`;
    const state = qemu.state(vm.id);
    const back = (msg, kind = 'ok', to = b) => { if (msg) setFlash(s, msg, kind); return U.redirect(res, to); };

    if (sub === '' && req.method === 'GET') {
      const f = takeFlash(s);
      return U.html(res, V.machinePage({
        csrf, admin, vm, state, isoList: isos.list(), cdName: vm.cdrom ? isos.nameOf(vm.cdrom) : '',
        disk: await qemu.diskInfo(vm.id), log: qemu.logOf(vm.id), last: qemu.lastExit.get(vm.id), kvm: qemu.hasKvm(), flashMsg: f.msg, flashKind: f.kind,
        people: admin ? peopleList() : null, idle: idleLimit(vm), idleLeft: idleLeft(vm), netboot: qemu.netbootUrl(),
      }));
    }
    if (sub === '/state.json' && req.method === 'GET') return U.json(res, { state: vm.importing ? 'importing' : state, pct: vm.importing ? vm.importing.pct : null, idleLeft: idleLeft(vm) });
    // Download its disk (administrators, while it's off): a qcow2 file any QEMU-based app can use.
    if (sub === '/disk.qcow2' && req.method === 'GET') {
      if (!admin) return U.html(res, V.errorPage({ csrf, admin, title: 'Not allowed', message: 'Only administrators can download disks.' }), 403);
      if (state !== 'stopped' || vm.importing) return back('Shut the machine down to download its disk.', 'error');
      const file = qemu.paths(vm.id).disk;
      let size = 0;
      try { size = fs.statSync(file).size; } catch { return back('The disk is missing.', 'error'); }
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': size, 'Content-Disposition': `attachment; filename="${vm.id}.qcow2"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      store.event(`${who(s)} downloaded ${vm.name}'s disk`);
      fs.createReadStream(file).pipe(res);
      return undefined;
    }
    if (sub === '/thumb.png' && req.method === 'GET') {
      const file = await qemu.screenshot(vm.id);
      if (!file) return U.send(res, 404, '', { 'Cache-Control': 'no-store' });
      return U.send(res, 200, fs.readFileSync(file), { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
    }
    if (sub === '/screen' && req.method === 'GET') {
      // The viewer's WebSocket goes back to this same address.
      const host = /^[A-Za-z0-9.:[\]-]{1,100}$/.test(String(req.headers.host || '')) ? req.headers.host : '';
      const csp = U.CSP.replace("default-src 'self'", `default-src 'self'; connect-src 'self'${host ? ` ws://${host} wss://${host}` : ''}`);
      return U.html(res, V.screenPage({ csrf, vm, state }), 200, { 'Content-Security-Policy': csp });
    }
    if (req.method !== 'POST') return U.html(res, V.errorPage({ csrf, admin, title: 'Not found', message: 'There is no page here.' }), 404);
    if (vm.importing && !['/delete'].includes(sub)) return back('Wait for the import to finish.', 'error');

    try {
      if (sub === '/start') {
        if (state !== 'stopped') return back(`${vm.name} is already running.`, 'error');
        await startVm(vm, s);
        return U.redirect(res, `${b}/screen`);
      }
      if (sub === '/awake') { qemu.touch(vm.id); return U.json(res, { ok: true, idleLeft: idleLeft(vm) }); }
      if (sub === '/shutdown') { await qemu.shutdown(vm.id); store.event(`${who(s)} shut ${vm.name} down`); return back(`${vm.name} is shutting down. If it doesn\u2019t within a minute or two (some systems ignore the power button), use Force off.`); }
      if (sub === '/off') { await qemu.forceOff(vm.id); store.event(`${who(s)} switched ${vm.name} off`); return back(`${vm.name} was switched off.`, 'ok', '/'); }
      if (sub === '/reset') { await qemu.reset(vm.id); store.event(`${who(s)} restarted ${vm.name}`); return back(`${vm.name} restarted.`); }
      if (sub === '/cad') { await qemu.ctrlAltDel(vm.id); return back('Ctrl+Alt+Del was pressed.'); }
      if (sub === '/cd') {
        const ref = String(form.cdrom || '');
        const full = ref ? isos.resolve(ref) : '';
        if (ref && !full) return back('That ISO isn\u2019t there any more.', 'error');
        if (state !== 'stopped') await qemu.changeCd(vm.id, full);
        store.update(() => { vm.cdrom = ref; });
        store.event(`${who(s)} ${ref ? `put ${isos.nameOf(ref)} in` : 'emptied'} ${vm.name}'s CD drive`);
        return back(ref ? `${isos.nameOf(ref)} is in the CD drive.` : 'The CD drive is empty.');
      }
    } catch (e) { return back(e.message, 'error'); }

    if (!admin) return U.html(res, V.errorPage({ csrf, admin, title: 'Not allowed', message: 'Only administrators can change machines.' }), 403);

    if (sub === '/settings') {
      const name = String(form.name || '').trim().slice(0, 60);
      if (!name) return back('Give it a name.', 'error');
      const known = peopleList();
      const users = known ? known.map((u) => u.username).filter((u) => form['user_' + u] === '1')
        : String(form.users || '').split(/[\s,]+/).map((u) => u.trim().toLowerCase()).filter((u) => /^[a-z0-9][a-z0-9._-]{0,40}$/.test(u)).slice(0, 50);
      const idle = Math.round(Number(form.idleMinutes));
      const changes = {
        name, shared: form.shared === '1', users, autostart: form.autostart === '1',
        boot: ['cdrom', 'network'].includes(form.boot) ? form.boot : 'disk', notes: String(form.notes || '').slice(0, 200),
        idleMinutes: Number.isFinite(idle) && idle >= 0 && idle <= 1440 ? idle : config.IDLE_MINUTES,
      };
      if (state === 'stopped') {
        const num = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= lo && n <= hi ? n : d; };
        changes.ram = num(form.ram, 16, 65536, vm.ram);
        changes.cpus = num(form.cpus, 1, 16, vm.cpus);
        for (const k of ['machine', 'disk', 'vga', 'nic', 'usb', 'rtc']) if (presets.HARDWARE[k][form[k]]) changes[k] = form[k];
        if (/^[A-Za-z0-9_.,=+-]{1,80}$/.test(String(form.cpu || ''))) changes.cpu = form.cpu;
        const size = num(form.diskSize, 1, 4096, vm.diskSize);
        if (size > vm.diskSize) {
          try { await qemu.growDisk(vm.id, size); changes.diskSize = size; } catch (e) { return back(`The disk couldn't be made bigger: ${e.message}`, 'error'); }
        }
      }
      if (changes.boot === 'network' && (changes.nic || vm.nic) === 'none') return back('Starting from the network needs a network card: choose one under Hardware.', 'error');
      store.update(() => Object.assign(vm, changes));
      store.event(`${who(s)} changed ${vm.name}'s settings`);
      return back(state === 'stopped' ? 'Saved.' : 'Saved. Hardware can be changed while the machine is off.');
    }
    if (sub === '/ports') {
      const host = Number(form.host);
      const guest = Number(form.guest);
      const proto = form.proto === 'udp' ? 'udp' : 'tcp';
      if (!Number.isInteger(host) || host < 1024 || host > 65535 || !Number.isInteger(guest) || guest < 1 || guest > 65535) return back('Use a server port from 1024 to 65535 and a machine port from 1 to 65535.', 'error');
      if (host === config.WEB_PORT) return back(`Port ${host} is this app's own.`, 'error');
      const clash = Object.values(st.vms).find((x) => (x.ports || []).some((y) => y.host === host && y.proto === proto));
      if (clash) return back(`${clash.name} already uses server port ${host}.`, 'error');
      store.update(() => { vm.ports = [...(vm.ports || []), { host, guest, proto }].slice(0, 20); });
      store.event(`${who(s)} forwarded ${proto.toUpperCase()} port ${host} to ${vm.name}'s port ${guest}`);
      return back(state === 'stopped' ? 'Saved.' : 'Saved. It applies at the next start.');
    }
    if (sub === '/ports/remove') {
      const i = Number(form.i);
      store.update(() => { vm.ports = (vm.ports || []).filter((_, j) => j !== i); });
      return back(state === 'stopped' ? 'Removed.' : 'Removed. It applies at the next start.');
    }
    if (sub === '/clone') {
      if (state !== 'stopped') return back('Shut the machine down to clone it (its disk must not change while it\u2019s copied).', 'error');
      const name = String(form.name || '').trim().slice(0, 60);
      if (!name) return back('Give the clone a name.', 'error');
      if (Object.values(st.vms).some((x) => x.name.toLowerCase() === name.toLowerCase())) return back(`There's already a machine called ${name}.`, 'error');
      const copy = importer.cloneVm(vm, name);
      setFlash(s, `Cloning ${vm.name} as ${copy.name}. Don\u2019t start ${vm.name} until the copy is done.`);
      return U.redirect(res, `/vms/${copy.id}`);
    }
    if (sub === '/delete') {
      if (state !== 'stopped') return back('Shut the machine down first.', 'error');
      if (vm.importing && !vm.importing.error) return back('Wait for the import to finish (or fail) first.', 'error');
      if (form.sure !== '1') return back('Tick the box to say you\u2019re sure.', 'error');
      qemu.removeFiles(vm.id);
      store.update((x) => { delete x.vms[vm.id]; });
      store.event(`${who(s)} deleted ${vm.name} and its disk`);
      return back(`${vm.name} was deleted.`, 'ok', '/');
    }
    return U.html(res, V.errorPage({ csrf, admin, title: 'Not found', message: 'There is no page here.' }), 404);
  }

  if (!admin) return U.html(res, V.errorPage({ csrf, admin, title: 'Not allowed', message: 'Only administrators can open this page.' }), 403);

  // ---- New machine ----
  if (p === '/new' && req.method === 'GET') return U.html(res, V.newPage({ csrf, isoList: isos.list(), free: isos.freeSpace() }));
  if (p === '/new' && req.method === 'POST') {
    const again = (error) => U.html(res, V.newPage({ csrf, isoList: isos.list(), form, error, free: isos.freeSpace() }), 400);
    const name = String(form.name || '').trim().slice(0, 60);
    if (!name) return again('Give it a name.');
    if (Object.values(st.vms).some((x) => x.name.toLowerCase() === name.toLowerCase())) return again(`There's already a machine called ${name}.`);
    const pr = presets.get(form.preset);
    const num = (v, lo, hi) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };
    const ram = num(form.ram, 16, 65536);
    const cpus = num(form.cpus, 1, 16);
    const diskSize = num(form.diskSize, 1, 4096);
    if (!ram || !cpus || !diskSize) return again('Memory, cores and disk size must be whole numbers.');
    const cdrom = form.cdrom && isos.resolve(form.cdrom) ? String(form.cdrom) : '';
    const id = importer.freeId(name);
    const vm = {
      id, name, preset: presets.PRESETS[form.preset] ? form.preset : 'other', ram, cpus, diskSize,
      ...Object.fromEntries(presets.FIELDS.map((f) => [f, pr[f]])),
      cdrom, boot: form.boot === 'network' ? 'network' : 'disk', mac: qemu.newMac(), ports: [], shared: form.shared === '1', users: [], autostart: false,
      idleMinutes: config.IDLE_MINUTES, notes: '', createdAt: new Date().toISOString(),
    };
    if (vm.boot === 'network' && vm.nic === 'none') vm.nic = 'e1000';
    try { await qemu.createDisk(id, diskSize); } catch (e) { return again(`The disk couldn't be made: ${e.message}`); }
    store.update((x) => { x.vms[id] = vm; });
    store.event(`${who(s)} made ${name} (${pr.label})`);
    if (form.start === '1') {
      try { await startVm(vm, s); return U.redirect(res, `/vms/${id}/screen`); } catch (e) { setFlash(s, `${name} was made, but didn't start: ${e.message}`, 'error'); }
    }
    return U.redirect(res, `/vms/${id}`);
  }

  // ---- CD images ----
  if (p === '/isos' && req.method === 'GET') {
    const usedBy = {};
    for (const vm of Object.values(st.vms)) if (vm.cdrom) (usedBy[vm.cdrom] = usedBy[vm.cdrom] || []).push(vm.name);
    const f = takeFlash(s);
    return U.html(res, V.isosPage({ csrf, list: isos.list(), transfers: [...isos.transfers.values()].reverse(), free: isos.freeSpace(), usedBy, flashMsg: f.msg, flashKind: f.kind }));
  }
  if (p === '/isos/download' && req.method === 'POST') {
    const url2 = String(form.url || '').trim();
    let name = isos.cleanName(form.name || '');
    if (!name) { try { name = isos.cleanName(decodeURIComponent(new URL(url2).pathname.split('/').pop() || '')); } catch { name = ''; } }
    if (!name) { setFlash(s, 'Give the file a name.', 'error'); return U.redirect(res, '/isos'); }
    try {
      isos.download(url2, name).then(() => store.event(`Downloaded the CD image ${name}`), (e) => store.event(`Downloading ${name} failed: ${e.message}`));
      store.event(`${who(s)} started downloading ${name}`);
      setFlash(s, `Downloading ${name}. This page shows its progress.`);
    } catch (e) { setFlash(s, e.message, 'error'); }
    return U.redirect(res, '/isos');
  }
  if (p === '/isos/delete' && req.method === 'POST') {
    try {
      const ref = String(form.ref || '');
      isos.remove(ref);
      store.update((x) => { for (const vm of Object.values(x.vms)) if (vm.cdrom === ref) vm.cdrom = ''; });
      store.event(`${who(s)} deleted the CD image ${isos.nameOf(ref)}`);
      setFlash(s, `${isos.nameOf(ref)} was deleted.`);
    } catch (e) { setFlash(s, e.message, 'error'); }
    return U.redirect(res, '/isos');
  }

  // ---- Import ----
  if (p === '/import' && req.method === 'GET') {
    const importing = Object.values(st.vms).map((x) => (x.importing ? x.importing.from : (x.notes || '').replace(/^Imported from /, ''))).filter(Boolean);
    const f = takeFlash(s);
    return U.html(res, V.importPage({ csrf, found: importer.candidates(), isoList: isos.list(), importing, free: isos.freeSpace(), flashMsg: f.msg, flashKind: f.kind }));
  }
  if (p === '/import' && req.method === 'POST') {
    try {
      const name = String(form.name || '').trim();
      if (!name) throw new Error('Give it a name.');
      const cdrom = form.cdrom && isos.resolve(form.cdrom) ? String(form.cdrom) : '';
      const vm = importer.importDisk({ rel: String(form.rel || ''), name, preset: String(form.preset || 'other'), cdrom });
      return U.redirect(res, `/vms/${vm.id}`);
    } catch (e) { setFlash(s, e.message, 'error'); return U.redirect(res, '/import'); }
  }

  if (p === '/activity' && req.method === 'GET') return U.html(res, V.activityPage({ csrf, log: st.log.slice(0, 300) }));

  return U.html(res, V.errorPage({ csrf, admin, title: 'Not found', message: 'There is no page here.' }), 404);
}

// The noVNC files (ES modules), from public/novnc.
function novnc(res, p) {
  const rel = decodeURIComponent(p.slice('/novnc/'.length));
  const full = path.resolve(NOVNC, rel);
  if (!full.startsWith(NOVNC + path.sep) || !/\.(js|json)$/.test(full) || !fs.existsSync(full)) return U.send(res, 404, 'Not found', { 'Content-Type': 'text/plain' });
  return U.send(res, 200, fs.readFileSync(full), { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
}

// ---------------------------------------------------------------------------
// The web server.
// ---------------------------------------------------------------------------
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    if (!config.ALLOW_PUBLIC && !U.isPrivate(U.clientIp(req))) return U.send(res, 403, 'Virtual Machines only answers on your own network.', { 'Content-Type': 'text/plain' });
    if (p === '/health') return U.json(res, { ok: true, running: qemu.procs.size, kvm: qemu.hasKvm() });
    if (STATIC[p]) {
      const [file, type] = STATIC[p];
      return U.send(res, 200, fs.readFileSync(path.join(PUBLIC, file)), { 'Content-Type': type, 'Cache-Control': 'public, max-age=300' });
    }
    if (p.startsWith('/novnc/')) return novnc(res, p);
    if (await auth.handle(req, res, url)) return;
    const s = auth.guard(req, res, url);
    if (!s) return;
    const csrf = U.csrfToken(req, res);
    res.signinHeader = auth.headerHtml(s, auth.csrf(req, res));
    return await pages(req, res, url, s, csrf);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) U.json(res, { error: e.status === 413 ? 'Too much data.' : 'Something went wrong.' }, e.status || 500);
  }
});

// The screens: WebSocket upgrades to /vms/<id>/ws, for signed-in people who
// may use that machine, from pages on this same address.
server.on('upgrade', (req, socket, head) => {
  socket.on('error', () => {});
  const m = /^\/vms\/([a-z0-9-]{1,48})\/ws$/.exec(new URL(req.url, 'http://localhost').pathname);
  if (!m) return vnc.refuse(socket, 404, 'Not Found');
  if (!config.ALLOW_PUBLIC && !U.isPrivate(U.clientIp({ socket }))) return vnc.refuse(socket, 403, 'Forbidden');
  const origin = String(req.headers.origin || '');
  if (origin) {
    let host = '';
    try { host = new URL(origin).host; } catch { /* bad origin */ }
    if (host !== req.headers.host) return vnc.refuse(socket, 403, 'Forbidden');
  }
  const s = auth.current(req);
  const vm = store.load().vms[m[1]];
  if (!s || !mayUse(s, vm)) return vnc.refuse(socket, 403, 'Forbidden');
  if (!qemu.isRunning(vm.id)) return vnc.refuse(socket, 409, 'The machine is off.');
  vnc.bridge(req, socket, head, qemu.paths(vm.id).vnc, null, () => qemu.touch(vm.id));
});

// ---------------------------------------------------------------------------
// Starting and stopping the app.
// ---------------------------------------------------------------------------
let shuttingDown = false;
store.load();
fs.mkdirSync(qemu.MACHINES, { recursive: true });
fs.mkdirSync(isos.LIBRARY, { recursive: true });
try { fs.mkdirSync(config.IMPORT_DIR, { recursive: true }); } catch { /* read-only: it's there */ }
// An import cut short by a restart can't be finished.
store.update((x) => {
  for (const vm of Object.values(x.vms)) if (vm.importing && !vm.importing.error) vm.importing.error = 'The app restarted during the import';
});
if (!fs.existsSync(path.join(NOVNC, 'core', 'rfb.js'))) console.error('The noVNC viewer is missing (public/novnc): screens won\u2019t show. Reinstall the app.');
server.listen(config.WEB_PORT, () => console.log(`Virtual Machines on port ${config.WEB_PORT}${qemu.hasKvm() ? ', with KVM' : ', WITHOUT KVM (slow)'}`));

importer.autoImport().catch((e) => console.error('importing:', e.message));

// Idle machines: nobody has used the keyboard or mouse for their idle time.
// First the power button (the system shuts down properly); if it's still on
// three minutes later, it's switched off.
setInterval(() => {
  const now = Date.now();
  for (const [id, rec] of qemu.procs) {
    const vm = store.load().vms[id];
    if (!vm || rec.state === 'starting') continue;
    const limit = idleLimit(vm);
    if (!limit) continue;
    if (!rec.idleStop && now - rec.lastInput > limit * 60e3) {
      rec.idleStop = now;
      store.event(`${vm.name} wasn't used for ${limit} minutes: shutting it down`);
      qemu.shutdown(id).catch(() => {});
    } else if (rec.idleStop && now - rec.idleStop > 3 * 60e3 && !rec.idleForced) {
      rec.idleForced = true;
      store.event(`${vm.name} didn't shut down by itself: switching it off`);
      qemu.forceOff(id).catch(() => {});
    }
  }
}, 30e3).unref();
// Machines marked "start when the server starts".
setTimeout(async () => {
  for (const vm of Object.values(store.load().vms)) {
    if (vm.autostart && !vm.importing && !qemu.isRunning(vm.id)) await startVm(vm, null).catch((e) => store.event(`${vm.name} didn't start: ${e.message}`));
  }
}, 2000).unref();

// Stop cleanly: shut the machines down (power button, then the plug), then exit.
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    server.close();
    await qemu.stopAll(config.SHUTDOWN_SECONDS).catch(() => {});
    process.exit(0);
  });
}
