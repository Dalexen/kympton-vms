# A guide to every file

Every source file starts with a header explaining its job, and the code is
commented throughout.

| File | What it does |
| --- | --- |
| `compose.yaml` | Docker Compose for any server: host network, `/dev/kvm`, `./data` and `./vms`. |
| `zimaos/compose.yaml` | The same for ZimaOS/CasaOS import; installs QEMU and downloads the app code and noVNC; the folders and sign-in addresses. |
| `Dockerfile` | `node:22-alpine`, QEMU, noVNC and the app code. |
| `app/server.js` | The pages (Machines, a machine, its screen, New machine, CD images, Import, Activity), the WebSocket for screens, starting machines marked to start with the server, and shutting them down when the app stops. |
| `app/lib/config.js` | Settings from environment variables. |
| `app/lib/util.js` | HTML escaping, reading forms, responses, CSRF tokens, the home-network check, sizes, times and folder names. |
| `app/lib/store.js` | `vms.json`: the machines and the activity list. |
| `app/lib/presets.js` | The kinds of machine and their hardware; the choices on the Settings page. |
| `app/lib/qemu.js` | Runs the machines: QEMU's command line, its control channel (QMP), power button, switch-off, restart, Ctrl+Alt+Del, the CD, screen pictures; disks with qemu-img. |
| `app/lib/vnc.js` | The small WebSocket server that carries a machine's screen to the browser. |
| `app/lib/isos.js` | The ISO files: the folders, uploads, downloads and deleting. |
| `app/lib/importer.js` | Finds disks from other VM apps and copies them into new machines. |
| `app/lib/signin.js` | The shared sign-in helper (Accounts, WebMail or its own admin password), with the first-use welcome screens. Sign-ins are kept across restarts in `sessions.json` (hashed ids only). |
| `app/lib/views.js` | The HTML of every page. |
| `app/lib/icons.js` | The shared "Classic Live" icon set and app logos. |
| `app/public/classic.css` | The shared "Classic Live" theme. |
| `app/public/style.css` | This app's own styles. |
| `app/public/app.js` | Live screen pictures and states on the Machines page, following imports, the New page's defaults, and ISO uploads with progress. |
| `app/public/viewer.js` | The screen page: connects noVNC, Ctrl+Alt+Del, fit/real size, full screen, reconnecting. |
| `app/public/dialog.js` | The shared "Are you sure?" boxes, drawn inside the page in the classic look. Forms with `data-confirm` ask through it. |
| `app/public/icons.js` | The icon set for the browser. |
| `app/public/icon.svg` | The app's icon (dashboard tile and browser tab). |
| `app/public/novnc/` | The noVNC viewer (not in the repository: downloaded at install). |
