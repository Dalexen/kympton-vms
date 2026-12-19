'use strict';
// ============================================================================
// isos.js — the CD images (ISO files) machines can use, from three kinds of
// folder:
//   library  /vms/isos: this app's own; upload or download into it, delete
//   extra    ISO_FOLDERS (e.g. NetBoot's images), read-only
//   import   IMPORT_DIR (disks and ISOs from another VM app), read-only
// An ISO is named "<folder id>:<path inside the folder>", e.g.
// "library:Windows 2000 Professional.iso", so a machine's CD drive keeps
// pointing at the same file.
// ============================================================================
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const config = require('./config');

const LIBRARY = path.join(config.VM_DIR, 'isos');

// The folders, in the order the pages show them.
function folders() {
  const out = [{ id: 'library', label: 'This app', dir: LIBRARY, writable: true }];
  for (const pair of config.ISO_FOLDERS.split(',').map((x) => x.trim()).filter(Boolean)) {
    const i = pair.indexOf('=');
    const label = i > 0 ? pair.slice(0, i).trim() : path.basename(pair);
    const dir = (i > 0 ? pair.slice(i + 1) : pair).trim();
    out.push({ id: 'f' + out.length, label, dir, writable: false });
  }
  out.push({ id: 'import', label: 'Import folder', dir: config.IMPORT_DIR, writable: false });
  return out.filter((f) => f.writable || fs.existsSync(f.dir));
}

// Every ISO in a folder (and in its folders, three levels deep).
function scan(dir, depth = 0, prefix = '') {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  const out = [];
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory() && depth < 3) out.push(...scan(path.join(dir, e.name), depth + 1, rel));
    else if (e.isFile() && /\.iso$/i.test(e.name)) {
      let size = 0;
      try { size = fs.statSync(path.join(dir, e.name)).size; } catch { /* gone */ }
      out.push({ rel, name: e.name, size });
    }
  }
  return out;
}

// All ISOs: [{ ref, folder, label, rel, name, size, writable }]
function list() {
  const out = [];
  for (const f of folders()) {
    for (const x of scan(f.dir)) out.push({ ...x, ref: `${f.id}:${x.rel}`, folder: f.id, label: f.label, writable: f.writable });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

// "library:x.iso" → the full path, or null if it isn't a real ISO in one of the folders.
function resolve(ref) {
  const m = /^([a-z0-9]+):(.+)$/.exec(String(ref || ''));
  if (!m) return null;
  const f = folders().find((x) => x.id === m[1]);
  if (!f) return null;
  const full = path.resolve(f.dir, m[2]);
  if (!full.startsWith(path.resolve(f.dir) + path.sep) || !/\.iso$/i.test(full)) return null;
  return fs.existsSync(full) ? full : null;
}
// The words for an ISO in the pages: its file name.
const nameOf = (ref) => String(ref || '').replace(/^[a-z0-9]+:/, '').split('/').pop();

// A safe file name for the library: "Windows 2000.iso".
function cleanName(name) {
  let n = path.basename(String(name || '')).replace(/[^\w .()+,-]/g, '_').replace(/^\.+/, '').slice(0, 120).trim();
  if (!n) return '';
  if (!/\.iso$/i.test(n)) n += '.iso';
  return n;
}

// Free bytes on the disk that holds `dir`.
function freeSpace(dir = config.VM_DIR) {
  try { const s = fs.statfsSync(dir); return s.bavail * s.bsize; } catch { return Infinity; }
}

// Uploads and downloads in progress: name → { name, kind, bytes, total, error, done, at }.
const transfers = new Map();

// Save a stream into the library as `name`: to "name.part" first, renamed when complete.
// Throws if `name` can't be added now (already there, or being added).
function checkFree(name) {
  if (fs.existsSync(path.join(LIBRARY, name))) throw new Error(`There's already an ISO called ${name}.`);
  if (transfers.has(name) && !transfers.get(name).done) throw new Error(`${name} is already being added.`);
}
async function save(source, name, total = 0, kind = 'upload', t = null) {
  fs.mkdirSync(LIBRARY, { recursive: true });
  const dest = path.join(LIBRARY, name);
  if (!t) { checkFree(name); t = { name, kind, bytes: 0, total, error: '', done: false, at: Date.now() }; transfers.set(name, t); }
  t.total = total;
  const room = freeSpace(LIBRARY) - 1e9;                 // keep 1 GB free
  if (total && total > room) { t.error = 'Not enough free disk space for this file.'; t.done = true; throw new Error(t.error); }
  async function* count(src) {
    for await (const chunk of src) {
      t.bytes += chunk.length;
      if (t.bytes > room) throw new Error('Not enough free disk space for this file.');
      yield chunk;
    }
  }
  try {
    await pipeline(source, count, fs.createWriteStream(dest + '.part'));
    fs.renameSync(dest + '.part', dest);
  } catch (e) {
    fs.rmSync(dest + '.part', { force: true });          // never leave half a file behind
    t.error = e.message;
    throw e;
  } finally {
    t.done = true;
    setTimeout(() => { if (transfers.get(name) === t) transfers.delete(name); }, 10 * 60e3).unref();
  }
  return dest;
}

// Download an ISO from the internet into the library (in the background).
function download(url, name) {
  if (!/^https?:\/\//i.test(url)) throw new Error('Use an http:// or https:// address.');
  checkFree(name);
  const t = { name, kind: 'download', bytes: 0, total: 0, error: '', done: false, at: Date.now() };
  transfers.set(name, t);
  const run = async () => {
    const res = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'KymptonVMs/1.0' } });
    if (!res.ok || !res.body) throw new Error(`The server answered ${res.status} ${res.statusText}.`);
    return save(Readable.fromWeb(res.body), name, Number(res.headers.get('content-length')) || 0, 'download', t);
  };
  const p = run();
  p.catch((e) => { t.error = t.error || e.message; t.done = true; });
  return p;
}

// Delete an ISO from the library (only there).
function remove(ref) {
  const full = resolve(ref);
  if (!full || !ref.startsWith('library:')) throw new Error('Only ISOs in this app\u2019s own folder can be deleted here.');
  fs.rmSync(full);
}

module.exports = { LIBRARY, folders, list, resolve, nameOf, cleanName, checkFree, save, download, remove, transfers, freeSpace };
