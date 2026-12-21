'use strict';
// ============================================================================
// config.js — every setting Virtual Machines (codename Kympton) reads from
// its environment. All are optional; the defaults suit the ZimaOS install.
// ============================================================================

// An environment variable, trimmed, or a default.
function env(name, fallback = '') {
  const v = process.env[name];
  return v === undefined || v.trim() === '' ? fallback : v.trim();
}

module.exports = {
  APP_NAME: env('APP_NAME', 'Virtual Machines'),          // name in the header
  WEB_PORT: Number(env('WEB_PORT', '8095')),               // the pages and the screens
  DATA_DIR: env('DATA_DIR', '/data'),                      // the list of machines, sign-ins, the activity list
  VM_DIR: env('VM_DIR', '/vms'),                           // machines/<name>/disk.qcow2 and isos/
  // More folders whose ISO files can go in a machine's CD drive (read-only),
  // "Label=/path" separated by commas; e.g. NetBoot's images.
  ISO_FOLDERS: env('ISO_FOLDERS', ''),
  // A folder with disks from another VM app (qemux/qemu, dockur/windows,
  // VirtualBox, ...) to import. Shown on the Import page. (Set below.)
  IMPORT_DIR: '',
  // Import one machine by itself at the first start: its name and kind
  // (a preset id from lib/presets.js). The disk is the first one found in
  // IMPORT_DIR; an ISO next to it goes in its CD drive.
  IMPORT_NAME: env('IMPORT_NAME', ''),
  IMPORT_PRESET: env('IMPORT_PRESET', 'other'),
  QEMU: env('QEMU', 'qemu-system-x86_64'),                 // the emulator
  QEMU_IMG: env('QEMU_IMG', 'qemu-img'),                   // makes, converts and grows disks
  RUN_DIR: env('RUN_DIR', '/run/vms'),                     // the machines' control and screen sockets
  // How long a machine gets to shut itself down when the app stops, in seconds
  // (keep it under the container's stop_grace_period).
  SHUTDOWN_SECONDS: Number(env('SHUTDOWN_SECONDS', '90')),
  ALLOW_PUBLIC: env('ALLOW_PUBLIC', 'false') === 'true',   // false: only home-network and VPN addresses may connect
  WEBMAIL_URL: env('WEBMAIL_URL', ''),                     // sign in with WebMail accounts (if no Accounts)
  ACCOUNTS_URL: env('ACCOUNTS_URL', ''),                   // sign in with home accounts (checked before WEBMAIL_URL)
  // Starting machines from the network: the NetBoot app's address (its menu is
  // <address>/boot.ipxe). Empty: NetBoot on this same server, port 8086.
  NETBOOT_URL: env('NETBOOT_URL', ''),
  // Machines shut down by themselves after this many minutes without anyone
  // using their keyboard or mouse (each machine can change it; 0 = never).
  IDLE_MINUTES: Number(env('IDLE_MINUTES', '25')),
};
// The import folder: IMPORT_DIR, or "import" in the machines' folder.
module.exports.IMPORT_DIR = env('IMPORT_DIR', require('path').join(module.exports.VM_DIR, 'import'));
