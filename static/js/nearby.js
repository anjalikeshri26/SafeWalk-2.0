/* Nearby help: hospitals, police, pharmacies, clinics (real map data via /api/nearby), a results sheet with Navigate / Call / Show,
   and the SOS-dialog shortcuts. Also exposes goTo() so other features (saved places, voice assistant) can start a route.
   Phone numbers and addresses are shown only when the map data contains them. */
const SWNearby = (() => {
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const TYPES = [['hospital', 'Hospitals'], ['police', 'Police'], ['pharmacy', 'Pharmacies'], ['clinic', 'Clinics']];
  const main = document.querySelector('main'), layer = L.layerGroup().addTo(map);
  let sheet = null, cur = 'hospital', seq = 0;

  function gps() { return new Promise(ok => { if (!navigator.geolocation) return ok(null); navigator.geolocation.getCurrentPosition(p => ok({ lat: p.coords.latitude, lon: p.coords.longitude }), () => ok(null), { enableHighAccuracy: true, timeout: 8000, maximumAge: 15000 }); }); }
  async function position() {
    if (window.SWSafety && SWSafety.last && typeof Wk !== 'undefined' && Wk) return { lat: SWSafety.last.lat, lon: SWSafety.last.lon, approx: false };
    const g = await gps(); if (g) return { ...g, approx: false };
    const c = map.getCenter(); return { lat: c.lat, lon: c.lng, approx: true };
  }
  async function find(type, o = {}) {
    const p = o.pos || await position(), aid = typeof area !== 'undefined' && area && area.id ? `&aid=${encodeURIComponent(area.id)}` : '';
    try {
      const r = await fetch(`/api/nearby?lat=${p.lat}&lon=${p.lon}&type=${type}&radius=${o.radius || 3000}&limit=${o.limit || 8}${aid}`);
      const d = await r.json().catch(() => ({}));
      if (r.status === 503 && d.error === 'offline') throw new Error('offline');         // the service worker's answer when there is no connection
      if (r.ok) { try { localStorage.setItem('sw-last-nearby-' + type, JSON.stringify({ at: Date.now(), results: (d.results || []).slice(0, 5), pos: p })); } catch (e) { /* storage full */ } }
      return r.ok ? { ok: true, pos: p, results: d.results || [], note: d.note || '', source: d.source } : { ok: false, pos: p, error: d.error || 'Could not look up nearby places.' };
    } catch (e) {
      let c = null; try { c = JSON.parse(localStorage.getItem('sw-last-nearby-' + type)); } catch (x) { /* none */ }
      if (c && c.results && c.results.length) return { ok: true, pos: p, results: c.results.map(x => ({ ...x, distance_m: Math.round(SWNav.hav([p.lat, p.lon], [x.lat, x.lon])) })).sort((a, b) => a.distance_m - b.distance_m), note: `Offline: showing your last saved search from ${new Date(c.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}. Distances are measured from where you are now.`, source: 'device_cache' };
      return { ok: false, pos: p, error: 'No connection. If this is an emergency, call 112.' };
    }
  }

  async function goTo(lat, lon, name, o = {}) {
    if (typeof Wk !== 'undefined' && Wk) { if (!confirm(`Stop your current walk and navigate to ${name}?`)) return false; endWalk(); }
    if (!pts[0]) {
      const g = await gps();
      if (g) await setPoint(0, L.latLng(g.lat, g.lon), t('myloc')); else { toast('Allow location, or tap your start point on the map, then try again.'); }
    }
    await setPoint(1, L.latLng(lat, lon), name);
    if (o.autostart && routes && !Wk) walk(false);
    return !!routes;
  }

  function ensureSheet() {
    if (sheet) return sheet;
    sheet = document.createElement('div'); sheet.className = 'sheet'; sheet.id = 'helpsheet'; sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-labelledby', 'hst');
    main.appendChild(sheet); return sheet;
  }
  const close = () => { if (sheet) sheet.classList.remove('on'); layer.clearLayers(); seq++; };
  async function open(type) {
    cur = type; const mine = ++seq, sh = ensureSheet(); sh.classList.add('on'); const name = (TYPES.find(x => x[0] === type) || [0, type])[1];
    sh.innerHTML = `<div class="hd"><div><h3 id="hst">Nearest ${esc(name.toLowerCase())}</h3><div class="cap" id="hsc">Finding your location…</div></div><button id="hsx" type="button">Close</button></div>
      <div class="tabs" role="tablist">${TYPES.map(([k, n]) => `<button type="button" data-k="${k}" class="${k === type ? 'on' : ''}">${n}</button>`).join('')}</div><div id="hsl"></div>
      <div class="cap">Source: OpenStreetMap. Details can be incomplete or out of date. <a href="tel:112" style="color:var(--gold,#FFD27A)">Call 112</a> in an emergency.</div>`;
    sh.querySelector('#hsx').onclick = close;
    sh.querySelector('.tabs').onclick = e => { const b = e.target.closest('button[data-k]'); if (b) open(b.dataset.k); };
    const r = await find(type), box = sh.querySelector('#hsl'); if (mine !== seq) return;
    const cap = sh.querySelector('#hsc');
    if (!r.ok) { cap.textContent = ''; box.innerHTML = `<div class="it"><b>${esc(r.error)}</b><div class="acts"><a class="call go" href="tel:112">Call 112</a><button type="button" id="hsretry">Try again</button></div></div>`; box.querySelector('#hsretry').onclick = () => open(type); return; }
    cap.textContent = (r.pos.approx ? 'Location unavailable, showing results near the map centre. ' : 'Near your current location. ') + (r.note || '');
    layer.clearLayers();
    if (!r.results.length) { box.innerHTML = `<div class="it"><b>No ${esc(name.toLowerCase())} found within 3 km in the map data.</b><div class="cap">Try another type, or call 112.</div></div>`; return; }
    box.innerHTML = r.results.map((x, i) => `<div class="it" data-i="${i}"><b>${esc(x.name)}</b><div class="cap">${esc(x.kind_label)} · ${SWNav.distText(x.distance_m)} away${x.has_emergency ? ' · emergency department listed' : ''}</div>${x.address ? `<div class="cap">${esc(x.address)}</div>` : ''}
      <div class="acts"><button type="button" class="go" data-nav>Navigate</button>${x.phone ? `<a class="call" href="tel:${esc(x.phone.replace(/[^\d+]/g, ''))}">Call ${esc(x.phone)}</a>` : ''}<button type="button" data-show>Show on map</button></div></div>`).join('');
    r.results.forEach(x => L.marker([x.lat, x.lon], { title: x.name }).addTo(layer));
    box.onclick = async e => {
      const it = e.target.closest('[data-i]'); if (!it) return; const x = r.results[+it.dataset.i];
      if (e.target.closest('[data-show]')) { map.setView([x.lat, x.lon], 17); sh.classList.remove('on'); }
      else if (e.target.closest('[data-nav]')) { sh.classList.remove('on'); layer.clearLayers(); const ok = await goTo(x.lat, x.lon, x.name, { autostart: true }); if (ok === false) toast('Could not plan a walking route there. Call 112 if you need help now.'); }
    };
  }

  // shortcuts inside the existing SOS dialog
  const h = document.querySelector('#sosm h3[data-i="alertc"]');
  if (h) {
    const wrap = document.createElement('div');
    wrap.innerHTML = '<h3>Find help nearby</h3><div class="three" id="nbbtns"><a href="#" data-nb="hospital">Hospital</a><a href="#" data-nb="police">Police station</a><a href="#" data-nb="pharmacy">Pharmacy</a></div>';
    h.parentNode.insertBefore(wrap, h);
    wrap.addEventListener('click', e => { const b = e.target.closest('[data-nb]'); if (!b) return; e.preventDefault(); document.getElementById('sosm').classList.remove('on'); open(b.dataset.nb); });
  }
  return { find, open, close, goTo, position, gps };
})();
