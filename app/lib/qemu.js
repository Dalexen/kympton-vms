'use strict';
// ============================================================================
// qemu.js — runs the machines. Each running machine is one QEMU process,
// started by this app, with two sockets in RUN_DIR:
//   <id>.qmp  QEMU's control channel (QMP: JSON messages), used to shut the
//             machine down, restart it, change its CD and take screenshots;
//   <id>.vnc  its screen, keyboard and mouse (VNC), which lib/vnc.js passes
//             on to the browser.
// Neither is reachable from the network: only this app talks to them.
// Disks are qcow2 files (they only take the space they use), made, grown
// and converted with qemu-img.
// ============================================================================
const fs = require('fs');
const net = require('net');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const config = require('./config');
const presets = require('./presets');

const MACHINES = path.join(config.VM_DIR, 'machines');
const procs = new Map();   // id → { child, qmp, state, startedAt, log, stopRequested, shotAt, lastInput, idleStop }
const lastExit = new Map(); // id → { at, code, signal, message, expected }

// Where a machine's files are.
function paths(id) {
  const dir = path.join(MACHINES, id);
  return {
    dir,
    disk: path.join(dir, 'disk.qcow2'),
    qmp: path.join(config.RUN_DIR, `${id}.qmp`),
    vnc: path.join(config.RUN_DIR, `${id}.vnc`),
    shot: path.join(config.RUN_DIR, `${id}.png`),
    tftp: path.join(config.RUN_DIR, `${id}-tftp`),     // the network-boot script (lib below)
  };
}

// NetBoot's address: NETBOOT_URL, or port 8086 on this server's own network address.
function netbootUrl() {
  if (config.NETBOOT_URL) return config.NETBOOT_URL.replace(/\/+$/, '');
  const os = require('os');
  // Home networks first (192.168.…), not Docker's own (172.16–31.…) or VPN ones (100.…).
  const all = Object.values(os.networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal)
    .map((a) => a.address).filter((ip) => !/^(172\.(1[6-9]|2\d|3[01])\.|100\.)/.test(ip));
  const ip = all.find((x) => x.startsWith('192.168.')) || all[0];
  return ip ? `http://${ip}:8086` : 'http://10.0.2.2:8086';   // 10.0.2.2: the server itself, as the machine sees it
}

// True if this server can run machines at full speed (KVM).
function hasKvm() {
  try { fs.accessSync('/dev/kvm', fs.constants.R_OK | fs.constants.W_OK); return true; } catch { return false; }
}

// QEMU option values use "," as a separator; a real comma is written ",,".
const q = (s) => String(s).replace(/,/g, ',,');

// A new network card address in QEMU's range (52:54:00:…).
const newMac = () => '52:54:00:' + [...crypto.randomBytes(3)].map((b) => b.toString(16).padStart(2, '0')).join(':');

