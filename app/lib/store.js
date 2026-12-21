'use strict';
// ============================================================================
// store.js — Virtual Machines' data file, /data/vms.json:
//
//   vms: { "windows-2000": {
//       id,                     // also its folder: /vms/machines/<id>/
//       name, preset,           // its kind (lib/presets.js), e.g. "win2000"
//       ram, cpus,              // MB, cores
//       diskSize,               // GB (the disk grows into it as it fills)
//       machine, cpu, disk, vga, nic, usb, rtc,   // hardware, from the preset (changeable)
//       cdrom,                  // the ISO in its CD drive: "<folder id>:<file>" or ""
//       boot,                   // "disk" (CD if the disk can't start), "cdrom" (CD first) or "network" (NetBoot first)
//       mac,                    // its network card's address, kept forever
//       ports: [{ host, guest, proto }],   // forwarded from this server to the machine
//       shared,                 // true: everyone who may use the app can use it, not only admins
//       users: ["noah"],        // people (user names) who may use it, besides administrators
//       idleMinutes,            // shut down after this long without keyboard or mouse; 0 = never
//                               // (not set: IDLE_MINUTES, or never for machines that start with the server)
//       autostart,              // start with the app
//       notes, createdAt,
//       importing: { from, pct, error } }  // while its disk is being imported
//   log: [{ at, text }]          // the newest 300 events
//   imported: ["<source path>"]  // disks imported by themselves (IMPORT_NAME), so it happens once
//
// Written safely: to a temporary file first, then renamed over the old one.
// ============================================================================
const fs = require('fs');
const path = require('path');
const config = require('./config');

const FILE = path.join(config.DATA_DIR, 'vms.json');
let state = null;

function load() {
  if (state) return state;
  try { state = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { state = {}; }
  state.vms = state.vms && typeof state.vms === 'object' ? state.vms : {};
  state.log = Array.isArray(state.log) ? state.log : [];
  state.imported = Array.isArray(state.imported) ? state.imported : [];
  return state;
}
function save() {
  fs.mkdirSync(config.DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(state, null, 1), { mode: 0o600 });
  fs.renameSync(FILE + '.tmp', FILE);
}
// Change and save: store.update(s => { ... }).
function update(fn) {
  load();
  const r = fn(state);
  save();
  return r;
}
// Add a line to the activity list (the newest 300 are kept).
function event(text) {
  update((s) => { s.log.unshift({ at: new Date().toISOString(), text }); s.log.length = Math.min(s.log.length, 300); });
  console.log(text);
}

module.exports = { load, save, update, event };
