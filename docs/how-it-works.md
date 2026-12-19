# How it works

## The parts

Virtual Machines is one Node.js program (`app/server.js`) with no npm
packages. It runs in a container with QEMU and the noVNC viewer, on the
host's network, with `/dev/kvm` for full speed.

```
browser ──HTTP──▶ server.js ──spawn──▶ qemu-system-x86_64 (one per machine)
   │                  │                     ├─ <id>.qmp  control (JSON)
   └──WebSocket──▶ vnc.js ──────────────────┴─ <id>.vnc  screen, keyboard, mouse
```

## A machine

Each machine is a record in `/data/vms.json` and a folder,
`/vms/machines/<id>/`, holding its disk, `disk.qcow2`. Starting it runs
`qemu-system-x86_64` with a command line built from its settings
(`lib/qemu.js › args()`):

- the board (`-machine pc` or `q35`) with KVM, the processor (`host`, with
  features hidden for old systems), cores and memory;
- the disk as IDE, SATA (AHCI) or virtio, and a CD drive that is always
  present, so a CD can go in or out while the machine runs;
- the graphics card, the network card (user-mode networking: the machine is
  10.0.2.15 behind the server, plus any forwarded ports), a USB tablet for
  the mouse, and the clock (local time for Windows);
- two Unix sockets in `/run/vms`: QMP (control) and VNC (screen). Neither is
  on the network.

The app keeps the process as its child, reads its messages (shown on the
machine's page) and notices when it stops. Through QMP it presses the power
button (`system_powerdown`), switches off (`quit`), restarts
(`system_reset`), presses Ctrl+Alt+Delete (`send-key`), changes the CD
(`blockdev-change-medium`, forced, so a locked drive still opens) and takes
the small screen pictures for the Machines page (`screendump`).

## The presets

`lib/presets.js` lists the kinds of machine. Each gives hardware the
system has drivers for out of the box:

| Kind | Board | Disk | Graphics | Network | Mouse |
| --- | --- | --- | --- | --- | --- |
| Windows 2000 / NT 4 | PC | IDE | Cirrus Logic | Realtek 8139 | USB 1.1 tablet (OHCI) |
| Windows XP / 2003 | PC | IDE | Standard VGA | Realtek 8139 | USB 1.1 tablet (UHCI) |
| Windows Vista / 7 | PC | SATA | Standard VGA | Intel e1000 | USB 1.1 tablet |
| Windows 8 / 10 | Q35 | SATA | Standard VGA | Intel e1000e | USB 3 tablet |
| MS-DOS / Windows 9x | PC | IDE | Cirrus Logic | AMD PCnet | PS/2 |
| Linux | Q35 | virtio | virtio | virtio | USB 3 tablet |

Windows 2000's processor hides the 64-bit (`lm`) and NX features, which its
Setup trips over on current processors. Windows 9x gets a Pentium III and
at most 256 MB.

## The screen

The screen page loads noVNC (`public/novnc`, downloaded at install) and
`public/viewer.js`, which connects to `ws://<server>/vms/<id>/ws`. The
server answers that WebSocket itself (`lib/vnc.js`, RFC 6455, about 100
lines) only when:

- the request comes from the home network or VPN,
- its `Origin` is this same address (so another website can't open it),
- the person is signed in and may use that machine, and the machine runs.

It then connects to the machine's VNC socket and passes bytes both ways:
screen updates to the browser, keys and mouse to QEMU. The page's
Content-Security-Policy allows WebSockets only to its own address.

## Stopping

When the container stops, the app presses every machine's power button and
waits up to `SHUTDOWN_SECONDS` (90) for them to shut down, then switches off
the rest. The compose files give the container two minutes
(`stop_grace_period`). A system that ignores the power button (Windows 2000
during Setup, for example) is switched off, like a power cut.

## CD images

`lib/isos.js` lists ISO files in three kinds of folder: the app's own
(`/vms/isos`: upload, download, delete), extra folders from `ISO_FOLDERS`
(read-only, e.g. NetBoot's), and the import folder. A machine's CD is saved
as `<folder>:<file>`, so it keeps pointing at the same file. Uploads and
downloads are written to `<name>.part` first and renamed when complete; the
app keeps 1 GB free.

## Import

`lib/importer.js` finds disks in the import folder (three levels deep) and
copies one into a new machine with `qemu-img convert -O qcow2`, following
its progress. The original isn't changed. A `qemu.mac` file next to the disk
(qemux/qemu, dockur/windows) gives the machine the same network card
address. An import cut short by a restart is marked as failed; delete that
machine and import again.

## Signing in

`lib/signin.js` is shared by the home apps. With `ACCOUNTS_URL` it checks
people with [Gracechurch Accounts](https://github.com/Dalexen/gracechurch-accounts)
(its app id here is `vms`); Accounts says whether each person is an
administrator or a user of this app. It remembers sign-ins so the app keeps
working when Accounts is off. On its own, the first visit shows a welcome
screen to choose an administrator password (or an Accounts address).

- Administrators: everything.
- Users: the machines marked "Everyone … can use it": start, shut down, use
  the screen, change the CD.

The [Accounts API](https://github.com/Dalexen/gracechurch-accounts-api)
describes the protocol for other apps.
