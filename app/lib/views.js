'use strict';
// ============================================================================
// views.js — the HTML for every page, built as template strings. Anything
// that came from a person goes through esc() so it can't inject HTML.
// Styling: public/classic.css (the shared "Classic Live" theme) and
// public/style.css (names starting with "km-").
// ============================================================================
const { esc, fmtTime, fmtSize, ago } = require('./util');
const icons = require('./icons');
const config = require('./config');
const presets = require('./presets');

const BRAND = config.APP_NAME;           // "Virtual Machines" (Kympton is only the codename)
const LOGO = icons.logo('vms');          // the teal orb with a monitor

const brandHtml = () => `${LOGO}<span>${esc(BRAND)}</span>`;

function page(title, body, { bodyClass = '', scripts = ['/dialog.js', '/app.js'], module = '' } = {}) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} - ${esc(BRAND)}</title>
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/classic.css">
<link rel="stylesheet" href="/style.css">
</head>
<body${bodyClass ? ` class="${bodyClass}"` : ''}>
${body}
${scripts.map((s) => `<script src="${s}"></script>`).join('\n')}${module ? `\n<script type="module" src="${module}"></script>` : ''}
</body>
</html>`;
}
function flash(msg, kind = 'info') {
  if (!msg) return '';
  return `<div class="cl-note ${kind === 'info' ? '' : esc(kind)}" role="status">${esc(msg)}</div>`;
}
const hidden = (csrf) => `<input type="hidden" name="csrf" value="${esc(csrf)}">`;
const postButton = (action, csrf, label, { cls = '', confirm = '', ok = '', extra = '' } = {}) =>
  `<form method="post" action="${esc(action)}" class="km-inline"${confirm ? ` data-confirm="${esc(confirm)}"` : ''}>${hidden(csrf)}${extra}<button class="cl-btn${cls ? ' ' + cls : ''}" type="submit"${ok ? ` data-confirm-ok="${esc(ok)}"` : ''}>${label}</button></form>`;

// Header, navigation pane and content.
function shell(title, active, inner, { csrf, admin }) {
  const item = (href, id, label, icon) => `<a class="cl-item${active === id ? ' active' : ''}" href="${href}">${icons.svg(icon)}<span class="cl-name">${label}</span></a>`;
  return page(title, `
<div class="cl-app" data-csrf="${esc(csrf)}">
  <header class="cl-header">
    <a class="cl-brand" href="/">${brandHtml()}</a>
    <div class="cl-header-links"><!--signin--></div>
  </header>
  <div class="cl-body">
    <nav class="cl-nav">
      <div class="cl-nav-head">Virtual machines</div>
      <div class="cl-navlist">
        ${item('/', 'machines', 'Machines', 'vm')}
        ${admin ? item('/new', 'new', 'New machine', 'new') : ''}
        ${admin ? item('/isos', 'isos', 'CD images', 'disc') : ''}
        ${admin ? item('/import', 'import', 'Import', 'download') : ''}
        ${admin ? item('/activity', 'activity', 'Activity', 'clock') : ''}
      </div>
    </nav>
    <main class="cl-main">${inner}</main>
  </div>
  <footer class="cl-footer"><span>${esc(BRAND)}</span> &middot; <span>Virtual machines on your home server</span></footer>
</div>`);
}

// A machine's state, in words and colour.
function stateOf(vm, state) {
  if (vm.importing) return vm.importing.error ? { kind: 'bad', text: 'Import failed' } : { kind: 'busy', text: `Importing ${Math.floor(vm.importing.pct)}%` };
  return {
    running: { kind: 'ok', text: 'Running' },
    starting: { kind: 'busy', text: 'Starting' },
    stopping: { kind: 'busy', text: 'Shutting down' },
  }[state] || { kind: 'off', text: 'Off' };
}
const pill = (s) => `<span class="km-pill ${s.kind}">${esc(s.text)}</span>`;

// What a machine has, in one line.
function summary(vm) {
  const ram = vm.ram >= 1024 ? `${+(vm.ram / 1024).toFixed(1)} GB` : `${vm.ram} MB`;
  return `${ram} memory &middot; ${vm.cpus} core${vm.cpus === 1 ? '' : 's'} &middot; ${vm.diskSize} GB disk`;
}

// The buttons for a machine (list and machine page).
function actions(vm, state, csrf, { big = false } = {}) {
  if (vm.importing) return '';
  const b = `/vms/${encodeURIComponent(vm.id)}`;
  if (state === 'stopped') return `<form method="post" action="${b}/start" class="km-inline">${hidden(csrf)}<button class="cl-btn cl-btn-primary" type="submit">${icons.svg('power')} Start</button></form>`;
  return `<a class="cl-btn cl-btn-primary" href="${b}/screen">${icons.svg('vm')} Open screen</a>
