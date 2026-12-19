'use strict';
// ============================================================================
// presets.js — the kinds of machine the New page offers, each with hardware
// its operating system has drivers for out of the box. Older systems need
// older hardware: Windows 2000, for example, can't use SATA (AHCI) disks or
// modern network cards, so it gets an IDE disk, a Realtek 8139 network card
// and a Cirrus Logic graphics card, like the PCs it was made for.
//
// Every field can be changed per machine on its Settings page; the choices
// for each are in HARDWARE below.
// ============================================================================

const PRESETS = {
  win2000: {
    label: 'Windows 2000 / NT 4',
    about: 'IDE disk, Cirrus Logic graphics, Realtek 8139 network card, USB tablet for the mouse. The processor hides its 64-bit and NX features, which Windows 2000 Setup trips over.',
    ram: 512, cpus: 1, diskSize: 16,
    machine: 'pc', cpu: 'host,nx=off,lm=off', disk: 'ide', vga: 'cirrus', nic: 'rtl8139', usb: 'ohci-tablet', rtc: 'localtime',
  },
  winxp: {
    label: 'Windows XP / Server 2003',
    about: 'IDE disk, standard VGA graphics (up to 1280×1024 with the built-in driver), Realtek 8139 network card, USB tablet for the mouse.',
    ram: 1024, cpus: 1, diskSize: 32,
    machine: 'pc', cpu: 'host', disk: 'ide', vga: 'std', nic: 'rtl8139', usb: 'uhci-tablet', rtc: 'localtime',
  },
  win7: {
    label: 'Windows Vista / 7',
    about: 'SATA disk, standard VGA graphics, Intel e1000 network card, USB tablet for the mouse.',
    ram: 2048, cpus: 2, diskSize: 64,
    machine: 'pc', cpu: 'host', disk: 'sata', vga: 'std', nic: 'e1000', usb: 'uhci-tablet', rtc: 'localtime',
  },
  win10: {
    label: 'Windows 8 / 10 (BIOS)',
    about: 'Q35 board, SATA disk, standard VGA graphics, Intel e1000e network card, USB 3 tablet for the mouse. (Windows 11 needs UEFI and a TPM, which this app doesn\u2019t offer.)',
    ram: 4096, cpus: 2, diskSize: 64,
    machine: 'q35', cpu: 'host', disk: 'sata', vga: 'std', nic: 'e1000e', usb: 'xhci-tablet', rtc: 'localtime',
  },
  win9x: {
    label: 'MS-DOS / Windows 95 / 98',
    about: 'IDE disk, Cirrus Logic graphics, AMD PCnet network card (built into Windows 98), PS/2 mouse, a Pentium III processor and 256 MB of memory (Windows 9x fails with more).',
    ram: 256, cpus: 1, diskSize: 8,
    machine: 'pc', cpu: 'pentium3', disk: 'ide', vga: 'cirrus', nic: 'pcnet', usb: 'none', rtc: 'localtime',
  },
  linux: {
    label: 'Linux (current)',
    about: 'Q35 board and virtio disk, network and graphics: the fastest choices, with drivers in every current Linux.',
    ram: 2048, cpus: 2, diskSize: 32,
    machine: 'q35', cpu: 'host', disk: 'virtio', vga: 'virtio', nic: 'virtio', usb: 'xhci-tablet', rtc: 'utc',
  },
  other: {
    label: 'Other or not sure',
    about: 'Hardware almost every system since 2000 knows: IDE disk, standard VGA, Intel e1000 network card, USB tablet.',
    ram: 1024, cpus: 1, diskSize: 32,
    machine: 'pc', cpu: 'host', disk: 'ide', vga: 'std', nic: 'e1000', usb: 'uhci-tablet', rtc: 'utc',
  },
};

// The choices on the Settings page: value → words.
const HARDWARE = {
  machine: { pc: 'PC (i440FX, 1996 on)', q35: 'Q35 (2009 on, PCI Express)' },
  disk: { ide: 'IDE', sata: 'SATA (AHCI)', virtio: 'virtio (needs drivers on Windows)' },
  vga: { cirrus: 'Cirrus Logic', std: 'Standard VGA', vmware: 'VMware SVGA', virtio: 'virtio (Linux)' },
  nic: { rtl8139: 'Realtek 8139', e1000: 'Intel e1000', e1000e: 'Intel e1000e', pcnet: 'AMD PCnet', ne2k_pci: 'NE2000 (PCI)', virtio: 'virtio (Linux)', none: 'None' },
  usb: { 'ohci-tablet': 'USB 1.1 (OHCI) with a tablet mouse', 'uhci-tablet': 'USB 1.1 (UHCI) with a tablet mouse', 'xhci-tablet': 'USB 3 with a tablet mouse', none: 'No USB (PS/2 mouse)' },
  rtc: { localtime: 'Local time (Windows)', utc: 'UTC (Linux, macOS)' },
};

// A preset by id, or "other".
const get = (id) => PRESETS[id] || PRESETS.other;
// The hardware fields a machine copies from its preset.
const FIELDS = ['machine', 'cpu', 'disk', 'vga', 'nic', 'usb', 'rtc'];

module.exports = { PRESETS, HARDWARE, FIELDS, get };
