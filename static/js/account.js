(() => {
  const $ = s => document.querySelector(s), main = $('#main');
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let tt; const toast = m => { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), 3200); };
  const api = (method, url, body) => fetch(url, { method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-SafeWalk': '1' }, body: body ? JSON.stringify(body) : undefined })
    .then(async r => { let d = {}; try { d = await r.json(); } catch (e) { /* not json */ } if (r.status === 401) location.replace('/login?next=/account'); d._ok = r.ok; return d; })
    .catch(() => ({ error: 'Cannot reach SafeWalk. Check your connection.', _ok: false }));
  const REL = ['parent', 'sibling', 'spouse', 'partner', 'friend', 'relative', 'colleague', 'guardian', 'other'];
  const KINDS = [['home', 'Home'], ['office', 'Office'], ['college', 'College'], ['hostel', 'Hostel'], ['favourite', 'Favourite place'], ['custom', 'Other']];
  const relOpts = sel => REL.map(r => `<option value="${r}" ${r === sel ? 'selected' : ''}>${r[0].toUpperCase() + r.slice(1)}</option>`).join('');
  let A = null, tab = (location.hash || '#profile').slice(1), editing = null;

  async function load() { const d = await api('GET', '/api/auth/me'); if (!d.user) return location.replace('/login?next=/account'); A = d; render(); }
  function render() {
    document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.t === tab));
    if (A.user.is_moderator && !document.querySelector('#tabs [data-t=moderation]')) { const b = document.createElement('button'); b.dataset.t = 'moderation'; b.textContent = 'Moderation'; $('#tabs').insertBefore(b, $('#tabs [data-t=privacy]')); b.classList.toggle('on', tab === 'moderation'); }
    ({ profile, contacts, places, reports: reportsTab, handsfree: handsfreeTab, soshist: sosHistTab, alerts: alertsTab, journeys: journeysTab, moderation: moderationTab, codeword, privacy }[tab] || profile)();
  }
  $('#tabs').onclick = e => { const b = e.target.closest('button'); if (!b) return; tab = b.dataset.t; editing = null; history.replaceState(null, '', '#' + tab); render(); };

  // ---------- profile ----------
  function profile() {
    main.innerHTML = `<h1>Profile</h1><p class="lead">Signed in as <b>${esc(A.user.email)}</b></p>
    <div class="card"><h2>Your details</h2><div class="g2"><div class="f"><label for="pn">Full name</label><input id="pn" type="text" value="${esc(A.user.name)}" maxlength="80"></div>
    <div class="f"><label for="pp">Phone</label><input id="pp" type="tel" value="${esc(A.user.phone)}"></div></div><div class="err" id="pe"></div><button class="go" id="psave">Save changes</button></div>
    <div class="card"><h2>Change password</h2><div class="g2"><div class="f"><label for="cp">Current password</label><input id="cp" type="password" autocomplete="current-password"></div>
    <div class="f"><label for="np">New password</label><input id="np" type="password" autocomplete="new-password"></div></div><div class="err" id="pwe"></div><button class="go" id="pwsave">Update password</button></div>`;
    $('#psave').onclick = async () => { const r = await api('PUT', '/api/profile', { name: $('#pn').value, phone: $('#pp').value }); $('#pe').textContent = r._ok ? '' : (r.fields ? Object.values(r.fields).join(' ') : r.error); if (r._ok) { A.user = r.user; toast('Profile saved.'); } };
    $('#pwsave').onclick = async () => { const r = await api('POST', '/api/auth/password', { current: $('#cp').value, new: $('#np').value }); $('#pwe').textContent = r._ok ? '' : (r.fields ? Object.values(r.fields).join(' ') : r.error); if (r._ok) { $('#cp').value = $('#np').value = ''; toast('Password updated.'); } };
  }

  // ---------- contacts ----------
  function contacts() {
    const list = A.contacts.map(c => editing === 'c' + c.id ? `<div class="edit" data-id="${c.id}"><div class="g3"><div><label>Name</label><input type="text" data-k="name" value="${esc(c.name)}" maxlength="60"></div><div><label>Phone</label><input type="tel" data-k="phone" value="${esc(c.phone)}"></div><div><label>Relationship</label><select data-k="relationship">${relOpts(c.relationship)}</select></div></div><div class="err" id="ce"></div><div class="acts"><button class="go sm" data-save>Save</button><button class="sm" data-cancel>Cancel</button></div></div>`
      : `<div class="item"><div><b>${esc(c.name)}</b><span class="cap">${esc(c.phone)} · ${esc(c.relationship)}</span></div><div class="acts"><button class="sm" data-edit="${c.id}">Edit</button><button class="sm danger" data-del="${c.id}">Delete</button></div></div>`).join('');
    main.innerHTML = `<h1>Emergency contacts</h1><p class="lead">People who receive your SOS. Up to 5 (${A.contacts.length}/5 saved).</p><div class="card">${list || '<p class="cap">No contacts yet.</p>'}</div>
    ${A.contacts.length < 5 ? `<div class="card"><h2>Add a contact</h2><div class="g3"><div><label for="an">Name</label><input id="an" type="text" maxlength="60"></div><div><label for="ap">Phone</label><input id="ap" type="tel"></div><div><label for="ar">Relationship</label><select id="ar">${relOpts('friend')}</select></div></div><div class="err" id="ae"></div><button class="go" id="aadd" style="margin-top:12px">Add contact</button></div>` : ''}`;
    const add = $('#aadd'); if (add) add.onclick = async () => { const r = await api('POST', '/api/contacts', { name: $('#an').value, phone: $('#ap').value, relationship: $('#ar').value }); if (!r._ok) return ($('#ae').textContent = r.error); A.contacts.push(r); toast('Contact added.'); contacts(); };
    main.onclick = async e => {
      const t = e.target.closest('button'); if (!t || tab !== 'contacts') return;
      if (t.dataset.edit) { editing = 'c' + t.dataset.edit; contacts(); }
      else if (t.hasAttribute('data-cancel')) { editing = null; contacts(); }
      else if (t.hasAttribute('data-save')) { const box = t.closest('.edit'), body = {}; box.querySelectorAll('[data-k]').forEach(i => (body[i.dataset.k] = i.value)); const r = await api('PUT', '/api/contacts/' + box.dataset.id, body); if (!r._ok) return ($('#ce').textContent = r.error); A.contacts = A.contacts.map(c => (c.id === r.id ? r : c)); editing = null; toast('Contact saved.'); contacts(); }
      else if (t.dataset.del) { if (!confirm('Delete this emergency contact?')) return; const r = await api('DELETE', '/api/contacts/' + t.dataset.del); if (!r._ok) return toast(r.error); A.contacts = A.contacts.filter(c => c.id !== +t.dataset.del); toast('Contact deleted.'); contacts(); }
    };
  }

  // ---------- places ----------
  let pickerAdd = null, pickerEdit = null;
  function places() {
    const kindName = k => (KINDS.find(x => x[0] === k) || [0, k])[1];
    const list = A.locations.map(l => editing === 'l' + l.id
      ? `<div class="edit" data-id="${l.id}"><div class="g2"><div><label>Name</label><input type="text" data-k="label" value="${esc(l.label)}" maxlength="60"></div><div><label>Type</label><select data-k="kind">${KINDS.map(([k, n]) => `<option value="${k}" ${k === l.kind ? 'selected' : ''}>${n}</option>`).join('')}</select></div></div><label style="margin-top:10px">Location</label><div id="pp-edit"></div><div class="err" id="le"></div><div class="acts"><button class="go sm" data-save>Save</button><button class="sm" data-cancel>Cancel</button></div></div>`
      : `<div class="item"><div><b>${esc(l.label)}${l.is_default ? '<span class="pill">Default destination</span>' : ''}<span class="pill k">${kindName(l.kind)}</span></b><span class="cap">${esc(l.address || l.lat.toFixed(5) + ', ' + l.lon.toFixed(5))}</span></div><div class="acts">${l.is_default ? `<button class="sm" data-undef="${l.id}">Clear default</button>` : `<button class="sm" data-def="${l.id}">Make default</button>`}<button class="sm" data-edit="${l.id}">Edit</button><button class="sm danger" data-del="${l.id}">Delete</button></div></div>`).join('');
    main.innerHTML = `<h1>Saved places</h1><p class="lead">Home, office and favourites. The default destination is what “take me home” style shortcuts use.</p><div class="card">${list || '<p class="cap">No saved places yet.</p>'}</div>
    <div class="card"><h2>Add a place</h2><div class="g2"><div class="f"><label for="ln">Name</label><input id="ln" type="text" maxlength="60" placeholder="e.g. Hostel, Gym"></div><div class="f"><label for="lk">Type</label><select id="lk">${KINDS.filter(k => !(['home', 'office'].includes(k[0]) && A.locations.some(l => l.kind === k[0]))).map(([k, n]) => `<option value="${k}" ${k === 'custom' ? 'selected' : ''}>${n}</option>`).join('')}</select></div></div><div id="pp-add"></div><div class="err" id="le2"></div><button class="go" id="ladd" style="margin-top:12px">Save place</button></div>`;
    pickerAdd = SWPlacePicker.mount($('#pp-add'), { label: 'Search for a place' });
    if (editing && editing[0] === 'l') { const l = A.locations.find(x => 'l' + x.id === editing); pickerEdit = SWPlacePicker.mount($('#pp-edit'), { value: { lat: l.lat, lon: l.lon, name: l.address || l.label } }); }
    $('#ladd').onclick = async () => { const p = pickerAdd.get(); if (!p) return ($('#le2').textContent = 'Search for a place, use your location, or pick it on the map.'); const r = await api('POST', '/api/locations', { label: $('#ln').value || p.name.split(',')[0], kind: $('#lk').value, lat: p.lat, lon: p.lon, address: p.name }); if (!r._ok) return ($('#le2').textContent = r.error); A.locations.push(r); toast('Place saved.'); places(); };
    main.onclick = async e => {
      const t = e.target.closest('button'); if (!t || tab !== 'places') return;
      const refresh = async () => { const d = await api('GET', '/api/locations'); if (Array.isArray(d)) A.locations = d; places(); };
      if (t.dataset.edit) { editing = 'l' + t.dataset.edit; places(); }
      else if (t.hasAttribute('data-cancel')) { editing = null; places(); }
      else if (t.hasAttribute('data-save')) { const box = t.closest('.edit'), body = {}; box.querySelectorAll('[data-k]').forEach(i => (body[i.dataset.k] = i.value)); const p = pickerEdit && pickerEdit.get(); if (p) Object.assign(body, { lat: p.lat, lon: p.lon, address: p.name }); const r = await api('PUT', '/api/locations/' + box.dataset.id, body); if (!r._ok) return ($('#le').textContent = r.error); editing = null; toast('Place saved.'); refresh(); }
      else if (t.dataset.def) { const r = await api('PUT', '/api/locations/' + t.dataset.def, { is_default: true }); if (!r._ok) return toast(r.error); toast('Default destination set.'); refresh(); }
      else if (t.dataset.undef) { const r = await api('PUT', '/api/locations/' + t.dataset.undef, { is_default: false }); if (!r._ok) return toast(r.error); refresh(); }
      else if (t.dataset.del) { if (!confirm('Delete this saved place?')) return; const r = await api('DELETE', '/api/locations/' + t.dataset.del); if (!r._ok) return toast(r.error); toast('Place deleted.'); refresh(); }
    };
  }


  // ---------- reports ----------
  const STATUS_CLS = { pending: 'k', verified: '', rejected: 'bad', withdrawn: 'bad' };
  const fmt = iso => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  const osm = r => `https://www.openstreetmap.org/?mlat=${r.lat}&mlon=${r.lon}#map=18/${r.lat}/${r.lon}`;
  const reportCard = (r, mod) => `<div class="item" data-rid="${r.id}" style="align-items:flex-start"><div style="flex:1;min-width:200px">
      <b>${esc(r.glyph)} ${esc(r.title)} <span class="pill ${STATUS_CLS[r.status] || ''}">${esc(r.status_label)}${r.status === 'verified' && r.verified_by ? ' · ' + (r.verified_by === 'moderator' ? 'moderator' : 'community') : ''}</span></b>
      <span class="cap">${esc(r.category_label)} · ${esc(r.severity)} severity · ${esc(fmt(r.occurred_at))}${mod && r.author ? ' · by ' + esc(r.author) : ''}</span>
      <div class="cap" style="margin:4px 0;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--ink)">${esc(r.description)}</div>
      <div class="cap"><a href="${osm(r)}" target="_blank" rel="noopener noreferrer" style="color:var(--gold)">${esc(r.address || r.lat.toFixed(5) + ', ' + r.lon.toFixed(5))}</a>${/^https?:\/\//.test(r.evidence_url) ? ` · <a href="${esc(r.evidence_url)}" target="_blank" rel="noopener noreferrer nofollow" style="color:var(--gold)">supporting link</a>` : ''}</div>
      ${r.has_photo ? `<img src="/api/reports/${r.id}/photo" alt="Report photo" loading="lazy" style="width:120px;height:90px;object-fit:cover;border-radius:10px;margin-top:6px;border:1px solid var(--line)">` : ''}
      <div class="cap" style="margin-top:4px">${r.confirmations} confirmed · ${r.disputes} disputed${r.status === 'pending' ? ` · needs ${r.confirms_needed} confirmations from other people, or a moderator, to be verified` : ''}</div>
      ${r.review_note ? `<div class="cap" style="margin-top:4px">Moderator note: ${esc(r.review_note)}</div>` : ''}<div data-slot></div></div>
      <div class="acts">${mod ? `<button class="go sm" data-mod="verify">Verify</button><button class="sm danger" data-modrej>Reject…</button>${r.status !== 'pending' ? '<button class="sm" data-mod="reopen">Reopen</button>' : ''}`
        : `${r.status === 'pending' ? '<button class="sm" data-redit>Edit</button>' : ''}${r.status === 'pending' || r.status === 'verified' ? '<button class="sm danger" data-rdel>Withdraw</button>' : ''}`}</div></div>`;

  async function reportsTab() {
    main.innerHTML = '<h1>My reports</h1><p class="lead">Reports are allegations from people like you. They are reviewed before they appear for others or change route scores.</p><div id="rnew"></div><div class="card" id="rlist"><p class="cap">Loading…</p></div>';
    let rows = await api('GET', '/api/reports/mine'); if (!Array.isArray(rows)) rows = [];
    const draw = () => { $('#rlist').innerHTML = rows.length ? rows.map(r => reportCard(r, false)).join('') : '<p class="cap">You haven’t submitted any reports yet.</p>'; };
    $('#rnew').innerHTML = '<div class="card"><button class="go" id="rnewb">+ New report</button><div id="rform" style="margin-top:14px"></div></div>';
    $('#rnewb').onclick = () => { const box = $('#rform'); if (box.innerHTML) { box.innerHTML = ''; return; } SWReportForm.render(box, { onCancel: () => (box.innerHTML = ''), onDone: r => { rows.unshift(r); box.innerHTML = ''; toast('Report submitted. It will appear for others after review.'); draw(); }, onDuplicate: id => toast('A similar report exists nearby (#' + id + '). Open the map and confirm it instead.') }); };
    draw();
    main.onclick = async e => {
      const t = e.target.closest('button'); const card = t && t.closest('[data-rid]'); if (!t || !card || tab !== 'reports') return;
      const r = rows.find(x => x.id === +card.dataset.rid);
      if (t.hasAttribute('data-redit')) SWReportForm.render(card.querySelector('[data-slot]'), { report: r, onCancel: draw, onDone: u => { rows = rows.map(x => (x.id === u.id ? u : x)); toast('Report updated.'); draw(); } });
      else if (t.hasAttribute('data-rdel')) { if (!confirm('Withdraw this report? It will stop appearing on the map and stop affecting route scores.')) return; const u = await api('DELETE', '/api/reports/' + r.id); if (!u._ok) return toast(u.error); rows = rows.map(x => (x.id === u.id ? u : x)); toast('Report withdrawn.'); draw(); }
    };
  }

  async function moderationTab() {
    let status = 'pending';
    const load = async () => {
      const rows = await api('GET', '/api/moderation/reports?status=' + status);
      $('#mlist').innerHTML = Array.isArray(rows) && rows.length ? rows.map(r => reportCard(r, true)).join('') : `<p class="cap">No ${status} reports.</p>`;
    };
    main.innerHTML = `<h1>Moderation</h1><p class="lead">Verify only what looks plausible and specific. “Verified” does not mean a crime was confirmed. Verified reports start affecting street scores immediately.</p>
      <div class="card"><label for="mst">Show</label><select id="mst"><option value="pending">Awaiting review</option><option value="verified">Verified</option><option value="rejected">Not accepted</option></select></div><div class="card" id="mlist"></div>`;
    $('#mst').onchange = e => { status = e.target.value; load(); };
    main.onclick = async e => {
      const t = e.target.closest('button'); const card = t && t.closest('[data-rid]'); if (!t || !card) return;
      const id = card.dataset.rid, act = async (action, note) => { const r = await api('POST', '/api/moderation/reports/' + id, { action, note }); if (!r._ok) return toast(r.error || 'Failed'); toast('Done.'); load(); };
      if (t.dataset.mod) act(t.dataset.mod, '');
      else if (t.hasAttribute('data-modrej')) { const slot = card.querySelector('[data-slot]'); slot.innerHTML = '<div class="f" style="margin-top:8px"><label>Reason shown to the author</label><input type="text" maxlength="300" id="rejn"></div><button class="sm danger fill" id="rejgo">Confirm reject</button>'; $('#rejgo').onclick = () => { const n = $('#rejn').value.trim(); if (!n) return toast('Add a short reason.'); act('reject', n); }; }
    };
    load();
  }


  // ---------- alerts & audio ----------
  const EV = [['deviation', 'Route deviation', 'Plays when you leave your planned route.'], ['unsafe_zone', 'Unsafe area', 'Plays when you approach a low-safety stretch or a reported hazard.'], ['emergency', 'Emergency alert', 'Plays when you send an SOS to your contacts.']];
  async function alertsTab() {
    main.onclick = null;
    main.innerHTML = '<h1>Alerts &amp; audio</h1><p class="lead">Control when SafeWalk warns you during a walk, and choose what the warnings sound like.</p><div id="aset" class="card"><p class="cap">Loading…</p></div><div id="asnd" class="card"></div>';
    const s = await api('GET', '/api/settings'); if (!s._ok && s.error) return ($('#aset').innerHTML = `<p class="err">${esc(s.error)}</p>`);
    SWAlerts.configure(s);
    const sl = (id, label, min, max, step, val, fmtv, hint) => `<div class="f"><label for="${id}">${label}: <b id="${id}v">${fmtv(val)}</b></label><input id="${id}" type="range" min="${min}" max="${max}" step="${step}" value="${val}" style="width:100%;accent-color:#FFD27A">${hint ? `<div class="hint">${hint}</div>` : ''}</div>`;
    const tg = (id, label, on, hint) => `<label style="display:flex;gap:10px;align-items:flex-start;margin-bottom:12px;cursor:pointer;color:var(--ink)"><input id="${id}" type="checkbox" ${on ? 'checked' : ''} style="width:20px;height:20px;accent-color:#FFD27A;margin-top:2px"><span>${label}${hint ? `<span class="hint" style="display:block">${hint}</span>` : ''}</span></label>`;
    $('#aset').innerHTML = `<h2>Route deviation</h2>
      ${sl('st', 'Warn me when I’m more than', 15, 200, 5, s.dev_threshold_m, v => v + ' m', 'away from my route. GPS accuracy is added automatically so small drifts don’t trigger it.')}
      ${sl('sc', 'Confirm after', 1, 6, 1, s.dev_confirm_fixes, v => v + ' location update' + (v > 1 ? 's' : ''), 'in a row, so one bad GPS reading never raises an alarm.')}
      ${sl('sr', 'Remind me every', 10, 300, 5, s.dev_cooldown_s, v => v + ' s', 'while I’m still off route.')}
      <h2 style="margin-top:18px">Sound &amp; delivery</h2>
      ${sl('sw', 'Warning volume', 0, 100, 5, Math.round(s.warn_volume * 100), v => v + '%')}${sl('se', 'Emergency alert volume', 0, 100, 5, Math.round(s.emergency_volume * 100), v => v + '%')}${sl('snvol', 'Navigation voice volume', 0, 100, 5, Math.round(s.nav_volume * 100), v => v + '%')}
      ${tg('snv', 'Speak turn-by-turn directions', s.nav_voice, 'You can also mute directions with the speaker button during a walk.')}
      ${tg('sv', 'Speak warnings aloud', s.voice_alerts, 'Uses your device’s text-to-speech. Hindi and Bengali voices depend on what your device has installed.')}
      ${tg('sn1', 'Show system notifications for route deviations', s.notify_deviation, 'Only while SafeWalk is open in the background of your browser.')}
      ${tg('sn2', 'Show system notifications for unsafe areas and reported hazards', s.notify_unsafe_zone)}
      <p class="hint" style="margin-bottom:10px">On-screen warnings and sounds are always on during a walk. A web page can’t run with the screen locked; background protection needs the SafeWalk Android app.</p>
      <div class="err" id="ase"></div><button class="go" id="asave">Save settings</button> <span class="cap" id="notif"></span>`;
    [['st', v => v + ' m'], ['sc', v => v + ' location update' + (v > 1 ? 's' : '')], ['sr', v => v + ' s'], ['sw', v => v + '%'], ['se', v => v + '%'], ['snvol', v => v + '%']].forEach(([id, f]) => ($('#' + id).oninput = e => ($('#' + id + 'v').textContent = f(+e.target.value))));
    const np = 'Notification' in window ? Notification.permission : 'unsupported';
    $('#notif').innerHTML = np === 'granted' ? 'Browser notifications are allowed.' : np === 'denied' ? 'Browser notifications are blocked in your browser settings.' : np === 'default' ? '<button class="sm" id="askn">Allow browser notifications</button>' : 'This browser doesn’t support notifications.';
    if ($('#askn')) $('#askn').onclick = async () => { await SWAlerts.askNotifyPermission(); alertsTab(); };
    $('#asave').onclick = async () => {
      const r = await api('PUT', '/api/settings', { dev_threshold_m: +$('#st').value, dev_confirm_fixes: +$('#sc').value, dev_cooldown_s: +$('#sr').value, warn_volume: +$('#sw').value / 100, emergency_volume: +$('#se').value / 100, nav_volume: +$('#snvol').value / 100, nav_voice: $('#snv').checked, voice_alerts: $('#sv').checked, notify_deviation: $('#sn1').checked, notify_unsafe_zone: $('#sn2').checked });
      if (!r._ok) return ($('#ase').textContent = r.error || 'Could not save.'); $('#ase').textContent = ''; SWAlerts.configure(r); toast('Settings saved.');
    };
    soundsCard();
  }
  async function soundsCard() {
    const list = await api('GET', '/api/sounds'); await SWAlerts.loadCustom();
    const rows = Array.isArray(list) ? list : [];
    $('#asnd').innerHTML = `<h2>Warning sounds</h2><p class="hint" style="margin-bottom:12px">Use the built-in sound, upload a short clip (WAV, MP3, OGG, WebM or M4A, up to 2 MB and about 15 seconds), or record your own voice, for example “Be careful, check where you are”.</p>` +
      EV.map(([ev, name, hint]) => { const r = rows.find(x => x.event === ev) || { source: 'default', label: 'Built-in sound' };
        return `<div class="item" data-ev="${ev}"><div style="flex:1;min-width:180px"><b>${name}<span class="pill ${r.source === 'custom' ? '' : 'k'}">${r.source === 'custom' ? 'Your sound' : 'Built-in'}</span></b><span class="cap">${esc(hint)}${r.source === 'custom' ? ' · ' + esc(r.label) : ''}</span><div class="cap" data-msg></div></div>
        <div class="acts"><button class="sm" data-test>Test</button><button class="sm" data-up>Upload…</button><button class="sm" data-rec>Record</button>${r.source === 'custom' ? '<button class="sm danger" data-reset>Use built-in</button>' : ''}<input type="file" accept="audio/*" data-file hidden></div></div>`; }).join('');
    const box = $('#asnd');
    const say = (el, t) => { el.closest('.item').querySelector('[data-msg]').textContent = t; };
    const send = async (ev, blob, label, el) => {
      if (blob.size > 2 * 1024 * 1024) return say(el, 'That clip is larger than 2 MB. Use a shorter one.');
      const dur = await new Promise(ok => { const a = new Audio(URL.createObjectURL(blob)); a.onloadedmetadata = () => ok(a.duration); a.onerror = () => ok(NaN); });
      if (Number.isFinite(dur) && dur > 20) return say(el, 'That clip is over 20 seconds. Use a shorter one.');
      if (Number.isNaN(dur)) return say(el, 'This browser can’t play that file. Try an MP3, WAV or OGG.');
      const fd = new FormData(); fd.append('audio', blob, label || 'sound'); fd.append('label', (label || '').slice(0, 60));
      const r = await fetch('/api/sounds/' + ev, { method: 'PUT', credentials: 'same-origin', headers: { 'X-SafeWalk': '1' }, body: fd }).then(async x => ({ ok: x.ok, d: await x.json().catch(() => ({})) }));
      if (!r.ok) return say(el, r.d.error || 'Upload failed.'); toast('Sound saved.'); soundsCard();
    };
    box.onclick = async e => {
      const b = e.target.closest('button'); const row = b && b.closest('[data-ev]'); if (!b || !row) return; const ev = row.dataset.ev;
      if (b.hasAttribute('data-test')) { const r = await SWAlerts.play(ev, { volume: Math.max(.05, SWAlerts.config()[ev === 'emergency' ? 'emergency_volume' : 'warn_volume']) }); say(b, r.source === 'custom' ? 'Played your own sound.' : r.source === 'builtin' ? 'Played the built-in sound.' : r.source === 'muted' ? 'Volume is set to 0%.' : 'Could not play sound in this browser.'); }
      else if (b.hasAttribute('data-up')) row.querySelector('[data-file]').click();
      else if (b.hasAttribute('data-reset')) { const r = await api('DELETE', '/api/sounds/' + ev); if (r._ok) { toast('Using the built-in sound.'); soundsCard(); } }
      else if (b.hasAttribute('data-rec')) {
        if (b._rec) { b._rec.stop(); return; }
        if (!navigator.mediaDevices || !window.MediaRecorder) return say(b, 'Recording isn’t supported in this browser. Upload a file instead.');
        let stream; try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (err) { return say(b, 'Microphone access was blocked. Allow it in your browser’s site settings, or upload a file.'); }
        const chunks = [], rec = new MediaRecorder(stream); b._rec = rec; let n = 10;
        const tick = setInterval(() => { n--; b.textContent = `Stop (${n}s)`; if (n <= 0) rec.stop(); }, 1000); b.textContent = 'Stop (10s)'; say(b, 'Recording… speak now. It stops automatically after 10 seconds.');
        rec.ondataavailable = x => x.data.size && chunks.push(x.data);
        rec.onstop = async () => { clearInterval(tick); stream.getTracks().forEach(t => t.stop()); b._rec = null; b.textContent = 'Record'; const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' }); if (blob.size) await send(ev, blob, 'My recording', b); };
        rec.start();
      }
    };
    box.onchange = async e => { const f = e.target.files && e.target.files[0]; if (!f) return; const row = e.target.closest('[data-ev]'); await send(row.dataset.ev, f, f.name.replace(/\.[^.]+$/, ''), e.target); e.target.value = ''; };
  }

  // ---------- journeys ----------
  async function journeysTab() {
    main.innerHTML = '<h1>Journeys</h1><p class="lead">Your recent monitored walks and any safety warnings raised during them.</p><div class="card" id="jl"><p class="cap">Loading…</p></div>';
    const rows = await api('GET', '/api/journeys'); const list = Array.isArray(rows) ? rows : [];
    $('#jl').innerHTML = list.length ? list.map(j => `<div class="item" data-j="${j.id}" style="align-items:flex-start"><div style="flex:1;min-width:200px"><b>${esc(j.origin || 'Start')} → ${esc(j.destination || 'Destination')}<span class="pill ${j.status === 'completed' ? '' : j.status === 'sos' ? 'bad' : 'k'}">${esc(j.status)}</span>${j.mode === 'simulated' ? '<span class="pill k">demo</span>' : ''}</b>
      <span class="cap">${new Date(j.started_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} · ${j.route_meters != null ? (j.route_meters / 1000).toFixed(1) + ' km · ' : ''}${j.route_safety != null ? 'safety ' + j.route_safety + ' · ' : ''}${j.deviations} route deviation${j.deviations === 1 ? '' : 's'}, ${j.events} warning${j.events === 1 ? '' : 's'}</span><div data-slot></div></div>${j.events ? '<div class="acts"><button class="sm" data-open>Details</button></div>' : ''}</div>`).join('') : '<p class="cap">No walks yet. Start a walk from the map and it will appear here.</p>';
    main.onclick = async e => {
      const b = e.target.closest('[data-open]'); if (!b) return; const row = b.closest('[data-j]'), slot = row.querySelector('[data-slot]');
      if (slot.innerHTML) { slot.innerHTML = ''; return; }
      const d = await api('GET', '/api/journeys/' + row.dataset.j);
      slot.innerHTML = '<div style="margin-top:8px">' + (d.event_list || []).map(x => `<div class="cap" style="margin:3px 0">${new Date(x.at).toLocaleTimeString([], { timeStyle: 'short' })} · <b style="color:var(--ink)">${esc({ deviation: 'Left route', unsafe: 'Low-safety area', hazard: 'Reported hazard', gps_weak: 'Weak GPS' }[x.kind] || x.kind)}</b>${x.distance_m != null ? ` · ${Math.round(x.distance_m)} m off` : ''}${x.response ? ` · you said it was ${esc(x.response)}` : ''}</div>`).join('') + '</div>';
    };
  }


  // ---------- hands-free SOS (codeword listening) ----------
  async function handsfreeTab() {
    main.onclick = null; const cw = A.codeword, s = await api('GET', '/api/settings'), SR = SWCodeword.SR;
    if (!cw) { main.innerHTML = '<h1>Hands-free SOS</h1><p class="lead">Set an emergency codeword first (Codeword tab).</p>'; return; }
    main.innerHTML = `<h1>Hands-free SOS</h1><p class="lead">Say your codeword during a walk to start SOS without touching your phone.</p>
      <div class="card"><h2>Codeword listening</h2>
      <div class="note2" style="border:1px solid var(--line);border-radius:12px;padding:10px 12px;margin-bottom:12px;font-size:13px;color:var(--mute)"><b style="color:var(--ink)">Please read:</b> listening happens only during an active walk, only if you turn it on here, and a “Listening for your codeword” badge with an Off button is always visible. Audio is handled by your browser’s speech service (Chrome and Edge may use a cloud service), never uploaded to SafeWalk. It works only while this page stays open and the screen is on; with the phone locked it needs the SafeWalk Android app.${SR ? '' : ' <b style="color:#ff8fa8">This browser does not support speech recognition. Use Chrome or Edge.</b>'}</div>
      <label style="display:flex;gap:10px;align-items:flex-start;margin-bottom:12px;cursor:pointer;color:var(--ink)"><input id="hc" type="checkbox" ${cw.listening_consent ? 'checked' : ''} style="width:20px;height:20px;accent-color:#FFD27A"><span>I agree to let SafeWalk listen for my codeword during walks</span></label>
      <label style="display:flex;gap:10px;align-items:flex-start;margin-bottom:12px;cursor:pointer;color:var(--ink)"><input id="he" type="checkbox" ${cw.enabled ? 'checked' : ''} style="width:20px;height:20px;accent-color:#FFD27A"><span>Codeword is enabled</span></label>
      <div class="f"><label for="hm">When the codeword is heard</label><select id="hm"><option value="confirm" ${cw.trigger_mode !== 'immediate' ? 'selected' : ''}>Start a countdown I can cancel (recommended)</option><option value="immediate" ${cw.trigger_mode === 'immediate' ? 'selected' : ''}>Send SOS immediately</option></select></div>
      <div class="f"><label for="hs">Cancel countdown: <b id="hsv">${s.sos_cancel_seconds} s</b></label><input id="hs" type="range" min="0" max="30" step="1" value="${s.sos_cancel_seconds}" style="width:100%;accent-color:#FFD27A"><div class="hint">0 sends straight away. Applies to the codeword, the assistant and the SOS flow.</div></div>
      <div class="err" id="he2"></div><button class="go" id="hsave">Save</button></div>
      <div class="card"><h2>Test detection (sends nothing)</h2><p class="hint" style="margin-bottom:10px">Say your codeword near the kind of noise you expect (street, traffic, a crowd). It shows what the microphone heard and whether it would have triggered SOS.</p>
      <button id="htest" ${SR ? '' : 'disabled'}>🎙 Test my codeword</button><div id="hres" style="margin-top:10px"></div></div>`;
    $('#hs').oninput = e => ($('#hsv').textContent = e.target.value + ' s');
    $('#hsave').onclick = async () => {
      const a = await api('PUT', '/api/codeword', { enabled: $('#he').checked, listening_consent: $('#hc').checked, trigger_mode: $('#hm').value }), b = await api('PUT', '/api/settings', { sos_cancel_seconds: +$('#hs').value });
      if (!a._ok || !b._ok) return ($('#he2').textContent = a.error || b.error || 'Could not save.'); A.codeword = a; $('#he2').textContent = ''; toast('Saved.');
    };
    $('#htest').onclick = () => {
      const rec = new SR(); rec.lang = 'en-IN'; rec.maxAlternatives = 3; rec.interimResults = false; $('#hres').textContent = 'Listening… say your codeword.';
      rec.onresult = e => { const alts = Array.from(e.results[0]).map(x => ({ transcript: x.transcript, confidence: x.confidence })), h = SWVoice.codewordHit(alts, cw.phrase, cw.variants);
        $('#hres').innerHTML = `Heard: <b>${esc(alts[0].transcript)}</b> (confidence ${Math.round((alts[0].confidence || 0) * 100)}%)<br>${h.hit ? '<span class="ok">✔ This would trigger SOS.</span>' : '<span class="err" style="display:inline">✘ This would not trigger SOS.</span> Try again, or re-record the codeword to teach it your voice.'}`; };
      rec.onerror = e => ($('#hres').textContent = e.error === 'not-allowed' ? 'Microphone is blocked in your browser settings.' : 'Nothing heard. Try again.');
      try { rec.start(); } catch (e) { /* busy */ }
    };
  }

  // ---------- SOS history ----------
  async function sosHistTab() {
    main.innerHTML = '<h1>SOS history</h1><p class="lead">Every alert you started, and what really happened to it.</p><div class="card" id="shl"><p class="cap">Loading…</p></div>';
    const rows = await api('GET', '/api/sos/history'), list = Array.isArray(rows) ? rows : [];
    const ST = { dev_sent: ['SMS sent from your phone', ''], dev_fail: ['Your phone could not send the SMS', 'bad'], delivered: ['SMS delivered', ''], opened: ['SMS app opened (you pressed send)', 'k'], queued: ['Queued on your phone', 'k'], sent: ['Sent to contacts', ''], demo: ['Not sent automatically (no SMS service on the server)', 'k'], failed: ['SMS service rejected it', 'bad'] }, SRC = { button: 'SOS button', codeword: 'Codeword', assistant: 'Voice assistant', location: 'Location share' };
    const q = window.SWOffline ? SWOffline.list() : [];
    const qh = q.length ? `<div class="card"><h2>On this device</h2>${q.map(x => `<div class="item" data-q="${x.id}"><div><b>${esc(SRC[x.payload.kind] || 'SOS')} <span class="pill ${x.status === 'sent' ? '' : x.status === 'failed' ? 'bad' : 'k'}">${esc(SWOffline.LABEL[x.status] || x.status)}</span></b><span class="cap">${new Date(x.created).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</span></div><div class="acts">${x.status !== 'sent' ? '<button class="sm" data-retry>Retry now</button>' : ''}<button class="sm" data-dismiss>Dismiss</button></div></div>`).join('')}</div>` : '';
    main.insertAdjacentHTML('beforeend', qh);
    main.onclick = e => { const it = e.target.closest('[data-q]'); if (!it) return; if (e.target.closest('[data-retry]')) SWOffline.retryNow(it.dataset.q); if (e.target.closest('[data-dismiss]')) SWOffline.dismiss(it.dataset.q); setTimeout(sosHistTab, 600); };
    $('#shl').innerHTML = list.length ? list.map(r => `<div class="item"><div><b>${esc(SRC[r.source] || r.source)} <span class="pill ${ST[r.status] ? ST[r.status][1] : 'k'}">${esc(ST[r.status] ? ST[r.status][0] : r.status)}</span></b><span class="cap">${new Date(r.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} · ${r.sent} of ${r.recipients} contact${r.recipients === 1 ? '' : 's'}${r.lat != null ? ` · <a href="https://maps.google.com/?q=${r.lat},${r.lon}" target="_blank" rel="noopener noreferrer" style="color:var(--gold)">location</a>` : ' · no location'}</span></div></div>`).join('') : '<p class="cap">No alerts yet.</p>';
  }

  // ---------- codeword ----------
  function codeword() {
    const c = A.codeword, SR = SWCodeword.SR; let draft = null, rec = null, live = false;
    main.onclick = null;
    main.innerHTML = `<h1>Emergency codeword</h1><p class="lead">Only the text of your codeword is stored. No recordings are kept or uploaded by SafeWalk.</p>
    <div class="card"><h2>Current codeword</h2>${c ? `<div class="cwphrase">${esc(c.phrase)}</div><p class="cap">${c.samples} spoken recording${c.samples === 1 ? '' : 's'}${c.variants.length ? ' · also recognised as ' + c.variants.map(esc).join(', ') : ''}</p>` : '<p class="cap">No codeword set.</p>'}</div>
    <div class="card"><h2>Change or re-record</h2><p class="hint" style="margin-bottom:10px">Recording uses your browser’s speech recognition; in Chrome and Edge that may be processed on the browser maker’s servers. Microphone permission is requested by the browser only when you tap the button.</p>
    <div class="rec">${SR ? '<button class="mic" id="mic" aria-label="Record codeword"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>' : '<p class="cap">Voice recording isn’t supported in this browser. Type the codeword instead.</p>'}<div><div id="st" style="font-weight:600">${SR ? 'Tap and say the new codeword' : ''}</div><div class="cap" id="hd" aria-live="polite"></div></div></div>
    <div class="g2"><div><label for="lg">Recognition language</label><select id="lg"><option value="en-IN">English (India)</option><option value="en-US">English (US)</option><option value="hi-IN">हिन्दी</option><option value="bn-IN">বাংলা</option></select></div><div><label for="ty">Or type it</label><input id="ty" type="text" maxlength="40" autocomplete="off"></div></div>
    <div id="dr" style="margin:12px 0"></div><div class="err" id="ce"></div><button class="go" id="csave" disabled>Save codeword</button></div>`;
    const drawDraft = () => { $('#dr').innerHTML = draft ? `<div class="cwphrase">${esc(draft.phrase)}</div><p class="cap">${draft.samples} of 3 recordings${draft.variants.length ? ' · variants: ' + draft.variants.map(esc).join(', ') : ''}. Record it again to improve recognition.</p>` : ''; $('#csave').disabled = !draft; };
    const setDraft = (p, n) => { const x = SWCodeword.norm(p); if (x.length < 2 || x.split(' ').length > 4) { $('#ce').textContent = 'Codeword must be 2–40 characters and at most 4 words.'; return; } $('#ce').textContent = ''; draft = { phrase: x, variants: [], samples: n }; drawDraft(); };
    $('#ty').onkeydown = e => { if (e.key === 'Enter') { setDraft($('#ty').value, 0); } };
    $('#ty').onchange = () => $('#ty').value && setDraft($('#ty').value, 0);
    if (SR) $('#mic').onclick = () => {
      if (live) { try { rec.stop(); } catch (e) { /* stopped */ } return; }
      rec = new SR(); rec.lang = $('#lg').value; rec.maxAlternatives = 5; rec.interimResults = false;
      rec.onstart = () => { live = true; $('#mic').classList.add('live'); $('#hd').textContent = 'Listening…'; };
      rec.onend = () => { live = false; $('#mic').classList.remove('live'); };
      rec.onerror = ev => { $('#hd').textContent = ev.error === 'not-allowed' ? 'Microphone access is blocked in your browser settings. Type the codeword instead.' : ev.error === 'no-speech' ? 'Nothing heard. Try again.' : 'Recording failed. Try again or type it.'; };
      rec.onresult = ev => {
        const heard = Array.from(ev.results[0]).map(a => a.transcript.trim()).filter(Boolean); if (!heard.length) return; $('#hd').textContent = `Heard: “${heard[0]}”`;
        if (!draft) return setDraft(heard[0], 1);
        const m = SWCodeword.match(draft.phrase, draft.variants, heard);
        if (m.ok) { draft.samples = Math.min(20, draft.samples + 1); const top = SWCodeword.norm(heard[0]); if (top !== draft.phrase && !draft.variants.includes(top) && draft.variants.length < 8) draft.variants.push(top); drawDraft(); }
        else $('#hd').textContent = `Heard “${heard[0]}”, which doesn’t match “${draft.phrase}”. Try again, or type a new codeword.`;
      };
      try { rec.start(); } catch (e) { /* already running */ }
    };
    $('#csave').onclick = async () => { const r = await api('PUT', '/api/codeword', draft); if (!r._ok) return ($('#ce').textContent = r.error); A.codeword = r; toast('Codeword saved.'); codeword(); };
  }

  // ---------- privacy ----------
  function privacy() {
    main.onclick = null;
    main.innerHTML = `<h1>Privacy &amp; account</h1><p class="lead">What SafeWalk keeps, and how to leave.</p>
    <div class="card"><h2>What is stored</h2><p class="cap">Your name, email, phone, a salted password hash, your emergency contacts, saved places and the text of your codeword. SafeWalk never stores audio. Safety scores are estimates, not guarantees.</p></div>
    <div class="card"><h2>Sign out</h2><button class="go" id="lo">Sign out of this device</button></div>
    <div class="card"><h2>Delete account</h2><p class="cap" style="margin-bottom:10px">Permanently deletes your profile, contacts, places and codeword. This cannot be undone.</p><div class="f"><label for="dp">Confirm with your password</label><input id="dp" type="password" autocomplete="current-password"></div><div class="err" id="de"></div><button class="danger" id="del">Delete my account</button></div>`;
    $('#lo').onclick = async () => { await api('POST', '/api/auth/logout'); if (window.SWOffline) await SWOffline.clear(); location.replace('/login'); };
    $('#del').onclick = async () => { if (!confirm('Delete your SafeWalk account and all its data?')) return; const r = await api('DELETE', '/api/account', { password: $('#dp').value }); if (!r._ok) return ($('#de').textContent = r.error); if (window.SWOffline) await SWOffline.clear(); location.replace('/login'); };
  }
  load();
})();
