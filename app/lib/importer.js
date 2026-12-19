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

// Import one disk as a new machine. Returns the machine at once; the copy runs
// in the background (the machine shows "Importing …%" until it's done).
function importDisk({ rel, name, preset, cdrom = '' }) {
  const src = candidates().find((c) => c.rel === rel);
  if (!src) throw new Error('That disk isn\u2019t in the import folder any more.');
  const pr = presets.get(preset);
  const id = freeId(name);
  const vm = {
    id, name: String(name).trim().slice(0, 60) || id, preset: presets.PRESETS[preset] ? preset : 'other',
    ram: pr.ram, cpus: pr.cpus, diskSize: Math.max(1, Math.ceil(src.size / 1073741824)),
    ...Object.fromEntries(presets.FIELDS.map((f) => [f, pr[f]])),
    cdrom, boot: 'disk', mac: savedMac(src.dir) || qemu.newMac(), ports: [], shared: false, autostart: false,
    notes: `Imported from ${src.rel}`, createdAt: new Date().toISOString(),
    importing: { from: src.rel, pct: 0, error: '' },
  };
  store.update((s) => { s.vms[id] = vm; });
  store.event(`Importing ${vm.name} from ${src.rel}`);
  let lastSave = 0;
  qemu.convertDisk(src.full, id, (pct) => {
    vm.importing.pct = pct;                                   // shown live; saved now and then
    if (Date.now() - lastSave > 15000) { lastSave = Date.now(); store.save(); }
  }).then(async () => {
    const info = await qemu.diskInfo(id);
    store.update((s) => {
      const v = s.vms[id];
      if (!v) return;
      delete v.importing;
      if (info) v.diskSize = Math.ceil(info.virtual / 1073741824);
    });
    store.event(`Imported ${vm.name} (${src.rel})`);
  }).catch((e) => {
    store.update((s) => { if (s.vms[id]) s.vms[id].importing = { from: src.rel, pct: 0, error: e.message }; });
    store.event(`Importing ${vm.name} failed: ${e.message}`);
  });
  return vm;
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

module.exports = { candidates, importDisk, autoImport, freeId };