// ---------------------------------------------------------------------------
// The QEMU command line for a machine.
// ---------------------------------------------------------------------------
function args(vm, isoPath) {
  const p = paths(vm.id);
  const kvm = hasKvm();
  const a = [];
  a.push('-name', `guest=${q(vm.name)},process=kympton-${vm.id}`);
  a.push('-machine', `${vm.machine === 'q35' ? 'q35' : 'pc'},accel=${kvm ? 'kvm' : 'tcg'}`);
  // "host" means "this server's processor" and needs KVM; without it, QEMU's own "max".
  const cpu = String(vm.cpu || 'host');
  a.push('-cpu', kvm ? cpu : cpu.replace(/^host\b/, 'max'));
  a.push('-smp', String(Math.max(1, Math.min(64, Number(vm.cpus) || 1))));
  a.push('-m', String(Math.max(16, Number(vm.ram) || 512)));

  // The hard disk.
  const disk = `file=${q(p.disk)},format=qcow2,cache=writeback,discard=unmap`;
  if (vm.disk === 'virtio') a.push('-drive', `${disk},if=virtio`);
  else if (vm.disk === 'sata' && vm.machine !== 'q35') {
    // The PC board has IDE only: add a SATA (AHCI) controller for the disk.
    a.push('-device', 'ahci,id=ahci0', '-drive', `${disk},if=none,id=hd0`, '-device', 'ide-hd,drive=hd0,bus=ahci0.0');
  } else a.push('-drive', `${disk},if=ide,index=0,media=disk`);   // IDE (on Q35 its IDE is SATA)
  // The CD drive: always there, so a CD can go in or out while the machine runs.
  a.push('-drive', `if=ide,index=2,media=cdrom,id=cd0${isoPath ? `,file=${q(isoPath)},format=raw` : ''}`);
  // Start from the disk, or the CD if the disk can't start (or the CD first, or the network first).
  const order = vm.boot === 'cdrom' ? 'dc' : vm.boot === 'network' && vm.nic && vm.nic !== 'none' ? 'ncd' : 'cd';
  a.push('-boot', `order=${order},menu=on,splash-time=2500`);

  // Graphics, network, mouse, clock.
  a.push('-vga', ['cirrus', 'std', 'vmware', 'virtio'].includes(vm.vga) ? vm.vga : 'std');
  if (!vm.nic || vm.nic === 'none') a.push('-nic', 'none');
  else {
    const fwd = (vm.ports || []).map((x) => `,hostfwd=${x.proto === 'udp' ? 'udp' : 'tcp'}::${Number(x.host)}-:${Number(x.guest)}`).join('');
    const model = vm.nic === 'virtio' ? 'virtio-net-pci' : vm.nic;
    // Network boot: the card's own boot program (iPXE) gets an address from QEMU and
    // loads netboot.ipxe from QEMU's small TFTP server, which chains to NetBoot's menu.
    const tftp = vm.boot === 'network' ? `,tftp=${q(p.tftp)},bootfile=netboot.ipxe` : '';
    a.push('-netdev', `user,id=net0${fwd}${tftp}`, '-device', `${model},netdev=net0,mac=${vm.mac}`);
  }
  const usb = { 'ohci-tablet': 'pci-ohci', 'uhci-tablet': 'piix3-usb-uhci', 'xhci-tablet': 'qemu-xhci' }[vm.usb];
  if (usb) a.push('-device', `${usb},id=usb0`, '-device', 'usb-tablet,bus=usb0.0');
  a.push('-rtc', `base=${vm.rtc === 'utc' ? 'utc' : 'localtime'}`);

  // Its screen and control channel: sockets only this app can reach.
  a.push('-vnc', `unix:${p.vnc}`);
  a.push('-qmp', `unix:${p.qmp},server=on,wait=off`);
  a.push('-monitor', 'none', '-serial', 'none', '-parallel', 'none');
  return a;
}

// ---------------------------------------------------------------------------
// QMP: QEMU's control channel. One JSON message per line; every command gets
// an answer with the same "id".
// ---------------------------------------------------------------------------
class Qmp {
  constructor(sockPath, onEvent) {
    this.sockPath = sockPath;
    this.onEvent = onEvent;
    this.waiting = new Map();
    this.next = 1;
    this.buf = '';
  }
  // Connect, read the greeting and switch to command mode.
  connect() {
    return new Promise((resolve, reject) => {
      const sock = net.createConnection(this.sockPath);
      this.sock = sock;
      let greeted = false;
      sock.setEncoding('utf8');
      sock.on('data', (d) => {
        this.buf += d;
        let i;
        while ((i = this.buf.indexOf('\n')) >= 0) {
          const line = this.buf.slice(0, i).trim();
          this.buf = this.buf.slice(i + 1);
          if (!line) continue;
          let msg;
          try { msg = JSON.parse(line); } catch { continue; }
          if (msg.QMP && !greeted) { greeted = true; this.cmd('qmp_capabilities').then(resolve, reject); continue; }
          if (msg.event) { if (this.onEvent) this.onEvent(msg); continue; }
          const w = this.waiting.get(msg.id);
          if (!w) continue;
          this.waiting.delete(msg.id);
          if (msg.error) w.reject(new Error(msg.error.desc || 'QEMU refused.'));
          else w.resolve(msg.return);
        }
      });
      sock.on('error', (e) => { if (!greeted) reject(e); this.failAll(e); });
      sock.on('close', () => this.failAll(new Error('The machine stopped.')));
    });
  }
  failAll(e) { for (const w of this.waiting.values()) w.reject(e); this.waiting.clear(); }
  // Send a command; resolves with QEMU's answer.
  cmd(execute, args, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      if (!this.sock || this.sock.destroyed) { reject(new Error('The machine isn\u2019t running.')); return; }
      const id = this.next++;
      const t = setTimeout(() => { this.waiting.delete(id); reject(new Error('QEMU didn\u2019t answer.')); }, timeoutMs);
      this.waiting.set(id, { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } });
      this.sock.write(JSON.stringify(args ? { execute, arguments: args, id } : { execute, id }) + '\n');
    });
  }
  // A monitor command, for the few things easier said that way.
  hmp(line) { return this.cmd('human-monitor-command', { 'command-line': line }); }
  close() { try { this.sock.destroy(); } catch { /* closed */ } }
}

