/* ===========================================================================
   app.js — the little scripting Virtual Machines' pages use. Everything but
   uploading works without it.
     • Machines page: refreshes the screen pictures every 5 seconds, and the
       page when a machine starts or stops.
     • A machine's page: follows an import, a start or a shutdown.
     • New page: choosing a kind fills in its memory, cores and disk size.
     • CD images: uploads an ISO with a progress bar.
     • Import: uploads a machine's disk with a progress bar.
   "Are you sure?" questions come from dialog.js (forms with data-confirm).
   =========================================================================== */
(function () {
  'use strict';
  const busy = () => document.querySelector('.cl-dialog');   // don't reload under an open question

  // ---- Machines page ----
  const cards = document.querySelectorAll('.km-card[data-vm]');
  if (cards.length) {
    setInterval(() => {
      if (document.hidden) return;
      document.querySelectorAll('img[data-thumb]').forEach((img) => {
        const next = new Image();
        next.onload = () => { img.src = next.src; };
        next.src = img.getAttribute('src').replace(/\?.*$/, '') + '?t=' + Date.now();
      });
      fetch('/state.json', { cache: 'no-store' }).then((r) => r.json()).then((states) => {
        const changed = [...cards].some((c) => states[c.dataset.vm] !== undefined && states[c.dataset.vm] !== c.dataset.state);
        if (changed && !busy()) location.reload();
      }).catch(() => {});
    }, 5000);
  }

  // ---- A machine's page: follow imports, starts and shutdowns ----
  const pill = document.querySelector('.km-h1 .km-pill.busy');
  if (pill) setTimeout(() => { if (!busy()) location.reload(); }, 4000);

  // ---- New page: a kind's usual memory, cores and disk ----
  document.querySelectorAll('input[name="preset"]').forEach((r) => {
    r.addEventListener('change', () => {
      const f = r.form;
      f.ram.value = r.dataset.ram;
      f.cpus.value = r.dataset.cpus;
      f.diskSize.value = r.dataset.disk;
    });
  });

  // ---- CD images: upload ----
  const file = document.getElementById('iso-file');
  const btn = document.getElementById('iso-upload');
  if (file && btn) {
    const bar = document.getElementById('iso-progress');
    const status = document.getElementById('iso-status');
    const csrf = document.querySelector('[data-csrf]').dataset.csrf;
    btn.addEventListener('click', () => {
      const f = file.files[0];
      if (!f) { status.textContent = 'Choose an ISO file first.'; return; }
      btn.disabled = true;
      bar.hidden = false;
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/isos/upload');
      xhr.setRequestHeader('X-CSRF', csrf);
      xhr.setRequestHeader('X-Filename', encodeURIComponent(f.name));
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.upload.onprogress = (e) => {
        if (!e.lengthComputable) return;
        const pct = Math.floor((e.loaded / e.total) * 100);
        bar.firstElementChild.style.width = pct + '%';
        status.textContent = `Uploading ${f.name}: ${pct}%`;
      };
      xhr.onload = () => {
        let r = {};
        try { r = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
        if (xhr.status === 200 && r.ok) { location.reload(); return; }
        status.textContent = r.error || `The upload failed (${xhr.status}).`;
        btn.disabled = false;
      };
      xhr.onerror = () => { status.textContent = 'The upload stopped: the connection was lost.'; btn.disabled = false; };
      xhr.send(f);
    });
  }
  // ---- Import: upload a machine's disk ----
  const upFile = document.getElementById('up-file');
  const upGo = document.getElementById('up-go');
  if (upFile && upGo) {
    const bar = document.getElementById('up-progress');
    const status = document.getElementById('up-status');
    const csrf = document.querySelector('[data-csrf]').dataset.csrf;
    upGo.addEventListener('click', () => {
      const f = upFile.files[0];
      if (!f) { status.textContent = 'Choose a disk file first.'; return; }
      upGo.disabled = true;
      bar.hidden = false;
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/upload');
      xhr.setRequestHeader('X-CSRF', csrf);
      xhr.setRequestHeader('X-Filename', encodeURIComponent(f.name));
      xhr.setRequestHeader('X-Name', encodeURIComponent(document.getElementById('up-name').value || ''));
      xhr.setRequestHeader('X-Preset', document.getElementById('up-preset').value);
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.upload.onprogress = (e) => {
        if (!e.lengthComputable) return;
        const pct = Math.floor((e.loaded / e.total) * 100);
        bar.firstElementChild.style.width = pct + '%';
        status.textContent = pct < 100 ? `Uploading ${f.name}: ${pct}%` : 'Uploaded. Unpacking and checking it\u2026';
      };
      xhr.onload = () => {
        let r = {};
        try { r = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
        if (xhr.status === 200 && r.ok) { location.href = r.url; return; }
        status.textContent = r.error || `The upload failed (${xhr.status}).`;
        upGo.disabled = false;
      };
      xhr.onerror = () => { status.textContent = 'The upload stopped: the connection was lost.'; upGo.disabled = false; };
      xhr.send(f);
    });
  }
  // Downloads in progress: refresh the page now and then.
  if (document.querySelector('[data-transfers] .km-bar')) setTimeout(() => { if (!busy()) location.reload(); }, 3000);
}());
