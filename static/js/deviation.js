/* Route-deviation + unsafe-area detection. Pure logic (no DOM), so it can be unit-tested in Node and reused on Android.
   Handles GPS noise with: accuracy filtering, accuracy-aware thresholds, N consecutive confirming fixes, hysteresis on the way
   back, cooldowns on repeated alerts and an "I meant to leave the route" acknowledgement.

   const m = SWDeviation.create(routePoints, {thresholdM, confirmFixes, cooldownS, profile, hazards});
   const out = m.update({lat, lon, accuracy, t});   // t = ms timestamp
   out.events -> [{type:'deviation'|'deviation_worse'|'deviation_repeat'|'back_on_route'|'unsafe_ahead'|'unsafe_now'|'hazard_ahead'|'gps_weak', ...}]  */
(function (root) {
  const RAD = Math.PI / 180;

  // distance from point p to segment a-b in metres (local flat-earth maths: accurate to centimetres below ~1 km)
  function toSeg(p, a, b) {
    const kx = 111320 * Math.cos(p[0] * RAD), ky = 110540;
    const ax = (a[1] - p[1]) * kx, ay = (a[0] - p[0]) * ky, bx = (b[1] - p[1]) * kx, by = (b[0] - p[0]) * ky;
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2));
    return { d: Math.hypot(ax + t * dx, ay + t * dy), t };
  }
  function hav(a, b) {
    const x = Math.sin((b[0] - a[0]) * RAD / 2) ** 2 + Math.cos(a[0] * RAD) * Math.cos(b[0] * RAD) * Math.sin((b[1] - a[1]) * RAD / 2) ** 2;
    return 12742000 * Math.asin(Math.sqrt(x));
  }

  function create(route, cfg = {}) {
    const C = Object.assign({ thresholdM: 40, confirmFixes: 3, cooldownS: 60, maxAccuracyM: 50, clearFactor: .6, lowScore: 40, aheadM: 150,
      hazardAheadM: 200, hazardNearM: 60, suppressS: 300, weakGpsS: 45, worseByM: 60, profile: [], hazards: [] }, cfg);
    let pts = route, cum, segs;
    function prep() { cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + hav(pts[i - 1], pts[i])); segs = pts.length - 1; }
    prep();
    const st = { mode: 'on', off: 0, back: 0, lastAlertT: 0, lastAlertD: 0, along: 0, idx: 0, suppressUntil: 0, lastGoodT: null, weakWarned: false,
      warnedLow: new Set(), warnedNow: new Set(), warnedHazard: new Set(), inLowStretch: false, lastD: 0 };

    // nearest point on the route, preferring continuity with previous progress so out-and-back routes don't confuse us
    function locate(p) {
      const scan = (from, to) => { let best = null; for (let i = Math.max(0, from); i <= Math.min(segs - 1, to); i++) { const r = toSeg(p, pts[i], pts[i + 1]); if (!best || r.d < best.d) best = { d: r.d, i, t: r.t }; } return best; };
      let best = scan(st.idx - 4, st.idx + 60);
      if (!best || best.d > C.thresholdM * 2) { const g = scan(0, segs - 1); if (g && (!best || g.d < best.d - 5)) best = g; }
      if (!best) return { d: Infinity, along: 0, i: 0 };
      const segLen = cum[best.i + 1] - cum[best.i];
      return { d: best.d, i: best.i, along: cum[best.i] + best.t * segLen };
    }

    function lookahead(events, along) {
      const pr = C.profile;
      if (pr.length) {
        const low = i => pr[i] && pr[i][1] < C.lowScore;
        let cur = Math.min(Math.max(st.idx, 0), pr.length - 1);
        if (low(cur) && !st.inLowStretch && !st.warnedNow.has(cur)) { st.inLowStretch = true; st.warnedNow.add(cur); events.push({ type: 'unsafe_now', score: pr[cur][1] }); }
        else if (!low(cur)) st.inLowStretch = false;
        if (!low(cur)) for (let i = cur + 1; i < pr.length && cum[i] - along <= C.aheadM; i++) {
          if (low(i) && !low(i - 1)) { if (!st.warnedLow.has(i)) { st.warnedLow.add(i); events.push({ type: 'unsafe_ahead', meters: Math.max(0, Math.round(cum[i] - along)), score: pr[i][1] }); } break; }
        }
      }
      for (const h of C.hazards) {
        if (st.warnedHazard.has(h.id)) continue;
        let best = null; for (let i = 0; i < segs; i++) { const r = toSeg([h.lat, h.lon], pts[i], pts[i + 1]); if (!best || r.d < best.d) best = { d: r.d, a: cum[i] + r.t * (cum[i + 1] - cum[i]) }; }
        if (best && best.d <= C.hazardNearM && best.a > along - 15 && best.a - along <= C.hazardAheadM) { st.warnedHazard.add(h.id); events.push({ type: 'hazard_ahead', meters: Math.max(0, Math.round(best.a - along)), hazard: h }); }
      }
    }

    function update(fix) {
      const events = [], t = fix.t == null ? Date.now() : fix.t, acc = fix.accuracy == null ? 10 : fix.accuracy;
      if (acc > C.maxAccuracyM) {                       // a poor fix says nothing reliable about where the user is
        if (st.lastGoodT != null && !st.weakWarned && t - st.lastGoodT > C.weakGpsS * 1000) { st.weakWarned = true; events.push({ type: 'gps_weak' }); }
        return { events, ignored: 'poor_accuracy', state: st.mode, distance: st.lastD, progress: st.along, remaining: cum[cum.length - 1] - st.along };
      }
      st.lastGoodT = t; st.weakWarned = false;
      const loc = locate([fix.lat, fix.lon]), d = loc.d, limit = C.thresholdM + Math.min(acc, 30);
      st.lastD = d;
      if (d <= limit) { st.idx = loc.i; st.along = loc.along; }
      if (t < st.suppressUntil) { /* user said it was intentional: no deviation alerts for now */ }
      else if (st.mode === 'on') {
        st.off = d > limit ? st.off + 1 : 0;
        if (st.off >= C.confirmFixes) { st.mode = 'off'; st.back = 0; st.lastAlertT = t; st.lastAlertD = d; events.push({ type: 'deviation', distance: Math.round(d) }); }
      } else {
        const clear = d < C.thresholdM * C.clearFactor;   // hysteresis: must be clearly back, not just inside the limit
        st.back = clear ? st.back + 1 : 0;
        if (st.back >= C.confirmFixes) { st.mode = 'on'; st.off = 0; events.push({ type: 'back_on_route' }); }
        else if (d > st.lastAlertD + C.worseByM && t - st.lastAlertT >= C.cooldownS * 500) { st.lastAlertT = t; st.lastAlertD = d; events.push({ type: 'deviation_worse', distance: Math.round(d) }); }
        else if (d > limit && t - st.lastAlertT >= C.cooldownS * 1000) { st.lastAlertT = t; st.lastAlertD = Math.max(st.lastAlertD, d); events.push({ type: 'deviation_repeat', distance: Math.round(d) }); }
      }
      if (st.mode === 'on' && d <= limit) lookahead(events, loc.along);
      return { events, state: st.mode, distance: d, progress: st.along, remaining: cum[cum.length - 1] - st.along };
    }
    return {
      update,
      acknowledge(kind, t) { if (kind === 'intentional') { st.suppressUntil = (t == null ? Date.now() : t) + C.suppressS * 1000; st.mode = 'on'; st.off = 0; } },
      setRoute(newPts, profile) { pts = newPts; if (profile) C.profile = profile; prep(); Object.assign(st, { mode: 'on', off: 0, back: 0, idx: 0, along: 0, suppressUntil: 0, inLowStretch: false }); st.warnedLow.clear(); st.warnedNow.clear(); },
      setConfig(o) { Object.assign(C, o); }, config: () => C, state: () => ({ ...st, warnedLow: undefined, warnedNow: undefined, warnedHazard: undefined }),
    };
  }
  const api = { create, toSeg, hav };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SWDeviation = api;
})(typeof window !== 'undefined' ? window : globalThis);