// ---------------------------------------------------------------------------
// Starting and stopping.
// ---------------------------------------------------------------------------
const state = (id) => (procs.get(id) ? procs.get(id).state : 'stopped');
const isRunning = (id) => procs.has(id);
const logOf = (id) => (procs.get(id) ? procs.get(id).log : (lastExit.get(id) || {}).log || []);

// Wait until a file exists (QEMU makes its sockets a moment after starting).
async function waitForFile(file, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fs.existsSync(file)) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}

// Start a machine. onStop(vm, info) is called when it stops, for any reason.
async function start(vm, { isoPath = '', onStop } = {}) {
  if (procs.has(vm.id)) throw new Error(`${vm.name} is already running.`);
  const p = paths(vm.id);
  if (!fs.existsSync(p.disk)) throw new Error(`${vm.name}'s disk is missing (${p.disk}).`);
  fs.mkdirSync(config.RUN_DIR, { recursive: true });
  for (const f of [p.qmp, p.vnc, p.shot]) fs.rmSync(f, { force: true });
  if (vm.boot === 'network') {
    if (!vm.nic || vm.nic === 'none') throw new Error(`${vm.name} has no network card, so it can't start from the network. Choose a card in its settings.`);
    fs.mkdirSync(p.tftp, { recursive: true });
    // "|| exit": if NetBoot doesn't answer, go on to the CD and the disk.
    fs.writeFileSync(path.join(p.tftp, 'netboot.ipxe'), `#!ipxe\ndhcp\nchain ${netbootUrl()}/boot.ipxe || exit\n`);
  }
  const argv = args(vm, isoPath);
  const child = spawn(config.QEMU, argv, { stdio: ['ignore', 'pipe', 'pipe'] });
  const rec = { child, qmp: null, state: 'starting', startedAt: new Date().toISOString(), log: [], stopRequested: 0, shotAt: 0, lastInput: Date.now(), idleStop: 0 };
  procs.set(vm.id, rec);
  const addLog = (d) => {
    for (const line of String(d).split('\n').map((x) => x.trim()).filter(Boolean)) rec.log.push(line.slice(0, 400));
    if (rec.log.length > 200) rec.log.splice(0, rec.log.length - 200);
  };
  child.stdout.on('data', addLog);
  child.stderr.on('data', addLog);
  let spawnError = null;
  child.on('error', (e) => { spawnError = e; addLog(e.code === 'ENOENT' ? `${config.QEMU} isn't installed.` : e.message); });
  child.on('exit', (code, signal) => {
    if (rec.qmp) rec.qmp.close();
    procs.delete(vm.id);
    for (const f of [p.qmp, p.vnc]) fs.rmSync(f, { force: true });
    const expected = Boolean(rec.stopRequested) || code === 0;
    const info = { at: new Date().toISOString(), code, signal, expected, log: rec.log.slice(-40), message: rec.log.slice(-3).join(' ') };
    lastExit.set(vm.id, info);
    if (onStop) onStop(vm, info);
  });
  // Wait for the control socket and connect to it.
  const ok = await waitForFile(p.qmp, 15000);
  if (spawnError || !ok || !procs.has(vm.id)) {
    if (procs.has(vm.id)) child.kill('SIGKILL');
    const why = rec.log.slice(-3).join(' ') || (spawnError && spawnError.message) || 'QEMU didn\u2019t start.';
    throw new Error(why);
  }
  rec.qmp = new Qmp(p.qmp, (ev) => {
    if (ev.event === 'POWERDOWN' || ev.event === 'SHUTDOWN') rec.state = 'stopping';
    if (ev.event === 'RESET') rec.state = 'running';
  });
  try { await rec.qmp.connect(); } catch (e) { child.kill('SIGKILL'); throw new Error(`Couldn't control the machine: ${e.message}`); }
  if (rec.state === 'starting') rec.state = 'running';
  return rec;
}