${state === 'running' ? postButton(`${b}/shutdown`, csrf, 'Shut down') : ''}
${big ? postButton(`${b}/cad`, csrf, 'Ctrl+Alt+Del') : ''}
${big ? postButton(`${b}/reset`, csrf, 'Restart', { confirm: `Restart ${vm.name} at once, like pressing its reset button? Anything not saved inside it is lost.`, ok: 'Restart' }) : ''}
${postButton(`${b}/off`, csrf, `${icons.svg('stop')} Force off`, { confirm: `Switch ${vm.name} off at once, like pulling the plug? Anything not saved inside it is lost. (Shut down asks the system inside to close properly.)`, ok: 'Force off' })}`;
}

// ---------------------------------------------------------------------------
// Machines (the home page).
// ---------------------------------------------------------------------------
function machinesPage({ csrf, admin, items, kvm, version, flashMsg, flashKind }) {
  const cards = items.map(({ vm, state, cdName }) => {
    const s = stateOf(vm, state);
    const b = `/vms/${encodeURIComponent(vm.id)}`;
    return `<div class="cl-box km-card" data-vm="${esc(vm.id)}" data-state="${esc(vm.importing ? 'importing' : state)}">
  <a class="km-thumb ${state === 'stopped' ? 'off' : ''}" href="${state === 'stopped' || vm.importing ? b : `${b}/screen`}" title="${state === 'stopped' ? 'Off' : 'Open the screen'}">
    ${state !== 'stopped' && !vm.importing ? `<img src="${b}/thumb.png" alt="" data-thumb>` : `<span class="km-thumb-off">${icons.svg('vm')}</span>`}
  </a>
  <div class="km-card-body">
    <div class="km-card-title"><a href="${b}"><b>${esc(vm.name)}</b></a> ${pill(s)}</div>
    <div class="cl-small cl-muted">${esc(presets.get(vm.preset).label)} &middot; ${summary(vm)}</div>
    ${cdName ? `<div class="cl-small">${icons.svg('disc')} ${esc(cdName)}</div>` : ''}
    ${vm.importing && !vm.importing.error ? `<div class="km-bar"><span style="width:${Math.floor(vm.importing.pct)}%"></span></div>` : ''}
    ${vm.importing && vm.importing.error ? `<div class="cl-small km-bad">${esc(vm.importing.error)}</div>` : ''}
    <div class="km-actions">${actions(vm, state, csrf)} <a class="cl-btn" href="${b}">${icons.svg('settings')} ${admin ? 'Settings' : 'Details'}</a></div>
  </div>
</div>`;
  }).join('');
  return shell('Machines', 'machines', `${flash(flashMsg, flashKind)}
${!kvm ? flash('This server can\u2019t run machines at full speed: /dev/kvm isn\u2019t available to the app. Machines still work, but slowly. Turn on virtualization (VT-x / AMD-V) in the server\u2019s BIOS and give the app /dev/kvm.', 'error') : ''}
<div class="km-head">
  <h1 class="km-h1">Machines</h1>
  ${admin ? `<a class="cl-btn cl-btn-primary" href="/new">${icons.svg('new')} New machine</a>` : ''}
</div>
${items.length ? `<div class="km-cards">${cards}</div>`
    : `<div class="cl-box"><div class="cl-box-body">${admin
      ? `<p>No machines yet.</p><p><a href="/new">Make a new machine</a> from a CD image (ISO), or <a href="/import">import one</a> from another VM app.</p>`
      : '<p>No machines are shared with you yet. An administrator can share one on its Settings page.</p>'}</div></div>`}
<p class="cl-small cl-muted">${esc(version || 'QEMU')}${kvm ? ' with KVM' : ' (no KVM: slow)'}</p>`, { csrf, admin });
}

// ---------------------------------------------------------------------------
// New machine.
// ---------------------------------------------------------------------------
function isoOptions(list, selected, { none = 'No CD' } = {}) {
  const groups = {};
  for (const x of list) (groups[x.label] = groups[x.label] || []).push(x);
  return `<option value="">${esc(none)}</option>` + Object.entries(groups).map(([label, xs]) =>
    `<optgroup label="${esc(label)}">${xs.map((x) => `<option value="${esc(x.ref)}"${x.ref === selected ? ' selected' : ''}>${esc(x.rel)} (${esc(fmtSize(x.size))})</option>`).join('')}</optgroup>`).join('');
}

function newPage({ csrf, isoList, form = {}, error = '', free }) {
  const pick = form.preset && presets.PRESETS[form.preset] ? form.preset : 'win2000';
  const pr = presets.get(pick);
  const choices = Object.entries(presets.PRESETS).map(([id, p]) => `<label class="km-preset">
    <input type="radio" name="preset" value="${esc(id)}"${id === pick ? ' checked' : ''} data-ram="${p.ram}" data-cpus="${p.cpus}" data-disk="${p.diskSize}">
    <span><b>${esc(p.label)}</b><br><span class="cl-small cl-muted">${esc(p.about)}</span></span>
  </label>`).join('');
  return shell('New machine', 'new', `${flash(error, 'error')}
