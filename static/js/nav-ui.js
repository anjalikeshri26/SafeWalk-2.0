/* On-screen turn-by-turn navigation during a walk: instruction card (arrow, distance to turn, ETA, remaining distance, safety score,
   voice mute), spoken guidance, nearest hospital, hospital/police-ahead notices, a Directions pop-up with every step, and one-tap
   saved-place chips. Loaded after safety-monitor.js and hooks into its lifecycle (start / update / route / end). */
(() => {
  if (typeof SWNav === 'undefined' || !window.SWSafety || typeof SWNearby === 'undefined') return;
  const S = SWSafety, A = SWAlerts, N = SWNav, main = document.querySelector('main');
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const W = () => N.W[lang] || N.W.en;
  const NEAR = { en: { hospital: m => `A hospital is available nearby, about ${m} metres ahead.`, police: m => `A police station is nearby, about ${m} metres ahead.` },
    hi: { hospital: m => `पास में अस्पताल है, लगभग ${m} मीटर आगे।`, police: m => `पास में पुलिस स्टेशन है, लगभग ${m} मीटर आगे।` },
    bn: { hospital: m => `কাছেই হাসপাতাল আছে, প্রায় ${m} মিটার সামনে।`, police: m => `কাছেই থানা আছে, প্রায় ${m} মিটার সামনে।` } };
  const ARROW = '<path d="M12 3l7 8h-5v10h-4V11H5z" fill="currentColor"/>', FLAG = '<path d="M6 3v18" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><path d="M6 4h12l-3 4.5 3 4.5H6z" fill="currentColor"/>';
  const icon = s => (s.type === 'arrive' ? `<svg viewBox="0 0 24 24" aria-hidden="true">${FLAG}</svg>` : `<svg viewBox="0 0 24 24" aria-hidden="true" style="transform:rotate(${s.angle || 0}deg)">${ARROW}</svg>`);
  const streetBit = s => (s.street && lang === 'en' ? ` onto ${s.street}` : '');
  const text = s => (s.type === 'arrive' ? W().arrive : N.label(lang, s) + streetBit(s));
  let nav = null, card = null, mk = null, hosp = null, hospAt = null; const said = new Set();

  // ---------- instruction card ----------
  function mount() {
    if (card) return; card = document.createElement('div'); card.id = 'navcard'; card.setAttribute('aria-live', 'off');
    card.innerHTML = '<div class="nv-main"><div class="nv-ic" id="nvic"></div><div class="nv-tx"><div class="nv-t" id="nvt"></div><div class="nv-s" id="nvs"></div></div><div class="nv-bt"><button type="button" id="nvmute"></button><button type="button" id="nvdir">Directions</button></div></div><div class="nv-meta" id="nvm"></div><button type="button" class="nv-help" id="nvh">Find nearby help</button>';
    document.getElementById('walk').insertBefore(card, document.getElementById('wnow'));
    card.querySelector('#nvmute').onclick = toggleMute; card.querySelector('#nvdir').onclick = () => openDirections(nav, true); card.querySelector('#nvh').onclick = () => SWNearby.open('hospital');
    syncMute();
  }
  function unmount() { if (card) { card.remove(); card = null; } if (mk) { mk.remove(); mk = null; } closeDirections(); nav = null; try { speechSynthesis.cancel(); } catch (e) { /* none */ } }
  const syncMute = () => { const b = document.getElementById('nvmute'); if (!b) return; const on = A.config().nav_voice !== false; b.textContent = on ? '🔊' : '🔇'; b.setAttribute('aria-pressed', String(!on)); b.setAttribute('aria-label', on ? 'Mute voice directions' : 'Unmute voice directions'); b.title = b.getAttribute('aria-label'); };
  async function toggleMute() {
    const on = A.config().nav_voice === false; A.configure({ nav_voice: on }); syncMute(); try { localStorage.setItem('sw-navvoice', on ? '1' : '0'); } catch (e) { /* ignore */ }
    if (!on) { try { speechSynthesis.cancel(); } catch (e) { /* none */ } }
    if (S.acct || window.SW_ACCOUNT) fetch('/api/settings', { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-SafeWalk': '1' }, body: JSON.stringify({ nav_voice: on }) }).catch(() => {});
    toast(on ? 'Voice directions on.' : 'Voice directions muted.');
  }
  try { const v = localStorage.getItem('sw-navvoice'); if (v !== null) A.configure({ nav_voice: v === '1' }); } catch (e) { /* ignore */ }

  function render(out) {
    if (!nav || !card) return; const off = out.state === 'off', u = nav.update(out.progress), s = u.step;
    card.classList.toggle('off', off);
    document.getElementById('nvic').innerHTML = off ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l10 18H2z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><path d="M12 10v5M12 18v.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>' : icon(s);
    document.getElementById('nvt').textContent = off ? 'You are off your route' : text(s);
    const then = u.next && u.next.type === 'turn' && u.next.atM - s.atM <= 150 && s.type !== 'arrive' ? ` · then ${N.label(lang, u.next).toLowerCase()}` : '';
    document.getElementById('nvs').textContent = off ? 'Return to the route, or use “Find a safer route from here”.' : (s.type === 'arrive' ? `${N.distText(u.distance)} to go` : `in ${N.distText(u.distance)}${then}`);
    const eta = new Date(Date.now() + u.etaSec * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    document.getElementById('nvm').innerHTML = `Arrive <b>${esc(eta)}</b> · <b>${N.distText(u.remaining)}</b> left · Safety <b>${Wk && Wk.r ? Wk.r.safety : '–'}</b>`;
    if (!off) { if (!mk) mk = L.circleMarker(s.type === 'arrive' ? [s.lat, s.lon] : [s.lat, s.lon], { radius: 9, color: '#FFD27A', weight: 3, fillOpacity: .15 }).addTo(map); mk.setLatLng([s.lat, s.lon]); }
  }
  function speakNext(out) {
    if (out.state !== 'on') return;
    const a = nav.announcements(out.progress);
    if (a) return A.speak(N.say(lang, a), { nav: true });
    for (const r of RS) {                                   // hospital / police station close to the route ahead (from the map data)
      if (r.type !== 'hospital' && r.type !== 'police') continue; const d = r.m - out.progress, key = r.type + Math.round(r.m / 25);
      if (d > 20 && d <= 300 && !said.has(key)) { said.add(key); const m = Math.round(d / 50) * 50 || 50, msg = (NEAR[lang] || NEAR.en)[r.type](m); toast(msg); return A.speak(msg, { nav: true }); }
    }
  }
  async function refreshHospital(p) {
    hospAt = { lat: p.lat, lon: p.lon }; const r = await SWNearby.find('hospital', { pos: p, radius: 3000, limit: 1 });
    hosp = r.ok && r.results[0] ? r.results[0] : null; const b = document.getElementById('nvh');
    if (b) b.textContent = hosp ? `🏥 Nearest hospital: ${hosp.name} · ${N.distText(hosp.distance_m)}` : 'Find nearby help';
  }
  const mkNav = () => N.create(SP.pts, { steps: Wk.r.steps, speed: Wk.r.meters / (Math.max(1, Wk.r.minutes) * 60) });
  S.hooks.start = () => {
    nav = mkNav(); said.clear(); mount(); render({ progress: 0, state: 'on' }); A.speak(W().start, { nav: true });
    SWNearby.position().then(p => refreshHospital(p));
  };
  S.hooks.route = () => { nav = mkNav(); said.clear(); render({ progress: 0, state: 'on' }); };
  S.hooks.end = unmount;
  S.hooks.update = (out, fix) => {
    if (!nav) return; render(out); speakNext(out);
    if (hospAt && fix && N.hav([hospAt.lat, hospAt.lon], [fix.lat, fix.lon]) > 500) refreshHospital({ lat: fix.lat, lon: fix.lon });
  };

  // ---------- directions pop-up ----------
  let dir = null;
  function closeDirections() { if (dir) { dir.remove(); dir = null; } }
  function openDirections(n, walking) {
    if (!n) return; closeDirections(); const r = walking && Wk ? Wk.r : routes && routes.safe;
    dir = document.createElement('div'); dir.className = 'sheet on'; dir.id = 'dirsheet'; dir.setAttribute('role', 'dialog'); dir.setAttribute('aria-labelledby', 'dst');
    dir.innerHTML = `<div class="hd"><div><h3 id="dst">Directions</h3><div class="cap">${r ? `${N.distText(r.meters)} · about ${r.minutes} min · safety ${r.safety}` : ''}</div></div><button type="button" id="dx">Close</button></div>
      ${n.steps.map((s, i) => `<div class="st" data-i="${i}" tabindex="0" role="button">${icon(s)}<div>${esc(s.type === 'depart' ? (s.street ? `Start on ${s.street}` : W().head) : text(s))}</div><div class="d">${s.legM ? N.distText(s.legM) : ''}</div></div>`).join('')}
      ${walking ? '' : '<div class="acts" style="margin-top:10px"><button type="button" class="go" id="dgo">Start walking</button></div>'}`;
    main.appendChild(dir); dir.querySelector('#dx').onclick = closeDirections;
    const go = dir.querySelector('#dgo'); if (go) go.onclick = () => { closeDirections(); walk(false); };
    const pick = el => { const s = n.steps[+el.dataset.i]; map.setView([s.lat, s.lon], 18); };
    dir.addEventListener('click', e => { const el = e.target.closest('.st'); if (el) pick(el); });
    dir.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('st')) { e.preventDefault(); pick(e.target); } });
    dir.querySelector('#dx').focus();
  }
  const dirbtn = document.getElementById('dirbtn');
  dirbtn.onclick = () => { if (routes && routes.safe && typeof SP !== 'undefined' && SP) openDirections(N.create(SP.pts, { steps: routes.safe.steps }), false); };
  setInterval(() => dirbtn.classList.toggle('on', !!(routes && routes.safe && !Wk)), 800);

  // ---------- one-tap saved places ----------
  const quick = document.getElementById('quick'), ICON = { home: '🏠', office: '🏢', college: '🎓', hostel: '🛏️', favourite: '⭐', custom: '📍' };
  async function loadQuick() {
    let list = null; try { const r = await fetch('/api/locations', { credentials: 'same-origin' }); if (r.ok) list = await r.json(); } catch (e) { /* offline */ }
    if (!Array.isArray(list)) { quick.innerHTML = ''; return; }
    if (!list.length) { quick.innerHTML = '<span class="hint">Save Home and Office for one-tap routes: <a href="/account#places">add places</a></span>'; return; }
    list.sort((a, b) => (b.is_default - a.is_default) || (a.id - b.id));
    quick.innerHTML = list.map(l => `<button type="button" class="${l.is_default ? 'def' : ''}" data-id="${l.id}" title="Route to ${esc(l.label)}">${ICON[l.kind] || '📍'} ${esc(l.label)}${l.is_default ? ' ★' : ''}</button>`).join('');
    quick.onclick = async e => { const b = e.target.closest('button[data-id]'); if (!b) return; const l = list.find(x => x.id === +b.dataset.id); b.disabled = true; try { await SWNearby.goTo(l.lat, l.lon, l.label); } finally { b.disabled = false; } };
  }
  loadQuick(); document.addEventListener('visibilitychange', () => { if (!document.hidden && !Wk) loadQuick(); });
  Object.assign(window.SWNavUI = {}, { openDirections, loadQuick });
})();
