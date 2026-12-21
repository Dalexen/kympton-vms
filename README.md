# Kympton Virtual Machines

**Virtual Machines** (codename Kympton) runs virtual machines on your home
server and shows their screens right in the browser: no VNC program, no
remote desktop app.

- **Any PC system, with hardware it knows.** Choose what will run on the
  machine and it gets matching hardware: Windows 2000 and NT 4 get an IDE
  disk, a Cirrus Logic graphics card and a Realtek 8139 network card, like
  the PCs they were made for; Windows XP, 7 and 10, MS-DOS and Windows 9x,
  and current Linux each get theirs. Every part can be changed later.
- **The screen in the browser.** Click it and type; the mouse follows
  exactly. Ctrl+Alt+Del, fit-to-window and full-screen buttons. Small live
  pictures of every running machine on the Machines page.
- **Start, Shut down (the power button), Restart and Force off**, from the
  pages. Machines can start with the server, and are shut down properly
  when it stops.
- **CD images.** Upload ISO files from your computer, download them from an
  address, or use the ones another app keeps (for example
  [Netherfield NetBoot](https://github.com/Dalexen/netherfield-netboot)'s).
  Change the CD while a machine runs.
- **Import** machines from other VM apps: qemux/qemu and dockur/windows
  (`data.img`), VirtualBox (`.vdi`), VMware (`.vmdk`), Hyper-V (`.vhd`,
  `.vhdx`) and QEMU (`.qcow2`). The original disk isn't changed.
- **Disks take only the space they use** (qcow2), and can be made bigger.
- **Network:** each machine reaches the internet and your home network
  through the server; forward ports to reach it (Remote Desktop, a web
  server inside, …).
- **Sign in with your home account** ([Gracechurch Accounts](https://github.com/Dalexen/gracechurch-accounts)
  or [Pemberley WebMail](https://github.com/Dalexen/pemberley-webmail)), or
  with the app's own admin password. Administrators manage everything;
  others can use the machines an administrator shares.
- **Full speed with KVM**, and private: the screens and the machines'
  controls are reachable only through the app's sign-in, and only from your
  home network or VPN.
- A classic late-2000s look (the "Classic Live" theme shared with the other
  home apps: [Pemberley WebMail](https://github.com/Dalexen/pemberley-webmail),
  [Gracechurch Accounts](https://github.com/Dalexen/gracechurch-accounts),
  [Netherfield NetBoot](https://github.com/Dalexen/netherfield-netboot),
  [Rosings Arcade](https://github.com/Dalexen/rosings-arcade),
  [Longbourn Podcasts](https://github.com/Dalexen/longbourn-podcasts),
  [Lambton Wiki](https://github.com/Dalexen/lambton-wiki),
  [Meryton Network](https://github.com/Dalexen/meryton-network) and
  [Hunsford Backups](https://github.com/Dalexen/hunsford-backups)).
- Plain Node.js with no npm packages, plus QEMU and the noVNC viewer; every
  line is commented.


## What's new in 1.1.0

- **Updates itself**: an Updates page for administrators checks GitHub for new releases, installs one with a click, and can install them by itself at night (3–5 a.m.).
- **Remember this computer**: a box on the sign-in page keeps you signed in on that device for 30 days.
- **Freeform scaling** (the default): the screen fills the window at any size; also Fit and Actual size, and a pop-out window.
- **Who can use it**: give a machine to particular people, not just administrators.
- **Clone** a machine, **download** its disk, and **upload** a machine (.qcow2, .vmdk, .vdi, .vhd(x), .img, .ova) from your computer.
- **Idle shutdown**: a machine nobody has used for 25 minutes shuts down (a warning with "Keep it on" comes first); choose another time or never, per machine.
- **Network boot**: start a machine from the NetBoot app's menu.

## What you need

- A server with an Intel or AMD processor whose virtualization (VT-x or
  AMD-V) is turned on in its BIOS, so `/dev/kvm` exists. (Without it,
  machines still run, but very slowly.)
- Memory for the machines on top of what the server uses: 512 MB for
  Windows 2000, 1–2 GB for Windows XP/7, 4 GB for Windows 10.

## Install on ZimaOS or CasaOS

App Store › Custom install › **Import**, paste [zimaos/compose.yaml](zimaos/compose.yaml),
change `ACCOUNTS_URL` / `WEBMAIL_URL` (or leave them empty) and the folders
to suit your server, Install. Open `http://<server>:8095`.

The first start takes a minute or two: it installs QEMU and downloads the
app and the noVNC viewer.

## Install with Docker Compose

```bash
git clone https://github.com/Dalexen/kympton-vms.git
cd kympton-vms
docker compose up -d
```

## First use

On its own, the app first shows a welcome screen: choose an administrator
password, or type the address of your Accounts app to sign in with home
accounts. Then:

1. **CD images › Add an ISO**: upload the ISO of the system to install.
2. **New machine**: a name, what will run on it, and the ISO. It starts and
   its screen opens: install the system as on a real PC.
3. When Setup is done, take the CD out on the machine's page (or leave it:
   the machine starts from its disk first).

### Windows 2000

Choose **Windows 2000 / NT 4**. Windows 2000 Setup starts from the CD; type
your own product key when it asks (the app never needs it). After the first
restart, Setup continues from the disk by itself. The mouse works as a USB
tablet once Windows has started; during Setup's blue text screens, use the
keyboard.

## Import a machine from another VM app

1. Turn the old machine off.
2. Put its folder (or just its disk) in the import folder:
   `/DATA/VirtualMachines/import` on ZimaOS (`./vms/import` with Docker
   Compose), or mount the old app's folder at `/import` and set
   `IMPORT_DIR: /import`.
3. **Import** shows every disk it finds there. Choose a name and its kind and
   press Import. The disk is copied into a new machine (only the used part
   takes space); the original stays as it was. A network card address saved
   with it (qemux's `qemu.mac`) is kept.

To import one machine by itself at the first start (for a scripted
move), set `IMPORT_NAME` (its name) and `IMPORT_PRESET` (its kind, e.g.
`win2000`): the first disk in the import folder is imported once, with the
ISO next to it copied into CD images and put in its drive.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `WEB_PORT` | `8095` | The pages and screens. |
| `ACCOUNTS_URL` | (none) | Sign in with home accounts from [Gracechurch Accounts](https://github.com/Dalexen/gracechurch-accounts). |
| `WEBMAIL_URL` | (none) | Sign in with [Pemberley WebMail](https://github.com/Dalexen/pemberley-webmail) accounts (when there's no Accounts). |
| `ISO_FOLDERS` | (none) | More ISO folders, read-only: `Label=/path,Label=/path`. |
| `IMPORT_DIR` | `/vms/import` | Where to look for disks to import. |
| `IMPORT_NAME`, `IMPORT_PRESET` | (none), `other` | Import the first disk found, once, at the first start. |
| `SHUTDOWN_SECONDS` | `90` | How long machines get to shut down when the app stops (keep it under `stop_grace_period`). |
| `ALLOW_PUBLIC` | `false` | `false`: only home-network and VPN addresses may connect. |
| `DATA_DIR`, `VM_DIR` | `/data`, `/vms` | Settings; machines and ISO files. |

## Building on it

Other apps can sign people in with the same home accounts through the
[Accounts API](https://github.com/Dalexen/gracechurch-accounts-api).

## More

- [How it works](docs/how-it-works.md)
- [A guide to every file](docs/files.md)

MIT License. The noVNC viewer, downloaded at install, is under the
Mozilla Public License 2.0.