<form method="post" action="/new" class="cl-box" autocomplete="off">
  ${hidden(csrf)}
  <div class="cl-box-title">${icons.svg('new')} New machine</div>
  <div class="cl-box-body">
    <label class="cl-field"><span>Name:</span><input name="name" value="${esc(form.name || '')}" maxlength="60" required autofocus placeholder="Windows 2000"></label>
    <fieldset class="km-fieldset"><legend>What will run on it?</legend>${choices}</fieldset>
    <div class="km-row">
      <label class="cl-field"><span>Memory (MB):</span><input name="ram" type="number" min="16" max="65536" step="16" value="${esc(form.ram || pr.ram)}" class="km-num" required></label>
      <label class="cl-field"><span>Processor cores:</span><input name="cpus" type="number" min="1" max="16" value="${esc(form.cpus || pr.cpus)}" class="km-num" required></label>
      <label class="cl-field"><span>Disk (GB):</span><input name="diskSize" type="number" min="1" max="4096" value="${esc(form.diskSize || pr.diskSize)}" class="km-num" required></label>
    </div>
    <p class="cl-small cl-muted">The disk only takes the space it uses (${esc(fmtSize(free))} free on the server now).</p>
    <label class="cl-field"><span>CD to install from:</span><select name="cdrom">${isoOptions(isoList, form.cdrom || '')}</select></label>
    <p class="cl-small cl-muted">No ISO here yet? Add one on <a href="/isos">CD images</a> first.</p>
    <label class="km-check"><input type="checkbox" name="boot" value="network"${form.boot === 'network' ? ' checked' : ''}> Start it from the network (the NetBoot app's menu) instead of a CD</label>
    <label class="km-check"><input type="checkbox" name="start" value="1" checked> Start it now and open its screen</label>
    <label class="km-check"><input type="checkbox" name="shared" value="1"${form.shared ? ' checked' : ''}> Everyone who may use ${esc(BRAND)} can use it (not only administrators)</label>
    <p class="cl-small cl-muted">It shuts down by itself after ${esc(config.IDLE_MINUTES)} minutes without anyone using it; change that in its settings.</p>
    <p><button class="cl-btn cl-btn-primary" type="submit">Make the machine</button></p>
  </div>
</form>`, { csrf, admin: true });
}

// Idle shutdown choices (minutes; 0 = never).
const IDLE_CHOICES = { 0: 'Never (keep it on)', 10: 'After 10 minutes', 15: 'After 15 minutes', 25: 'After 25 minutes', 30: 'After 30 minutes', 45: 'After 45 minutes', 60: 'After an hour', 120: 'After 2 hours', 240: 'After 4 hours' };

// ---------------------------------------------------------------------------
// One machine: what it is, its CD, its settings.
// ---------------------------------------------------------------------------
function select(name, choices, value, disabled) {
  return `<select name="${name}"${disabled ? ' disabled' : ''}>${Object.entries(choices).map(([v, l]) => `<option value="${esc(v)}"${v === value ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
}

function machinePage({ csrf, admin, vm, state, isoList, cdName, disk, log, last, kvm, flashMsg, flashKind, people = null, idle = 0, idleLeft = null, netboot = '' }) {
  const idleChoices = { ...IDLE_CHOICES };
  if (!idleChoices[idle]) idleChoices[idle] = `After ${idle} minutes`;
  const users = vm.users || [];
  const whoCan = people
    ? (people.length ? people.map((u) => `<label class="km-check"><input type="checkbox" name="user_${esc(u.username)}" value="1"${users.includes(u.username) ? ' checked' : ''}> ${esc(u.displayName)} <span class="cl-small cl-muted">${esc(u.username)}</span></label>`).join('') : '<p class="cl-small cl-muted">Nobody else may use this app yet (choose who in Accounts).</p>')
    : `<label class="cl-field"><span>User names:</span><input name="users" value="${esc(users.join(', '))}" placeholder="noah, sam" spellcheck="false" autocapitalize="none"></label>`;
  const s = stateOf(vm, state);
  const b = `/vms/${encodeURIComponent(vm.id)}`;
  const off = state === 'stopped';
  const ports = (vm.ports || []).map((x, i) => `<tr><td>${esc(String(x.proto).toUpperCase())}</td><td>${esc(x.host)}</td><td>&rarr; ${esc(x.guest)}</td>
    <td>${admin ? postButton(`${b}/ports/remove`, csrf, 'Remove', { cls: 'cl-btn-small', extra: `<input type="hidden" name="i" value="${i}">` }) : ''}</td></tr>`).join('');
  const hw = presets.HARDWARE;
  return shell(vm.name, 'machines', `${flash(flashMsg, flashKind)}
<div class="km-head">
  <h1 class="km-h1">${esc(vm.name)} ${pill(s)}</h1>
  <div class="km-actions">${actions(vm, state, csrf, { big: true })}</div>
</div>
${vm.importing && !vm.importing.error ? `<div class="cl-box"><div class="cl-box-body"><p>Copying the disk from <span class="cl-code">${esc(vm.importing.from)}</span>&hellip; ${Math.floor(vm.importing.pct)}%</p><div class="km-bar big"><span style="width:${Math.floor(vm.importing.pct)}%"></span></div><p class="cl-small cl-muted">The original stays as it was. This page updates by itself.</p></div></div>` : ''}
${vm.importing && vm.importing.error ? flash(`The import failed: ${vm.importing.error}. Delete this machine and try again.`, 'error') : ''}
${last && !last.expected && off ? flash(`${vm.name} stopped by itself ${ago(last.at)}${last.message ? `: ${last.message}` : '.'}`, 'error') : ''}
${idleLeft !== null && idleLeft < 300 ? `<div class="cl-note warn" role="status">Nobody has used ${esc(vm.name)} for a while: it shuts down in ${Math.max(1, Math.ceil(idleLeft / 60))} minute${idleLeft > 60 ? 's' : ''}. ${postButton(`/vms/${encodeURIComponent(vm.id)}/awake`, csrf, 'Keep it on', { cls: 'cl-btn-small' })}</div>` : ''}

<div class="cl-box">
  <div class="cl-box-title">${icons.svg('disc')} CD drive</div>
  <div class="cl-box-body">
    <p>${cdName ? `In the drive: <b>${esc(cdName)}</b>` : 'The drive is empty.'}</p>
    ${vm.importing ? '' : `<form method="post" action="${b}/cd" class="km-row">${hidden(csrf)}
      <select name="cdrom">${isoOptions(isoList, vm.cdrom, { none: 'Empty (take the CD out)' })}</select>
      <button class="cl-btn" type="submit">${off ? 'Save' : 'Change CD now'}</button>
    </form>
    ${admin ? '<p class="cl-small cl-muted">Add more ISO files on the <a href="/isos">CD images</a> page.</p>' : ''}`}
  </div>
</div>

${admin ? `<form method="post" action="${b}/settings" class="cl-box" autocomplete="off">
  ${hidden(csrf)}
  <div class="cl-box-title">${icons.svg('settings')} Settings</div>
  <div class="cl-box-body">
    <label class="cl-field"><span>Name:</span><input name="name" value="${esc(vm.name)}" maxlength="60" required></label>
    <fieldset class="km-fieldset"><legend>Who can use it</legend>
      <p class="cl-small cl-muted">Administrators always can. Using it means starting it, using its screen and changing its CD; only administrators change its settings.</p>
      <label class="km-check"><input type="checkbox" name="shared" value="1"${vm.shared ? ' checked' : ''}> Everyone who may use ${esc(BRAND)}</label>
      <p class="cl-small"><b>Or only these people:</b></p>
      ${whoCan}
    </fieldset>
    <label class="km-check"><input type="checkbox" name="autostart" value="1"${vm.autostart ? ' checked' : ''}> Start it when the server starts</label>
    <label class="cl-field"><span>Shut it down when nobody uses it:</span>${select('idleMinutes', idleChoices, String(idle))}</label>
    <p class="cl-small cl-muted">"Nobody uses it" means no keyboard or mouse in its screen. It gets the power button first (the system shuts down properly), then is switched off if it hasn't after 3 minutes. Machines that run servers for others should keep it on.</p>
    <label class="cl-field"><span>Start from:</span>${select('boot', { disk: 'The disk (the CD if the disk can\u2019t start)', cdrom: 'The CD first', network: 'The network first (NetBoot), then the CD and disk' }, vm.boot)}</label>
    ${vm.boot === 'network' ? `<p class="cl-small cl-muted">Network start uses NetBoot's menu at <span class="cl-code">${esc(netboot)}/boot.ipxe</span>.</p>` : ''}
    <label class="cl-field"><span>Notes:</span><input name="notes" value="${esc(vm.notes || '')}" maxlength="200"></label>
    <h3 class="km-h3">Hardware ${off ? '' : '<span class="cl-small cl-muted">(change it while the machine is off)</span>'}</h3>
    <div class="km-hw">
      <label class="cl-field"><span>Memory (MB):</span><input name="ram" type="number" min="16" max="65536" step="16" value="${esc(vm.ram)}" class="km-num"${off ? '' : ' disabled'}></label>
      <label class="cl-field"><span>Processor cores:</span><input name="cpus" type="number" min="1" max="16" value="${esc(vm.cpus)}" class="km-num"${off ? '' : ' disabled'}></label>
      <label class="cl-field"><span>Disk size (GB):</span><input name="diskSize" type="number" min="${esc(vm.diskSize)}" max="4096" value="${esc(vm.diskSize)}" class="km-num"${off && !vm.importing ? '' : ' disabled'}></label>
      <label class="cl-field"><span>Board:</span>${select('machine', hw.machine, vm.machine, !off)}</label>
      <label class="cl-field"><span>Disk type:</span>${select('disk', hw.disk, vm.disk, !off)}</label>
      <label class="cl-field"><span>Graphics:</span>${select('vga', hw.vga, vm.vga, !off)}</label>
      <label class="cl-field"><span>Network card:</span>${select('nic', hw.nic, vm.nic, !off)}</label>
      <label class="cl-field"><span>Mouse:</span>${select('usb', hw.usb, vm.usb, !off)}</label>
      <label class="cl-field"><span>Clock:</span>${select('rtc', hw.rtc, vm.rtc, !off)}</label>
      <label class="cl-field"><span>Processor:</span><input name="cpu" value="${esc(vm.cpu)}" maxlength="80" spellcheck="false"${off ? '' : ' disabled'}></label>
    </div>
    <p class="cl-small cl-muted">${esc(presets.get(vm.preset).label)}: ${esc(presets.get(vm.preset).about)} A bigger disk shows up as free space after the last partition; grow the partition inside the system.</p>
    <p><button class="cl-btn cl-btn-primary" type="submit">Save</button></p>
  </div>
</form>

<div class="cl-box">
  <div class="cl-box-title">${icons.svg('network')} Network</div>
  <div class="cl-box-body">
    <p>${vm.nic === 'none' ? 'No network card.' : `The machine reaches the internet and your home network through this server (it has the address 10.0.2.15 inside). Others reach it only through forwarded ports: this server's port &rarr; the machine's port. Changes apply at the next start.`}</p>
    ${ports ? `<table class="cl-table km-ports"><thead><tr><th>Kind</th><th>Server port</th><th>Machine port</th><th></th></tr></thead><tbody>${ports}</tbody></table>` : ''}
    ${vm.nic === 'none' ? '' : `<form method="post" action="${b}/ports" class="km-row">${hidden(csrf)}
      <select name="proto"><option value="tcp">TCP</option><option value="udp">UDP</option></select>
      <input name="host" type="number" min="1024" max="65535" placeholder="Server port" class="km-num" required>
      <input name="guest" type="number" min="1" max="65535" placeholder="Machine port" class="km-num" required>
      <button class="cl-btn" type="submit">Forward</button>
    </form>
    <p class="cl-small cl-muted">For example 3389 &rarr; 3389 for Remote Desktop. Server ports below 1024 aren\u2019t allowed.</p>`}
  </div>
</div>` : ''}

<div class="cl-box">
  <div class="cl-box-title">${icons.svg('server')} About this machine</div>
  <div class="cl-box-body">
    <table class="km-facts"><tbody>
      <tr><th>Kind</th><td>${esc(presets.get(vm.preset).label)}</td></tr>
      <tr><th>Has</th><td>${summary(vm)}</td></tr>
      <tr><th>Disk</th><td>${disk ? `${esc(fmtSize(disk.actual))} used of ${esc(fmtSize(disk.virtual))}` : 'Not made yet'} <span class="cl-small cl-muted">(${esc(config.VM_DIR)}/machines/${esc(vm.id)}/disk.qcow2)</span></td></tr>
      <tr><th>Network card</th><td>${esc(hw.nic[vm.nic] || vm.nic)}${vm.nic !== 'none' ? ` <span class="cl-code">${esc(vm.mac)}</span>` : ''}</td></tr>
      <tr><th>Who can use it</th><td>${vm.shared ? 'Everyone who may use this app' : (vm.users || []).length ? `Administrators, and ${esc((vm.users || []).join(', '))}` : 'Administrators only'}</td></tr>
      <tr><th>Idle shutdown</th><td>${idle ? `After ${esc(idle)} minutes without anyone using it` : 'Never'}${idleLeft !== null ? ` <span class="cl-small cl-muted">(in ${Math.ceil(idleLeft / 60)} min unless someone uses it)</span>` : ''}</td></tr>
      <tr><th>Made</th><td>${esc(fmtTime(vm.createdAt))}${vm.notes ? ` &middot; ${esc(vm.notes)}` : ''}</td></tr>
      ${!kvm ? '<tr><th>Speed</th><td class="km-bad">Slow: no KVM on this server</td></tr>' : ''}
    </tbody></table>
    ${log && log.length ? `<details class="km-log"><summary>Messages from the emulator</summary><pre>${esc(log.join('\n'))}</pre></details>` : ''}
  </div>
</div>

${admin && !vm.importing ? `<div class="cl-box">
  <div class="cl-box-title">${icons.svg('vm')} Clone or download</div>
  <div class="cl-box-body">
    ${off ? `<form method="post" action="${b}/clone" class="km-row" autocomplete="off">${hidden(csrf)}
      <label class="cl-field"><span>Clone it as:</span><input name="name" value="${esc(vm.name)} (copy)" maxlength="60" required></label>
      <button class="cl-btn" type="submit">Clone</button>
    </form>
    <p class="cl-small cl-muted">A clone has the same settings and a copy of the disk${disk ? ` (${esc(fmtSize(disk.actual))})` : ''}, with its own network card address. Forwarded ports aren't copied.</p>
    <p><a class="cl-btn" href="${b}/disk.qcow2" download>${icons.svg('download')} Download its disk</a> <span class="cl-small cl-muted">A .qcow2 file${disk ? ` (${esc(fmtSize(disk.actual))})` : ''} for QEMU, UTM, Proxmox or another copy of this app (Import &rsaquo; Upload).</span></p>`
    : '<p class="cl-muted">Shut the machine down to clone it or download its disk.</p>'}
  </div>
</div>` : ''}

${admin ? `<div class="cl-box">
  <div class="cl-box-title">${icons.svg('delete')} Delete</div>
  <div class="cl-box-body">
    ${off || vm.importing ? `<form method="post" action="${b}/delete" data-confirm="Delete ${esc(vm.name)} and its disk${disk ? ` (${esc(fmtSize(disk.actual))})` : ''}? Everything inside it is gone for good. This can\u2019t be undone.">${hidden(csrf)}
      <label class="km-check"><input type="checkbox" name="sure" value="1" required> Yes, delete the machine and everything on its disk</label>
      <button class="cl-btn cl-btn-danger" type="submit" data-confirm-ok="Delete for good">Delete machine</button></form>`
    : '<p class="cl-muted">Shut the machine down to delete it.</p>'}
  </div>
</div>` : ''}`, { csrf, admin });
}

// ---------------------------------------------------------------------------
// The screen: the whole window, with a small toolbar. public/viewer.js
// connects noVNC to /vms/<id>/ws.
// ---------------------------------------------------------------------------
function screenPage({ csrf, vm, state }) {
  const b = `/vms/${encodeURIComponent(vm.id)}`;
  const on = state !== 'stopped';
  return page(`${vm.name} (screen)`, `
<div class="km-screen-page" data-csrf="${esc(csrf)}">
  <div class="km-toolbar">
    <a class="km-tb-brand" href="${b}" title="Back to ${esc(vm.name)}">${LOGO}<b>${esc(vm.name)}</b></a>
    <span class="km-tb-status" id="status">${on ? 'Connecting&hellip;' : 'Off'}</span>
    <span class="km-tb-space"></span>
    ${on ? `<button class="cl-btn" type="button" id="cad" title="Press Ctrl+Alt+Delete in the machine">Ctrl+Alt+Del</button>
    <label class="km-scale" title="How the machine's screen fits this window">Scale:
      <select id="scale"><option value="free">Freeform (fill the window)</option><option value="fit">Fit (keep its shape)</option><option value="real">Real size</option></select></label>
    <button class="cl-btn" type="button" id="popout" title="Open the screen in its own window, which you can resize freely">Pop out</button>
    <button class="cl-btn" type="button" id="full" title="Fill the whole screen (Esc to leave)">Full screen</button>`
    : `<form method="post" action="${b}/start" class="km-inline">${hidden(csrf)}<input type="hidden" name="then" value="screen"><button class="cl-btn cl-btn-primary" type="submit">${icons.svg('power')} Start</button></form>`}
    <a class="cl-btn" href="${b}">${icons.svg('settings')} Machine</a>
    <a class="cl-btn" href="/">All machines</a>
  </div>
  <div class="km-idle" id="idle" hidden role="status"><span id="idle-text"></span> <button class="cl-btn cl-btn-small" type="button" id="awake" data-url="${b}/awake">Keep it on</button></div>
  <div id="screen" class="km-screen" data-ws="${on ? `${b}/ws` : ''}" data-state-url="${b}/state.json">
    ${on ? '' : `<div class="km-screen-off">${icons.svg('vm')}<p>${esc(vm.name)} is off.</p></div>`}
  </div>
</div>`, { bodyClass: 'km-screen-body', scripts: ['/dialog.js'], module: on ? '/viewer.js' : '' });
}

// ---------------------------------------------------------------------------
// CD images.
// ---------------------------------------------------------------------------
function isosPage({ csrf, list, transfers, free, usedBy, flashMsg, flashKind }) {
  const rows = list.map((x) => `<tr>
    <td>${icons.svg('disc')} ${esc(x.rel)}</td><td class="nowrap">${esc(fmtSize(x.size))}</td><td>${esc(x.label)}</td>
    <td class="cl-small">${esc((usedBy[x.ref] || []).join(', '))}</td>
    <td>${x.writable ? postButton('/isos/delete', csrf, 'Delete', { cls: 'cl-btn-small', confirm: `Delete ${x.name}? This can\u2019t be undone.${(usedBy[x.ref] || []).length ? ` It\u2019s in the CD drive of ${(usedBy[x.ref] || []).join(', ')}, which will be empty.` : ''}`, ok: 'Delete', extra: `<input type="hidden" name="ref" value="${esc(x.ref)}">` }) : ''}</td>
  </tr>`).join('');
  const tr = transfers.map((t) => `<tr><td>${esc(t.name)}</td><td>${t.error ? `<span class="km-bad">${esc(t.error)}</span>` : t.done ? 'Done' : `${esc(fmtSize(t.bytes))}${t.total ? ` of ${esc(fmtSize(t.total))}` : ''}`}</td>
    <td>${!t.done && t.total ? `<div class="km-bar"><span style="width:${Math.floor((t.bytes / t.total) * 100)}%"></span></div>` : ''}</td></tr>`).join('');
  return shell('CD images', 'isos', `${flash(flashMsg, flashKind)}
<div class="cl-box">
  <div class="cl-box-title">${icons.svg('disc')} CD images (ISO files)</div>
  ${list.length ? `<table class="cl-table"><thead><tr><th>File</th><th>Size</th><th>Folder</th><th>In the drive of</th><th></th></tr></thead><tbody>${rows}</tbody></table>`
    : '<div class="cl-box-body"><p class="cl-muted">No ISO files yet. Add one below.</p></div>'}
</div>
${tr ? `<div class="cl-box"><div class="cl-box-title">Being added</div><table class="cl-table" data-transfers><tbody>${tr}</tbody></table></div>` : ''}
<div class="cl-box">
  <div class="cl-box-title">${icons.svg('upload')} Add an ISO</div>
  <div class="cl-box-body">
    <p><b>From this computer</b></p>
    <div class="km-row" data-upload>
      <input type="file" accept=".iso" id="iso-file">
      <button class="cl-btn cl-btn-primary" type="button" id="iso-upload">Upload</button>
    </div>
    <div class="km-bar big" id="iso-progress" hidden><span></span></div>
    <p class="cl-small cl-muted" id="iso-status"></p>
    <p><b>From the internet</b></p>
    <form method="post" action="/isos/download" class="km-row" autocomplete="off">${hidden(csrf)}
      <input name="url" type="url" placeholder="https://example.com/system.iso" class="km-wide" required>
      <input name="name" placeholder="File name (optional)" class="km-mid">
      <button class="cl-btn" type="submit">Download</button>
    </form>
    <p class="cl-small cl-muted">${esc(fmtSize(free))} free. ISO files are kept in ${esc(config.VM_DIR)}/isos; you can also copy them there over the network.</p>
  </div>
</div>`, { csrf, admin: true });
}

// ---------------------------------------------------------------------------
// Import.
// ---------------------------------------------------------------------------
function importPage({ csrf, found, isoList, importing, free = 0, flashMsg, flashKind }) {
  const options = Object.entries(presets.PRESETS).map(([id, p]) => `<option value="${esc(id)}">${esc(p.label)}</option>`).join('');
  const rows = found.map((c) => {
    const guess = c.rel.split('/').slice(-2, -1)[0] || c.rel.replace(/\.[^.]+$/, '');
    return `<form method="post" action="/import" class="cl-box km-import" autocomplete="off">${hidden(csrf)}
  <input type="hidden" name="rel" value="${esc(c.rel)}">
  <div class="cl-box-title">${icons.svg('server')} ${esc(c.rel)} <span class="cl-small cl-muted">${esc(fmtSize(c.size))}</span></div>
  <div class="cl-box-body">
    ${importing.includes(c.rel) ? '<p class="cl-small km-warn">Already imported (or being imported). Importing it again makes a second copy.</p>' : ''}
    <div class="km-row">
      <label class="cl-field"><span>Name:</span><input name="name" value="${esc(guess)}" maxlength="60" required></label>
      <label class="cl-field"><span>Kind:</span><select name="preset">${options}</select></label>
      <label class="cl-field"><span>CD:</span><select name="cdrom">${isoOptions(isoList, '')}</select></label>
      <button class="cl-btn cl-btn-primary" type="submit">Import</button>
    </div>
  </div>
</form>`;
  }).join('');
  return shell('Import', 'import', `${flash(flashMsg, flashKind)}
<div class="cl-box"><div class="cl-box-body">
  <p>Bring in a machine from another VM app: qemux/qemu or dockur/windows (their <span class="cl-code">data.img</span>), VirtualBox (.vdi), VMware (.vmdk), Hyper-V (.vhd, .vhdx) or another QEMU (.qcow2, .img).</p>
  <ol class="cl-steps">
    <li>Turn the old machine off.</li>
    <li>Put its folder in the import folder (<span class="cl-code">${esc(config.IMPORT_DIR)}</span> in the app; on ZimaOS, the folder set for <span class="cl-code">/import</span> in the app's settings).</li>
    <li>Choose its kind below and press Import. The disk is copied into a new machine here; the original isn't changed.</li>
  </ol>
</div></div>
<div class="cl-box" data-csrf="${esc(csrf)}">
  <div class="cl-box-title">${icons.svg('upload')} Upload a machine from this computer</div>
  <div class="cl-box-body">
    <p>A disk file from another VM app: .qcow2, .vmdk, .vdi, .vhd, .vhdx, .img or .raw, or a whole VirtualBox/VMware export (.ova).</p>
    <div class="km-row">
      <label class="cl-field"><span>Name:</span><input id="up-name" maxlength="60" placeholder="My machine"></label>
      <label class="cl-field"><span>Kind:</span><select id="up-preset">${options}</select></label>
    </div>
    <div class="km-row">
      <input type="file" id="up-file" accept=".qcow2,.vmdk,.vdi,.vhd,.vhdx,.img,.raw,.ova">
      <button class="cl-btn cl-btn-primary" type="button" id="up-go">Upload and make the machine</button>
    </div>
    <div class="km-bar big" id="up-progress" hidden><span></span></div>
    <p class="cl-small cl-muted" id="up-status">${esc(fmtSize(free))} free; the upload and the machine made from it need about twice the file's size until the upload is deleted (by itself, once copied).</p>
  </div>
</div>
<h2 class="km-h3">From the import folder</h2>
${rows || '<div class="cl-box"><div class="cl-box-body"><p class="cl-muted">No disks in the import folder.</p></div></div>'}`, { csrf, admin: true });
}

// ---------------------------------------------------------------------------
// Activity, errors and the sign-in page design.
// ---------------------------------------------------------------------------
function activityPage({ csrf, log }) {
  const rows = log.map((l) => `<tr><td class="nowrap cl-muted">${esc(fmtTime(l.at))}</td><td class="km-grow">${esc(l.text)}</td></tr>`).join('');
  return shell('Activity', 'activity', `
<div class="cl-box">
  <div class="cl-box-title">Activity</div>
  ${log.length ? `<table class="cl-table"><tbody>${rows}</tbody></table>` : '<div class="cl-box-body"><p class="cl-muted">Nothing yet.</p></div>'}
</div>`, { csrf, admin: true });
}

function errorPage({ csrf, admin, title, message }) {
  return shell(title, '', `${flash(message, 'error')}<p><a href="/">Back</a></p>`, { csrf, admin });
}

// The sign-in page design, used by lib/signin.js for its forms.
function signinPage(title, inner) {
  return page(title, `
<div class="cl-signin-page">
  <div class="cl-signin-brand">${brandHtml()}</div>
  <div class="cl-signin-card">
    <h1>${esc(title)}</h1>
    <div class="cl-box-body">${inner}</div>
  </div>
  <div class="cl-signin-foot">Virtual machines on your home server &middot; ${esc(BRAND)}</div>
</div>`);
}

module.exports = { signinPage, machinesPage, newPage, machinePage, screenPage, isosPage, importPage, activityPage, errorPage, stateOf };
