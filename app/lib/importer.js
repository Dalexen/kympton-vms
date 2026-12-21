'use strict';
// ============================================================================
// importer.js — brings in machines from other VM apps. Their disks go in the
// import folder (IMPORT_DIR, read-only is fine); each is copied into a new
// qcow2 disk here (only the used part takes space), so the original stays
// untouched and can be deleted once the new machine works.
//
// Understands raw disks (.img, .raw: qemux/qemu, dockur/windows), qcow2,
// VMware (.vmdk), VirtualBox (.vdi) and Hyper-V/Virtual PC (.vhd, .vhdx).
// A network card address saved next to a disk (qemux's "qemu.mac") is kept,
// so the system inside sees the same card.
// ============================================================================
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { pipeline } = require('stream/promises');
const config = require('./config');
const store = require('./store');
const qemu = require('./qemu');
const isos = require('./isos');
const presets = require('./presets');
const { slug } = require('./util');

const DISK = /\.(img|raw|qcow2|vmdk|vdi|vhd|vhdx)$/i;

// Disks in the import folder (three levels deep): [{ rel, full, size, dir }]
function candidates(dir = config.IMPORT_DIR, depth = 0, prefix = '') {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  const out = [];
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const full = path.join(dir, e.name);
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory() && depth < 3) out.push(...candidates(full, depth + 1, rel));
    else if (e.isFile() && DISK.test(e.name)) {
      let size = 0;
      try { size = fs.statSync(full).size; } catch { /* gone */ }
      if (size >= 1024 * 1024) out.push({ rel, full, size, dir });
    }
  }
  return out;
}

// The network card address saved next to a disk by qemux/dockur, or ''.
function savedMac(dir) {
  for (const f of ['qemu.mac', 'mac']) {
    try {
      const m = fs.readFileSync(path.join(dir, f), 'utf8').trim().toLowerCase();
      if (/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(m)) return m;
    } catch { /* none */ }
  }
  return '';
}

// A folder name for a new machine that isn't taken: "windows-2000", "windows-2000-2", …
function freeId(name) {
  const base = slug(name) || 'machine';
  const taken = (id) => store.load().vms[id] || fs.existsSync(qemu.paths(id).dir);
  if (!taken(base)) return base;
  for (let i = 2; ; i++) if (!taken(`${base}-${i}`)) return `${base}-${i}`;
}

// Add a machine whose disk is copied from `copy(id, onProgress)` in the
// background (the machine shows "Importing …%" until it's done). Returns it at once.
function addCopying(vm, from, copy, after = () => {}) {
  vm.importing = { from, pct: 0, error: '' };
  store.update((s) => { s.vms[vm.id] = vm; });
  let lastSave = 0;
  copy(vm.id, (pct) => {
    vm.importing.pct = pct;                                   // shown live; saved now and then
    if (Date.now() - lastSave > 15000) { lastSave = Date.now(); store.save(); }
  }).then(async () => {
    const info = await qemu.diskInfo(vm.id);
    store.update((s) => {
      const v = s.vms[vm.id];
      if (!v) return;
      delete v.importing;
      if (info) v.diskSize = Math.ceil(info.virtual / 1073741824);
    });
    store.event(`${vm.name} is ready (copied from ${from})`);
  }).catch((e) => {
    store.update((s) => { if (s.vms[vm.id]) s.vms[vm.id].importing = { from, pct: 0, error: e.message }; });
    store.event(`Copying ${vm.name}'s disk failed: ${e.message}`);
  }).finally(after);
  return vm;
}

// A new machine's settings for a disk of `bytes` and a kind.
function fresh({ name, preset, cdrom = '', bytes = 0, mac = '', notes = '' }) {
  const pr = presets.get(preset);
  const id = freeId(name);
  return {
    id, name: String(name).trim().slice(0, 60) || id, preset: presets.PRESETS[preset] ? preset : 'other',
    ram: pr.ram, cpus: pr.cpus, diskSize: Math.max(1, Math.ceil(bytes / 1073741824)),
    ...Object.fromEntries(presets.FIELDS.map((f) => [f, pr[f]])),
    cdrom, boot: 'disk', mac: mac || qemu.newMac(), ports: [], shared: false, users: [], autostart: false,
    notes, createdAt: new Date().toISOString(),
  };
}

// Import one disk from the import folder as a new machine.
function importDisk({ rel, name, preset, cdrom = '' }) {
  const src = candidates().find((c) => c.rel === rel);
  if (!src) throw new Error('That disk isn\u2019t in the import folder any more.');
  const vm = fresh({ name, preset, cdrom, bytes: src.size, mac: savedMac(src.dir), notes: `Imported from ${src.rel}` });
  store.event(`Importing ${vm.name} from ${src.rel}`);
  return addCopying(vm, src.rel, (id, onProgress) => qemu.convertDisk(src.full, id, onProgress));
}

// Clone a machine (it must be off): the same settings and a copy of its disk,
// with its own network card address and no forwarded ports (they'd clash).
function cloneVm(vm, name) {
  const copy = JSON.parse(JSON.stringify(vm));
  const id = freeId(name);
  Object.assign(copy, {
    id, name: String(name).trim().slice(0, 60) || id, mac: qemu.newMac(), ports: [], autostart: false,
    notes: `Clone of ${vm.name}`, createdAt: new Date().toISOString(),
  });
  delete copy.importing;
  store.event(`Cloning ${vm.name} as ${copy.name}`);
  return addCopying(copy, vm.name, (newId, onProgress) => qemu.copyDisk(vm.id, newId, onProgress));
}