// Someone used the keyboard or mouse (or started it): it isn't idle.
function touch(id) {
  const rec = procs.get(id);
  if (rec) { rec.lastInput = Date.now(); rec.idleStop = 0; }
}

// Ask the operating system to shut down (like pressing the power button once).
async function shutdown(id) {
  const rec = procs.get(id);
  if (!rec) return;
  rec.stopRequested = Date.now();
  rec.state = 'stopping';
  await rec.qmp.cmd('system_powerdown');
}
// Switch it off at once (like pulling the plug).
async function forceOff(id) {
  const rec = procs.get(id);
  if (!rec) return;
  rec.stopRequested = Date.now();
  rec.state = 'stopping';
  try { await rec.qmp.cmd('quit', null, 5000); } catch { /* it may stop before answering */ }
  setTimeout(() => { if (procs.get(id) === rec) rec.child.kill('SIGKILL'); }, 8000).unref();
}
// Press the reset button.
async function reset(id) {
  const rec = procs.get(id);
  if (rec) await rec.qmp.cmd('system_reset');
}
// Press Ctrl+Alt+Delete.
async function ctrlAltDel(id) {
  const rec = procs.get(id);
  if (rec) await rec.qmp.cmd('send-key', { keys: ['ctrl', 'alt', 'delete'].map((k) => ({ type: 'qcode', data: k })) });
}
// Put a CD in (isoPath) or take it out (''), even if the system has locked the drive.
async function changeCd(id, isoPath) {
  const rec = procs.get(id);
  if (!rec) return;
  if (!isoPath) {
    try { await rec.qmp.cmd('eject', { device: 'cd0', force: true }); } catch { await rec.qmp.hmp('eject -f cd0'); }
    return;
  }
  try {
    await rec.qmp.cmd('blockdev-change-medium', { device: 'cd0', filename: isoPath, format: 'raw', 'read-only-mode': 'read-only', force: true });
  } catch {
    const r = await rec.qmp.hmp(`change cd0 "${isoPath.replace(/["\\]/g, '\\$&')}" raw`);
    if (r && String(r).trim()) throw new Error(String(r).trim());
  }
}
// A picture of the screen (PNG), at most every 4 seconds. Returns its path or ''.
async function screenshot(id) {
  const rec = procs.get(id);
  if (!rec || !rec.qmp) return '';
  const p = paths(id);
  if (Date.now() - rec.shotAt > 4000 || !fs.existsSync(p.shot)) {
    rec.shotAt = Date.now();
    try { await rec.qmp.cmd('screendump', { filename: p.shot, format: 'png' }, 8000); } catch { return fs.existsSync(p.shot) ? p.shot : ''; }
  }
  return fs.existsSync(p.shot) ? p.shot : '';
}

