/* Place picker: search (Nominatim via /api/geocode), "use my location", and optional click-on-map (Leaflet).
   SWPlacePicker.mount(container, {onChange, value, mapHeight}) -> {get(), set(place), clear()}  place = {lat, lon, name} */
const SWPlacePicker = (() => {
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const getJSON = u => fetch(u, { credentials: 'same-origin' }).then(r => r.json());
  let uid = 0;
  function mount(box, opts = {}) {
    const id = 'pp' + (++uid);
    box.classList.add('pp');
    box.innerHTML = `<div class="pp-row"><input id="${id}q" type="search" autocomplete="off" placeholder="${esc(opts.placeholder || 'Search for a place')}" aria-label="${esc(opts.label || 'Search for a place')}">
      <button type="button" class="btn ghost" data-gps>Use my location</button><button type="button" class="btn ghost" data-map aria-expanded="false">Pick on map</button></div>
      <ul class="pp-sug" role="listbox" hidden></ul><div class="pp-map" hidden></div><p class="pp-chosen" aria-live="polite"></p>`;
    const q = box.querySelector('input'), ul = box.querySelector('.pp-sug'), mapEl = box.querySelector('.pp-map'), chosen = box.querySelector('.pp-chosen');
    let place = null, items = [], tm, map = null, marker = null;
    const show = () => { chosen.textContent = place ? `Selected: ${place.name || place.lat.toFixed(5) + ', ' + place.lon.toFixed(5)}` : ''; };
    const set = (p, quiet) => {
      place = p; show();
      if (p && map) { marker ? marker.setLatLng([p.lat, p.lon]) : (marker = L.marker([p.lat, p.lon]).addTo(map)); map.setView([p.lat, p.lon], Math.max(map.getZoom(), 16)); }
      if (!quiet && opts.onChange) opts.onChange(place);
    };
    const reverse = async (lat, lon) => { try { const r = await getJSON(`/api/reverse?lat=${lat}&lon=${lon}`); return r.name || ''; } catch (e) { return ''; } };
    q.addEventListener('input', () => {
      clearTimeout(tm); const v = q.value.trim(); if (v.length < 3) { ul.hidden = true; return; }
      tm = setTimeout(async () => {
        try {
          const r = await getJSON('/api/geocode?q=' + encodeURIComponent(v)); if (!Array.isArray(r)) return;
          items = r; ul.innerHTML = r.length ? r.map((x, i) => `<li role="option" data-k="${i}">${esc(x.name)}</li>`).join('') : '<li class="none">No places found. Try a more specific name.</li>'; ul.hidden = false;
        } catch (e) { ul.innerHTML = '<li class="none">Search is unavailable right now.</li>'; ul.hidden = false; }
      }, 500);
    });
    ul.addEventListener('mousedown', e => {
      const li = e.target.closest('li[data-k]'); if (!li) return; e.preventDefault();
      const x = items[+li.dataset.k]; ul.hidden = true; q.value = x.name.split(', ').slice(0, 3).join(', ');
      set({ lat: x.lat, lon: x.lon, name: x.name.split(', ').slice(0, 3).join(', ') });
    });
    q.addEventListener('blur', () => setTimeout(() => (ul.hidden = true), 150));
    box.querySelector('[data-gps]').onclick = () => {
      if (!navigator.geolocation) return alert('Location is not available in this browser.');
      navigator.geolocation.getCurrentPosition(async p => {
        const lat = p.coords.latitude, lon = p.coords.longitude, name = (await reverse(lat, lon)) || 'My current location';
        q.value = name; set({ lat, lon, name });
      }, () => alert('Location is blocked or unavailable. Search for the place or pick it on the map instead.'), { enableHighAccuracy: true, timeout: 12000 });
    };
    box.querySelector('[data-map]').onclick = ev => {
      const b = ev.currentTarget, open = mapEl.hidden; mapEl.hidden = !open; b.setAttribute('aria-expanded', open);
      if (!open || typeof L === 'undefined') return;
      mapEl.style.height = (opts.mapHeight || 240) + 'px';
      if (!map) {
        const c = place ? [place.lat, place.lon] : [22.5535, 88.3525];
        map = L.map(mapEl).setView(c, place ? 16 : 13);
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors' }).addTo(map);
        map.on('click', async e => { const name = (await reverse(e.latlng.lat, e.latlng.lng)) || `Pin (${e.latlng.lat.toFixed(4)}, ${e.latlng.lng.toFixed(4)})`; q.value = name; set({ lat: e.latlng.lat, lon: e.latlng.lng, name }); });
        if (place) marker = L.marker([place.lat, place.lon]).addTo(map);
      }
      setTimeout(() => map.invalidateSize(), 50);
    };
    if (opts.value) { q.value = opts.value.name || ''; set(opts.value, true); }
    return { get: () => place, set: p => { q.value = p ? p.name || '' : ''; set(p, true); }, clear: () => { q.value = ''; set(null, true); } };
  }
  return { mount };
})();