// ---------------------------------------------------------------------------
// Uploaded machines: a disk file (or a VirtualBox/VMware .ova) sent from the
// browser is saved in <VM_DIR>/uploads, copied into a new machine like an
// import, and deleted once copied.
// ---------------------------------------------------------------------------
const UPLOADS = path.join(config.VM_DIR, 'uploads');
const UPLOADABLE = /\.(img|raw|qcow2|vmdk|vdi|vhd|vhdx|ova)$/i;
const uploads = new Map();   // file name → { name, bytes, total, error, done }
function cleanUpload(name) {
  const n = path.basename(String(name || '')).replace(/[^\w .()+,-]/g, '_').replace(/^\.+/, '').slice(0, 120).trim();
  return UPLOADABLE.test(n) ? n : '';
}
async function upload(req, file, total, { name, preset }) {
  if (!file) throw new Error('Choose a disk file: .qcow2, .vmdk, .vdi, .vhd, .vhdx, .img, .raw or .ova.');
  fs.mkdirSync(UPLOADS, { recursive: true });
  const room = isos.freeSpace(config.VM_DIR) - 2e9;          // keep 2 GB free
  if (total && total * 2 > room) throw new Error('Not enough free disk space: the upload and the machine made from it need about twice its size.');
  if (uploads.has(file) && !uploads.get(file).done) throw new Error(`${file} is already being uploaded.`);
  const t = { name: file, bytes: 0, total, error: '', done: false };
  uploads.set(file, t);
  const dest = path.join(UPLOADS, file);
  async function* count(src) {
    for await (const chunk of src) {
      t.bytes += chunk.length;
      if (t.bytes > room) throw new Error('Not enough free disk space for this file.');
      yield chunk;
    }
  }
  try {
    await pipeline(req, count, fs.createWriteStream(dest + '.part'));
    fs.renameSync(dest + '.part', dest);
  } catch (e) {
    fs.rmSync(dest + '.part', { force: true });
    t.error = e.message;
    throw e;
  } finally { t.done = true; }
  // An .ova is a tar file holding the disk (.vmdk) and a description: unpack it.
  let disk = dest;
  let extra = '';
  if (/\.ova$/i.test(file)) {
    extra = path.join(UPLOADS, file.replace(/\.ova$/i, '') + '-unpacked');
    fs.mkdirSync(extra, { recursive: true });
    try {
      await new Promise((resolve, reject) => execFile('tar', ['-xf', dest, '-C', extra], { timeout: 60 * 60e3 }, (e, o, err) => (e ? reject(new Error(String(err || e.message).trim() || 'It couldn\u2019t be unpacked.')) : resolve())));
    } catch (e) { fs.rmSync(dest, { force: true }); fs.rmSync(extra, { recursive: true, force: true }); throw e; }
    const vmdks = fs.readdirSync(extra).filter((f) => /\.(vmdk|vdi|vhd|vhdx|img|qcow2)$/i.test(f)).map((f) => path.join(extra, f));
    if (!vmdks.length) { fs.rmSync(dest, { force: true }); fs.rmSync(extra, { recursive: true, force: true }); throw new Error('There\u2019s no disk in that .ova file.'); }
    disk = vmdks.sort((a, b) => fs.statSync(b).size - fs.statSync(a).size)[0];   // the biggest one
  }
  const vm = fresh({ name: name || file.replace(/\.[^.]+$/, ''), preset, bytes: fs.statSync(disk).size, notes: `Uploaded as ${file}` });
  store.event(`Uploaded ${file}: making ${vm.name} from it`);
  return addCopying(vm, file, (id, onProgress) => qemu.convertDisk(disk, id, onProgress), () => {
    fs.rmSync(dest, { force: true });                         // the copy is in the machine now (or it failed)
    if (extra) fs.rmSync(extra, { recursive: true, force: true });
  });
}

// At the first start with IMPORT_NAME set: import the first disk found, once,
// with the ISO next to it (copied into the library) in its CD drive.
async function autoImport() {
  if (!config.IMPORT_NAME) return;
  const c = candidates()[0];
  if (!c) return;
  if (store.load().imported.includes(c.rel)) return;
  store.update((s) => { s.imported.push(c.rel); });
  let cdrom = '';
  try {
    const iso = fs.readdirSync(c.dir).find((f) => /\.iso$/i.test(f));
    if (iso) {
      const name = isos.cleanName(`${config.IMPORT_NAME}.iso`);
      if (!fs.existsSync(path.join(isos.LIBRARY, name))) await isos.save(fs.createReadStream(path.join(c.dir, iso)), name, fs.statSync(path.join(c.dir, iso)).size, 'copy');
      cdrom = `library:${name}`;
    }
  } catch (e) { console.error('copying the ISO:', e.message); }
  importDisk({ rel: c.rel, name: config.IMPORT_NAME, preset: config.IMPORT_PRESET, cdrom });
}

module.exports = { candidates, importDisk, cloneVm, upload, uploads, cleanUpload, autoImport, freeId, UPLOADS };
