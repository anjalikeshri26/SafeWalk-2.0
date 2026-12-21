/* Detailed report form, shared by the map page (new report) and the account page (new / edit). Needs placepicker.js.
   SWReportForm.render(box, {report, lat, lon, address, onDone(report), onCancel()})  */
const SWReportForm = (() => {
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const H = { 'X-SafeWalk': '1' };
  let META = null;
  async function meta() { if (!META) META = await fetch('/api/reports/categories').then(r => r.json()); return META; }
  const req = (method, url, body) => fetch(url, { method, credentials: 'same-origin', headers: body && !(body instanceof FormData) ? { ...H, 'Content-Type': 'application/json' } : H, body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined })
    .then(async r => { let d = {}; try { d = await r.json(); } catch (e) { /* not json */ } d._status = r.status; d._ok = r.ok; return d; })
    .catch(() => ({ error: 'Cannot reach SafeWalk. Check your connection.', _ok: false, _status: 0 }));
  const localNow = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
  const toLocalInput = iso => { const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };

  // Re-encode the photo as a JPEG (max 1280 px). This drops EXIF/GPS data and keeps uploads small. The server strips metadata again.
  async function compress(file) {
    const bmp = await createImageBitmap(file).catch(() => null);
    if (!bmp) throw new Error('That file could not be read as an image.');
    const k = Math.min(1, 1280 / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return new Promise((ok, no) => c.toBlob(b => (b ? ok(b) : no(new Error('Could not process the photo.'))), 'image/jpeg', .82));
  }

  async function render(box, opts = {}) {
    const m = await meta(), r = opts.report, uid = 'rf' + Math.random().toString(36).slice(2, 7);
    box.innerHTML = `<form class="rf" novalidate>
      <div><label for="${uid}c">What are you reporting?</label><select id="${uid}c">${m.categories.map(c => `<option value="${c.key}" ${r && r.category === c.key ? 'selected' : ''}>${c.glyph} ${esc(c.label)}</option>`).join('')}</select><div class="rf-err" data-e="category"></div></div>
      <div><label for="${uid}t">Short title</label><input id="${uid}t" type="text" maxlength="80" value="${esc(r ? r.title : '')}" placeholder="e.g. Streetlight out near the temple gate"><div class="rf-err" data-e="title"></div></div>
      <div><label for="${uid}d">What did you see?</label><textarea id="${uid}d" maxlength="1000" placeholder="Describe what happened or what the problem is. Stick to what you observed.">${esc(r ? r.description : '')}</textarea><div class="hint"><span data-count>0</span>/1000 · Don’t include names or phone numbers of individuals.</div><div class="rf-err" data-e="description"></div></div>
      <div><div class="lbl" id="${uid}s">How serious is it?</div><div class="sev" role="radiogroup" aria-labelledby="${uid}s">${['low', 'medium', 'high'].map(s => `<label><input type="radio" name="${uid}sev" value="${s}" ${(r ? r.severity : 'medium') === s ? 'checked' : ''}>${s[0].toUpperCase() + s.slice(1)}</label>`).join('')}</div><div class="rf-err" data-e="severity"></div></div>
      <div><label for="${uid}w">When did it happen?</label><input id="${uid}w" type="datetime-local" max="${localNow()}" value="${r ? toLocalInput(r.occurred_at) : localNow()}"><div class="rf-err" data-e="occurred_at"></div></div>
      <div><div class="lbl">Exact location</div><div data-pp></div><div class="rf-err" data-e="location"></div></div>
      <div><label for="${uid}e">Supporting link <span class="hint">(optional, e.g. a news item or complaint reference)</span></label><input id="${uid}e" type="url" inputmode="url" value="${esc(r ? r.evidence_url : '')}" placeholder="https://"><div class="rf-err" data-e="evidence_url"></div></div>
      <div><label for="${uid}p">Photo <span class="hint">(optional, JPEG)</span></label><div class="photo"><input id="${uid}p" type="file" accept="image/*">${r && r.has_photo ? `<img src="/api/reports/${r.id}/photo?${Date.now()}" alt="Current photo">` : ''}<img data-prev alt="" hidden></div><div class="hint">Photos are resized and stripped of location/device data. Don’t photograph people’s faces.</div><div class="rf-err" data-e="photo"></div></div>
      <div class="rf-note">${esc(m.disclaimer)} New reports are reviewed before they appear on the map for others and before they affect route scores. Misleading reports can be removed.</div>
      <div class="rf-err" data-e="form" role="alert"></div><div data-dup></div>
      <div class="acts"><button type="submit" class="go">${r ? 'Save changes' : 'Submit report'}</button>${opts.onCancel ? '<button type="button" data-cancel>Cancel</button>' : ''}</div></form>`;
    const f = box.querySelector('form'), $ = s => f.querySelector(s), setErr = (k, msg) => { const e = f.querySelector(`[data-e="${k}"]`); if (e) e.textContent = msg || ''; };
    const picker = SWPlacePicker.mount($('[data-pp]'), { label: 'Search for the location', placeholder: 'Search, use my location, or pick on the map', mapHeight: 220,
      value: (r || opts.lat != null) ? { lat: r ? r.lat : opts.lat, lon: r ? r.lon : opts.lon, name: r ? (r.address || 'Reported location') : (opts.address || `Pin (${(+opts.lat).toFixed(4)}, ${(+opts.lon).toFixed(4)})`) } : null });
    const ta = $(`#${uid}d`), cnt = $('[data-count]'); const upd = () => (cnt.textContent = ta.value.length); ta.addEventListener('input', upd); upd();
    let blob = null;
    $(`#${uid}p`).onchange = async ev => {
      setErr('photo', ''); blob = null; $('[data-prev]').hidden = true;
      const file = ev.target.files[0]; if (!file) return;
      if (!file.type.startsWith('image/')) return setErr('photo', 'Choose an image file.');
      try { blob = await compress(file); const p = $('[data-prev]'); p.src = URL.createObjectURL(blob); p.hidden = false; } catch (e) { setErr('photo', e.message); }
    };
    if (opts.onCancel) $('[data-cancel]').onclick = opts.onCancel;
    f.onsubmit = async ev => {
      ev.preventDefault(); f.querySelectorAll('.rf-err').forEach(e => (e.textContent = '')); $('[data-dup]').innerHTML = '';
      const place = picker.get(), when = $(`#${uid}w`).value;
      const body = { category: $(`#${uid}c`).value, title: $(`#${uid}t`).value, description: ta.value, severity: (f.querySelector(`input[name="${uid}sev"]:checked`) || {}).value,
        evidence_url: $(`#${uid}e`).value.trim(), occurred_at: when ? new Date(when).toISOString() : '' };
      if (place) Object.assign(body, { lat: place.lat, lon: place.lon, address: place.name });
      else return setErr('location', 'Choose the exact location by searching, using your location or picking it on the map.');
      const btn = $('button.go'); btn.disabled = true; const label = btn.textContent; btn.textContent = 'Saving…';
      let res = await req(r ? 'PUT' : 'POST', r ? '/api/reports/' + r.id : '/api/reports', body);
      if (res._ok && blob) {
        const fd = new FormData(); fd.append('photo', blob, 'photo.jpg');
        const pr = await req('POST', `/api/reports/${res.id}/photo`, fd);
        if (!pr._ok) { setErr('photo', (pr.error || 'Photo upload failed') + ' The report itself was saved.'); }
        else res = pr;
      }
      btn.disabled = false; btn.textContent = label;
      if (res._ok) return opts.onDone && opts.onDone(res);
      if (res.fields) Object.entries(res.fields).forEach(([k, v]) => setErr(k, v));
      if (res.duplicate) $('[data-dup]').innerHTML = `<div class="dup">${esc(res.error)} ${opts.onDuplicate ? '<button type="button" data-view>View that report</button>' : ''}</div>`;
      else if (!res.fields) setErr('form', res.error || 'Could not save the report.');
      else setErr('form', res.error);
      const v = $('[data-view]'); if (v) v.onclick = () => opts.onDuplicate(res.existing_id);
    };
  }
  return { render, esc, req };
})();
