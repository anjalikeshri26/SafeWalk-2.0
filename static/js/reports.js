/* Community reports on the map: category markers, report details with corroboration votes, and the detailed report modal.
   Loaded after index.js; uses its globals (map, toast). Everything here is additive. */
(() => {
  const F = SWReportForm, esc = F.esc;
  const layer = L.layerGroup().addTo(map);
  const show = document.getElementById('showreps');
  let timer = null, signedIn = null;

  async function me() {
    if (window.SW_ACCOUNT) return window.SW_ACCOUNT;
    try { const d = await fetch('/api/auth/me', { credentials: 'same-origin' }).then(r => r.json()); if (d.user) window.SW_ACCOUNT = d; return d.user ? d : null; } catch (e) { return null; }
  }
  const when = iso => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

  // ---------- markers ----------
  async function refresh() {
    if (!show.checked || map.getZoom() < 14) { layer.clearLayers(); return; }
    const b = map.getBounds().pad(.1);
    const d = await fetch(`/api/reports/map?south=${b.getSouth()}&west=${b.getWest()}&north=${b.getNorth()}&east=${b.getEast()}`, { credentials: 'same-origin' }).then(r => (r.ok ? r.json() : null)).catch(() => null);
    if (!d) return;
    layer.clearLayers();
    d.reports.forEach(r => L.marker([r.lat, r.lon], { icon: L.divIcon({ className: 'rmk' + (r.status === 'pending' ? ' pend' : ''), html: `<span style="background:${r.color}" aria-hidden="true">${r.glyph}</span>`, iconSize: [30, 30], iconAnchor: [15, 15] }),
      title: `${r.category_label}: ${r.title}`, alt: r.category_label, keyboard: true }).addTo(layer).on('click', () => openDetail(r.id)));
  }
  const later = () => { clearTimeout(timer); timer = setTimeout(refresh, 450); };
  map.on('moveend', later); show.addEventListener('change', refresh); later();

  // ---------- details popup ----------
  function popHTML(r, user) {
    const verified = r.status === 'verified';
    const votable = user && !r.mine && (r.status === 'pending' || verified);
    return `<div class="rpop"><span class="tag ${verified ? 'ver' : 'pnd'}">${esc(r.status_label)}${verified && r.verified_by ? ' · ' + (r.verified_by === 'moderator' ? 'by moderator' : 'by community') : ''}</span><span class="tag">${esc(r.severity)} severity</span>
      <h4>${r.glyph} ${esc(r.title)}</h4><div class="cap">${esc(r.category_label)} · ${esc(when(r.occurred_at))}${r.mine ? ' · your report' : ''}</div>
      <p>${esc(r.description)}</p>${r.has_photo ? `<img src="/api/reports/${r.id}/photo" alt="Photo submitted with this report" loading="lazy">` : ''}
      ${/^https?:\/\//.test(r.evidence_url) ? `<div class="cap"><a href="${esc(r.evidence_url)}" target="_blank" rel="noopener noreferrer nofollow">Supporting link</a></div>` : ''}
      ${r.status === 'pending' ? `<div class="cap">${r.confirmations} of ${r.confirms_needed} people have confirmed this. Not yet reviewed, so it doesn’t affect route scores.</div>` : `<div class="cap">${r.confirmations} confirmed · ${r.disputes} disputed</div>`}
      ${votable ? `<div class="votes"><button data-vote="confirm" data-id="${r.id}" class="${r.my_vote === 'confirm' ? 'on' : ''}">I can confirm this</button><button data-vote="dispute" data-id="${r.id}" class="${r.my_vote === 'dispute' ? 'on' : ''}">This looks wrong</button></div>`
        : !user && r.status !== 'withdrawn' ? '<div class="cap"><a href="/login?next=/">Sign in</a> to confirm or dispute reports.</div>' : ''}
      <div class="cap" style="margin-top:8px">${esc(r.disclaimer)}</div></div>`;
  }
  async function openDetail(id, at) {
    const r = await fetch('/api/reports/' + id, { credentials: 'same-origin' }).then(x => (x.ok ? x.json() : null)).catch(() => null);
    if (!r) return toast('That report is no longer available.');
    const user = await me();
    L.popup({ maxWidth: 300 }).setLatLng(at || [r.lat, r.lon]).setContent(popHTML(r, user)).openOn(map);
  }
  document.addEventListener('click', async ev => {
    const b = ev.target.closest('.rpop [data-vote]'); if (!b) return;
    b.disabled = true;
    const r = await F.req('POST', `/api/reports/${b.dataset.id}/vote`, { kind: b.dataset.vote });
    if (!r._ok) { b.disabled = false; return toast(r.error || 'Could not record your vote.'); }
    toast(r.status === 'verified' && r.verified_by === 'community' ? 'Thanks. Enough people confirmed this, so it is now a verified report.' : 'Thanks, your vote was recorded.');
    openDetail(r.id); refresh();
  });

  // ---------- submit modal ----------
  const modal = document.createElement('div');
  modal.className = 'rmodal'; modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true'); modal.setAttribute('aria-labelledby', 'rptt');
  modal.innerHTML = '<div class="rbox"><h2 id="rptt">Report a safety issue</h2><div id="rptbody"></div></div>';
  document.body.appendChild(modal);
  const close = () => modal.classList.remove('on');
  modal.addEventListener('mousedown', e => { if (e.target === modal) close(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && modal.classList.contains('on')) close(); });

  async function openForm(lat, lon) {
    const body = modal.querySelector('#rptbody');
    modal.classList.add('on');
    if (!(await me())) {
      body.innerHTML = `<p style="color:var(--mute);margin-bottom:14px">Sign in to submit a detailed report. Reports are tied to an account so they can be reviewed and misuse can be limited. Your name is never shown on the map.</p><div style="display:flex;gap:10px;flex-wrap:wrap"><a class="rbtn go" style="text-decoration:none" href="/login?next=/">Sign in</a><a class="rbtn" style="text-decoration:none" href="/register">Create an account</a><button class="rbtn" id="rptx">Not now</button></div>`;
      body.querySelector('#rptx').onclick = close; return;
    }
    body.innerHTML = '<p style="color:var(--mute)">Loading…</p>';
    let address = '';
    try { const c = new AbortController(); setTimeout(() => c.abort(), 4000); address = (await fetch(`/api/reverse?lat=${lat}&lon=${lon}`, { signal: c.signal }).then(r => r.json())).name || ''; } catch (e) { /* the form still works without an address */ }
    await F.render(body, { lat, lon, address, onCancel: close,
      onDone: r => { close(); toast('Report submitted. It will appear for others after review.'); refresh(); },
      onDuplicate: id => { close(); openDetail(id); } });
    const first = body.querySelector('select'); if (first) first.focus();
  }
  document.addEventListener('click', ev => {
    const b = ev.target.closest('.pop [data-detail]'); if (!b) return;
    map.closePopup(); openForm(+b.dataset.lat, +b.dataset.lon);
  });
  window.SWReports = { open: openForm, refresh };
})();