// Shut every machine down (when the app stops): power button first, then
// the plug after `seconds`.
async function stopAll(seconds) {
  const ids = [...procs.keys()];
  if (!ids.length) return;
  console.log(`Shutting down ${ids.length} machine(s)`);
  await Promise.all(ids.map((id) => shutdown(id).catch(() => {})));
  const end = Date.now() + seconds * 1000;
  while (procs.size && Date.now() < end) await new Promise((r) => setTimeout(r, 500));
  for (const id of procs.keys()) await forceOff(id).catch(() => {});
  const hard = Date.now() + 5000;
  while (procs.size && Date.now() < hard) await new Promise((r) => setTimeout(r, 200));
}

// ---------------------------------------------------------------------------
// Disks (qemu-img).
// ---------------------------------------------------------------------------
function qemuImg(argv, timeout = 120000) {
  return new Promise((resolve, reject) => {
    execFile(config.QEMU_IMG, argv, { timeout, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error(String(stderr || err.message).trim().split('\n').pop()));
      else resolve(stdout);
    });
  });
}
// Make a new, empty disk of `gb` gigabytes (it takes almost no space until used).
async function createDisk(id, gb) {
  const p = paths(id);
  fs.mkdirSync(p.dir, { recursive: true });
  await qemuImg(['create', '-q', '-f', 'qcow2', '-o', 'lazy_refcounts=on', p.disk, `${gb}G`]);
}
// Make a disk bigger (the machine must be off). The partition inside is grown in the operating system.
async function growDisk(id, gb) {
  await qemuImg(['resize', '-q', '-f', 'qcow2', paths(id).disk, `${gb}G`]);
}
// { virtual, actual } sizes in bytes, or null. Works while the machine runs.
async function diskInfo(id) {
  try {
    const j = JSON.parse(await qemuImg(['info', '-U', '--output=json', paths(id).disk], 15000));
    return { virtual: j['virtual-size'], actual: j['actual-size'] };
  } catch { return null; }
}
// Copy another disk (raw, qcow2, vmdk, vdi, vhd, vhdx) into a new qcow2 disk.
// onProgress(percent). Resolves when done.
function convertDisk(src, id, onProgress) {
  const p = paths(id);
  fs.mkdirSync(p.dir, { recursive: true });
  const part = p.disk + '.part';
  return new Promise((resolve, reject) => {
    const child = spawn(config.QEMU_IMG, ['convert', '-p', '-O', 'qcow2', '-o', 'lazy_refcounts=on', src, part], { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      const m = /\((\d+(?:\.\d+)?)\/100%\)[^(]*$/.exec(d);
      if (m && onProgress) onProgress(Number(m[1]));
    });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => reject(e));
    child.on('exit', (code) => {
      if (code === 0) { fs.renameSync(part, p.disk); resolve(); return; }
      fs.rmSync(part, { force: true });
      reject(new Error(err.trim().split('\n').pop() || `qemu-img stopped (${code}).`));
    });
  });
}
// Copy a machine's disk for a clone (the machine must be off), the same way.
const copyDisk = (fromId, toId, onProgress) => convertDisk(paths(fromId).disk, toId, onProgress);

// Delete a machine's folder (disk included).
function removeFiles(id) {
  const p = paths(id);
  if (!p.dir.startsWith(MACHINES + path.sep)) throw new Error('Not a machine folder.');
  fs.rmSync(p.dir, { recursive: true, force: true });
}

// The emulator's version, for the pages ("QEMU 10.1.2"), or ''.
let version = '';
execFile(config.QEMU, ['--version'], { timeout: 10000 }, (e, out) => { if (!e) version = String(out).split('\n')[0].replace(/^QEMU emulator version\s*/i, 'QEMU ').trim(); });

module.exports = {
  MACHINES, paths, hasKvm, newMac, args, state, isRunning, logOf, lastExit, netbootUrl,
  start, shutdown, forceOff, reset, ctrlAltDel, changeCd, screenshot, stopAll, touch,
  createDisk, growDisk, diskInfo, convertDisk, copyDisk, removeFiles,
  version: () => version, procs, presets,
};
