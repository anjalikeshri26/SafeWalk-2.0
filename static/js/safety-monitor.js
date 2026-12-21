/* Live safety monitoring during a walk: route-deviation detection, unsafe-area / reported-hazard warnings, alerts (sound, voice,
   banner, notification), "find a safer route from here", journey history, and a demo "simulate wrong turn" control.
   Loaded after index.js; wraps walk / tick / endWalk the same way the Guardian code does, so nothing existing is replaced. */
(() => {
  if (typeof walk !== 'function' || typeof SWDeviation === 'undefined' || typeof SWAlerts === 'undefined') return;
  const A = SWAlerts, S = { mon: null, watch: null, jid: null, last: null, simOff: 0, simTarget: 0, eventIds: {}, wake: null, acct: null, sim: false, hooks: {} };
  window.SWSafety = S;
  const hdr = { 'Content-Type': 'application/json', 'X-SafeWalk': '1' };
  const api = (m, u, b) => fetch(u, { method: m, credentials: 'same-origin', headers: hdr, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ ok: r.ok, d: await r.json().catch(() => ({})) })).catch(() => ({ ok: false, d: {} }));
  const msg = () => { A.setLang(lang); return A.m(); };

  async function account() {
    if (S.acct !== null) return S.acct;
    if (window.SW_ACCOUNT) return (S.acct = window.SW_ACCOUNT);
    try { const d = await fetch('/api/auth/me', { credentials: 'same-origin' }).then(r => r.json()); S.acct = d.user ? d : false; } catch (e) { S.acct = false; }
    return S.acct;
  }
  async function loadSettings() {
    if (!(await account())) return null;
    const r = await api('GET', '/api/settings'); if (!r.ok) return null;
    A.configure(r.d); A.loadCustom();
    if (S.mon) S.mon.setConfig({ thresholdM: r.d.dev_threshold_m, confirmFixes: r.d.dev_confirm_fixes, cooldownS: r.d.dev_cooldown_s });
    return r.d;
  }
  loadSettings();   // page load: so the emergency sound on the SOS buttons also uses the user's own audio

  // ---------- journey history (signed-in users) ----------
  async function startJourney() {
    if (!(await account()) || !pts[0] || !pts[1]) return;
    const step = Math.max(1, Math.ceil(SP.pts.length / 400));
    const r = await api('POST', '/api/journeys', { mode: S.sim ? 'simulated' : 'gps', origin: { lat: pts[0].lat, lon: pts[0].lng, label: $('#from').value }, destination: { lat: pts[1].lat, lon: pts[1].lng, label: $('#to').value },
      route: SP.pts.filter((_, i) => i % step === 0), route_meters: Wk.r.meters, route_safety: Wk.r.safety });
    if (r.ok) S.jid = r.d.id;
  }
  async function record(kind, text, distance) {
    if (!S.jid || !S.last) return null;
    const r = await api('POST', `/api/journeys/${S.jid}/events`, { kind, lat: S.last.lat, lon: S.last.lon, distance_m: distance, message: text });
    return r.ok ? r.d.id : null;
  }
  async function loadHazards() {
    try {
      const lats = SP.pts.map(p => p[0]), lons = SP.pts.map(p => p[1]), pad = .002;
      const s = Math.min(...lats) - pad, n = Math.max(...lats) + pad, w = Math.min(...lons) - pad, e = Math.max(...lons) + pad;
      const r = await fetch(`/api/reports/map?south=${s}&west=${w}&north=${n}&east=${e}`, { credentials: 'same-origin' }).then(x => (x.ok ? x.json() : null));
      if (r && S.mon) S.mon.setConfig({ hazards: r.reports.filter(x => x.status === 'verified').map(x => ({ id: x.id, lat: x.lat, lon: x.lon, label: x.category_label })) });
    } catch (e) { /* alerts for reported hazards are skipped when offline */ }
  }

  // ---------- alert actions ----------
  async function recalc() {
    const f = S.last, M = msg();
    if (!f || !pts[1] || !Wk) return;
    A.hideBanner();
    if (Wk.t) { clearInterval(Wk.t); Wk.t = null; }                       // pause the simulated walker while the route is rebuilt
    S.simOff = S.simTarget = 0; syncSimButton();
    await setPoint(0, L.latLng(f.lat, f.lon), t('myloc'));
    if (!Wk) return;
    if (routes) {                                                          // plan() has already replaced routes / SP with the new route
      const r = routes.safe, sum = r.steps.reduce((a, x) => a + x.m, 0) || 1; let acc = 0;
      Wk.r = r; Wk.ends = r.steps.map(x => (acc += x.m / sum * SP.total)); Wk.m = 0;
      S.mon.setRoute(SP.pts, r.profile); loadHazards();
      tick(0); map.setView(SP.pts[0], 18); if (S.hooks.route) S.hooks.route(); toast(t('newroute') || 'New route from your position.');
    }
    if (Wk.sim) Wk.t = setInterval(() => tick(Wk.m + 6), 120);
  }
  function intentional(eid) {
    S.mon.acknowledge('intentional'); toast(msg().paused);
    if (S.jid && eid) api('POST', `/api/journeys/${S.jid}/events/${eid}/response`, { response: 'intentional' });
  }

  async function handle(ev) {
    const M = msg(), cfg = A.config(), f = S.last, sys = (k, title, body) => (k === 'unsafe' ? cfg.notify_unsafe_zone : cfg.notify_deviation) && A.notify(title, body);
    if (ev.type === 'deviation' || ev.type === 'deviation_repeat' || ev.type === 'deviation_worse') {
      const first = ev.type === 'deviation', head = first ? M.dev : ev.type === 'deviation_repeat' ? M.devAgain : M.devWorse;
      const eidP = first ? record('deviation', A.MSG.en.dev + ` (${ev.distance} m from route)`, ev.distance) : null;
      A.showBanner({ kind: 'danger', title: head, detail: `${M.devDist(ev.distance)} ${first ? M.outside : ''}`.trim(), buttons: [
        { label: M.recalc, primary: true, onClick: recalc }, { label: M.intentional, onClick: async () => intentional(await eidP) }, { label: M.dismiss }] });
      A.play('deviation'); A.speak(`${head} ${M.devDist(ev.distance)}`); A.vibrate([300, 150, 300, 150, 300]); sys('deviation', 'SafeWalk', head);
    } else if (ev.type === 'back_on_route') {
      A.hideBanner(); toast(M.back); A.speak(M.back);
    } else if (ev.type === 'unsafe_ahead') {
      A.showBanner({ kind: 'warn', title: M.unsafeAhead(ev.meters), buttons: [{ label: M.ok, primary: true }], autoHideMs: 9000 });
      A.play('unsafe_zone'); A.speak(M.unsafeAhead(ev.meters)); A.vibrate([200, 100, 200]); sys('unsafe', 'SafeWalk', M.unsafeAhead(ev.meters)); record('unsafe', A.MSG.en.unsafeAhead(ev.meters));
    } else if (ev.type === 'unsafe_now') {
      A.showBanner({ kind: 'warn', title: M.unsafeNow, buttons: [{ label: M.ok, primary: true }], autoHideMs: 7000 }); A.speak(M.unsafeNow); A.vibrate(150);
    } else if (ev.type === 'hazard_ahead') {
      const text = M.hazard(ev.hazard.label, ev.meters);
      A.showBanner({ kind: 'warn', title: text, buttons: [{ label: M.ok, primary: true }], autoHideMs: 9000 });
      A.play('unsafe_zone'); A.speak(text); A.vibrate([200, 100, 200]); sys('unsafe', 'SafeWalk', text); record('hazard', A.MSG.en.hazard(ev.hazard.label, ev.meters));
    } else if (ev.type === 'gps_weak') {
      toast(M.gps); record('gps_weak', A.MSG.en.gps);
    }
  }
  function onFix(fix) {
    if (!S.mon || !Wk) return;
    S.last = fix;
    const out = S.mon.update(fix); S.progress = out.progress; S.state = out.state;
    out.events.forEach(handle); if (S.hooks.update) S.hooks.update(out, fix);
  }

  // ---------- real GPS ----------
  function startWatch() {
    if (!navigator.geolocation) return;
    S.watch = navigator.geolocation.watchPosition(p => onFix({ lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy, t: p.timestamp || Date.now() }), () => { /* index.js already reports blocked location */ }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
  }
  async function wakeLock() { try { if ('wakeLock' in navigator && !S.wake) { S.wake = await navigator.wakeLock.request('screen'); S.wake.addEventListener('release', () => (S.wake = null)); } } catch (e) { /* not available or denied */ } }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Wk) wakeLock(); });

  // ---------- simulated walk (demo + testing): the walker's marker drifts off the route on demand ----------
  function simFix() {
    S.simOff += Math.sign(S.simTarget - S.simOff) * Math.min(6, Math.abs(S.simTarget - S.simOff));
    const here = locate(SP, Wk.m), a = SP.pts[here.seg], b = SP.pts[Math.min(here.seg + 1, SP.pts.length - 1)];
    const kx = 111320 * Math.cos(here.p[0] * Math.PI / 180), dx = (b[1] - a[1]) * kx, dy = (b[0] - a[0]) * 110540, len = Math.hypot(dx, dy) || 1;
    const lat = here.p[0] + (dx / len) * S.simOff / 110540, lon = here.p[1] + (-dy / len) * S.simOff / kx;   // offset to the left of the walking direction
    if (S.simOff > 0.5) wm.setLatLng([lat, lon]);
    onFix({ lat, lon, accuracy: 8, t: Date.now() });
  }
  function syncSimButton() { const b = document.getElementById('wdev'); if (b) b.textContent = S.simTarget > 0 ? 'Return to route' : 'Simulate wrong turn'; }
  { const row = document.createElement('div'); row.className = 'row'; row.id = 'wsimrow'; row.innerHTML = '<button id="wdev" type="button">Simulate wrong turn</button><span class="cap">Demo: walks you off the planned route</span>'; document.getElementById('walk').appendChild(row);
    document.getElementById('wdev').onclick = () => { S.simTarget = S.simTarget > 0 ? 0 : 120; syncSimButton(); }; }

  // ---------- hook into the existing walk lifecycle ----------
  const _walk = walk;
  walk = function (sim) {
    const had = !!Wk; _walk(sim);
    if (!Wk || had) return;
    S.sim = !!sim; S.simOff = S.simTarget = 0; S.last = null; S.jid = null; syncSimButton();
    document.getElementById('walk').classList.toggle('sim', !!sim);
    A.setLang(lang); A.unlock();
    S.mon = SWDeviation.create(SP.pts, { profile: Wk.r.profile });
    loadSettings(); loadHazards(); startJourney(); wakeLock(); if (S.hooks.start) S.hooks.start();
    if (!sim) {
      startWatch();
      A.askNotifyPermission().then(p => { if (p === 'granted') toast('Alerts on. For warnings with the screen locked, use the SafeWalk Android app.'); });
    }
  };
  const _tick = tick;
  tick = function (m) { _tick(m); if (Wk && Wk.sim && S.mon && wm) simFix(); };
  const _end = endWalk;
  endWalk = function () {
    if (Wk && S.mon) {
      const arrived = SP && Wk.m >= SP.total - 8;
      if (S.watch != null) navigator.geolocation.clearWatch(S.watch);
      S.watch = null; A.hideBanner(); A.stopSound(); if (S.hooks.end) S.hooks.end();
      if (S.wake) { try { S.wake.release(); } catch (e) { /* ignore */ } S.wake = null; }
      if (S.jid) api('POST', `/api/journeys/${S.jid}/end`, { status: arrived ? 'completed' : 'cancelled' });
      S.mon = null; S.jid = null; document.getElementById('walk').classList.remove('sim');
    }
    _end();
  };

  // the emergency sound plays when an alert to contacts is sent
  ['sosall', 'smsb', 'wab'].forEach(id => { const el = document.getElementById(id); if (el) el.addEventListener('click', () => A.play('emergency')); });
  Object.assign(S, { handle, onFix, recalc, intentional });
})();
