/* Turn-by-turn navigation engine. Pure logic (no DOM): turns are computed from the route GEOMETRY (heading changes between legs),
   never guessed from street names. Street names are only attached to a turn when the route data says which street it leads onto.
     const nav = SWNav.create(routePoints, {steps, speed});
     nav.steps                      -> [{type:'depart'|'turn'|'arrive', turn, angle, atM, lat, lon, street, legM}]
     nav.update(progressM)          -> {step, next, distance, remaining, etaSec, arrived}
     nav.announcements(progressM)   -> at most one NEW spoken instruction {kind, step, meters}; SWNav.say(lang, ann) makes the sentence */
(function (root) {
  const RAD = Math.PI / 180;
  const hav = (a, b) => { const x = Math.sin((b[0] - a[0]) * RAD / 2) ** 2 + Math.cos(a[0] * RAD) * Math.cos(b[0] * RAD) * Math.sin((b[1] - a[1]) * RAD / 2) ** 2; return 12742000 * Math.asin(Math.sqrt(x)); };
  const bearing = (a, b) => { const dl = (b[1] - a[1]) * RAD, y = Math.sin(dl) * Math.cos(b[0] * RAD), x = Math.cos(a[0] * RAD) * Math.sin(b[0] * RAD) - Math.sin(a[0] * RAD) * Math.cos(b[0] * RAD) * Math.cos(dl); return (Math.atan2(y, x) / RAD + 360) % 360; };
  const norm = d => { d = (((d + 180) % 360) + 360) % 360 - 180; return d === -180 ? 180 : d; };   // (-180, 180]; positive = clockwise = right

  function distToSeg(p, a, b) {                                   // metres from p to segment a-b (local flat-earth maths)
    const kx = 111320 * Math.cos(p[0] * RAD), ky = 110540, ax = (a[1] - p[1]) * kx, ay = (a[0] - p[0]) * ky, bx = (b[1] - p[1]) * kx, by = (b[0] - p[0]) * ky;
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy, t = l2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2));
    return Math.hypot(ax + t * dx, ay + t * dy);
  }
  function simplify(pts, tol) {                                    // Douglas-Peucker: removes surveying noise so only real corners remain
    const keep = new Array(pts.length).fill(false); keep[0] = keep[pts.length - 1] = true;
    const stack = [[0, pts.length - 1]];
    while (stack.length) {
      const [s, e] = stack.pop(); let md = 0, mi = -1;
      for (let i = s + 1; i < e; i++) { const d = distToSeg(pts[i], pts[s], pts[e]); if (d > md) { md = d; mi = i; } }
      if (mi >= 0 && md > tol) { keep[mi] = true; stack.push([s, mi], [mi, e]); }
    }
    return pts.filter((_, i) => keep[i]);
  }
  const classify = a => { const m = Math.abs(a), side = a < 0 ? 'left' : 'right'; return m >= 165 ? 'uturn' : m >= 125 ? 'sharp_' + side : m >= 60 ? side : 'slight_' + side; };
  const ANGLE = { slight_left: -45, left: -90, sharp_left: -135, uturn: 180, slight_right: 45, right: 90, sharp_right: 135 };

  function maneuvers(route, steps) {
    const p = [route[0]]; for (let i = 1; i < route.length; i++) if (hav(p[p.length - 1], route[i]) >= 1.5) p.push(route[i]);   // drop duplicate points
    if (p.length < 2) return [{ type: 'depart', atM: 0, lat: route[0][0], lon: route[0][1], legM: 0 }, { type: 'arrive', atM: 0, lat: route[0][0], lon: route[0][1], legM: 0 }];
    const v = simplify(p, 3), cum = [0]; for (let i = 1; i < v.length; i++) cum.push(cum[i - 1] + hav(v[i - 1], v[i]));
    const total = cum[cum.length - 1], cand = [];
    for (let i = 1; i < v.length - 1; i++) { const d = norm(bearing(v[i], v[i + 1]) - bearing(v[i - 1], v[i])); if (Math.abs(d) >= 8) cand.push({ i, d, at: cum[i] }); }
    const clusters = [];                                             // vertices within 30 m are one manoeuvre (a curve, or a zig-zag that cancels out)
    for (const c of cand) { const L = clusters[clusters.length - 1]; if (L && c.at - L.items[L.items.length - 1].at <= 30) L.items.push(c); else clusters.push({ items: [c] }); }
    const sSum = steps && steps.length ? steps.reduce((a, s) => a + s.m, 0) : 0, k = sSum && total ? sSum / total : 1, starts = []; let acc = 0;
    (steps || []).forEach(s => { starts.push({ at: acc / k, name: s.name }); acc += s.m; });
    const streetAt = m => { let n = null; for (const s of starts) if (s.at <= m + 8) n = s.name; return n && !/^unnamed/i.test(n) ? n : null; };
    const out = [{ type: 'depart', atM: 0, lat: v[0][0], lon: v[0][1], street: streetAt(0) }];
    for (const L of clusters) {
      const sum = norm(L.items.reduce((a, x) => a + x.d, 0)); if (Math.abs(sum) < 25) continue;
      const big = L.items.reduce((a, x) => (Math.abs(x.d) > Math.abs(a.d) ? x : a)), turn = classify(sum);
      out.push({ type: 'turn', turn, angle: ANGLE[turn], delta: Math.round(sum), atM: big.at, lat: v[big.i][0], lon: v[big.i][1], street: streetAt(big.at) });
    }
    out.push({ type: 'arrive', atM: total, lat: v[v.length - 1][0], lon: v[v.length - 1][1], street: null });
    out.forEach((s, i) => { s.legM = i < out.length - 1 ? out[i + 1].atM - s.atM : 0; });
    return out;
  }

  const roundDist = d => (d < 20 ? Math.max(5, Math.round(d / 5) * 5) : d <= 100 ? Math.round(d / 10) * 10 : d <= 300 ? Math.round(d / 50) * 50 : Math.round(d / 100) * 100);
  const distText = m => (m < 1000 ? `${Math.max(0, Math.round(m / (m < 100 ? 5 : 10)) * (m < 100 ? 5 : 10))} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`);

  function create(route, opts = {}) {
    const steps = maneuvers(route, opts.steps), total = steps[steps.length - 1].atM, speed = opts.speed || 1.33, spoken = new Set();
    const nextIdx = p => { for (let i = 1; i < steps.length; i++) if (steps[i].atM - p > 3 || i === steps.length - 1) return i; return steps.length - 1; };
    function update(p) {
      p = Math.max(0, Math.min(total, p)); const i = nextIdx(p), s = steps[i], remaining = Math.max(0, total - p);
      return { index: i, step: s, next: steps[i + 1] || null, distance: Math.max(0, s.atM - p), remaining, etaSec: remaining / speed, arrived: remaining <= 20 };
    }
    function announcements(p) {
      const u = update(p), s = u.step, i = u.index, prev = steps[i - 1], leg = s.atM - prev.atM, D = u.distance, due = [];
      if (s.type === 'arrive') {
        if (D <= 25) due.push({ key: 'arrived', kind: 'arrived', pri: 5 });
        else if (D <= 100 && leg >= 130) due.push({ key: 'as' + i, kind: 'arrive_soon', meters: roundDist(D), pri: 3 });
        else if (leg >= 200) due.push({ key: 'c' + i, kind: 'continue', meters: roundDist(D), pri: 1 });
      } else {
        const then = steps[i + 1] && steps[i + 1].type === 'turn' && steps[i + 1].atM - s.atM <= 80 ? steps[i + 1] : null;
        if (D <= 30) due.push({ key: 'n' + i, kind: 'now', step: s, then, pri: 5 });
        else if (D <= 100 && leg >= 130) due.push({ key: 'm' + i, kind: 'in', step: s, meters: roundDist(D), pri: 4 });
        else if (D <= 200 && leg >= 260) due.push({ key: 'f' + i, kind: 'in', step: s, meters: 200, pri: 3 });
        else if (leg >= 200) due.push({ key: 'c' + i, kind: 'continue', meters: roundDist(D), step: s, pri: 1 });
      }
      const fresh = due.filter(d => !spoken.has(d.key)); if (!fresh.length) return null;
      due.forEach(d => spoken.add(d.key));
      // marking every due key as spoken but only returning the most urgent one stops a fast jump from reading out stale instructions
      return fresh.sort((a, b) => b.pri - a.pri)[0];
    }
    return { steps, total, speed, update, announcements, reset() { spoken.clear(); } };
  }

  // ---------- wording (English, Hindi, Bengali) ----------
  const W = {
    en: { turn: { left: 'turn left', right: 'turn right', slight_left: 'turn slightly left', slight_right: 'turn slightly right', sharp_left: 'turn sharp left', sharp_right: 'turn sharp right', uturn: 'make a U-turn' },
      onto: s => (s ? ` onto ${s}` : ''), in: (d, t, s) => `In ${d} metres, ${t}${s}.`, now: (t, s) => `${cap(t)}${s} now.`, then: t => ` Then ${t}.`, cont: d => `Continue straight for ${d} metres.`,
      arriveSoon: d => `Your destination is in ${d} metres.`, arrived: 'You have arrived at your destination.', head: 'Head straight', arrive: 'Arrive at your destination', start: 'Starting navigation.' },
    hi: { turn: { left: 'बाएँ मुड़ें', right: 'दाएँ मुड़ें', slight_left: 'थोड़ा बाएँ मुड़ें', slight_right: 'थोड़ा दाएँ मुड़ें', sharp_left: 'तेज़ बाएँ मुड़ें', sharp_right: 'तेज़ दाएँ मुड़ें', uturn: 'यू-टर्न लें' },
      onto: () => '', in: (d, t) => `${d} मीटर बाद, ${t}।`, now: t => `अभी ${t}।`, then: t => ` फिर ${t}।`, cont: d => `${d} मीटर तक सीधे चलते रहें।`,
      arriveSoon: d => `आपकी मंज़िल ${d} मीटर आगे है।`, arrived: 'आप अपनी मंज़िल पर पहुँच गए हैं।', head: 'सीधे चलें', arrive: 'मंज़िल पर पहुँचें', start: 'नेविगेशन शुरू हो रहा है।' },
    bn: { turn: { left: 'বাঁয়ে ঘুরুন', right: 'ডানে ঘুরুন', slight_left: 'সামান্য বাঁয়ে ঘুরুন', slight_right: 'সামান্য ডানে ঘুরুন', sharp_left: 'তীব্র বাঁয়ে ঘুরুন', sharp_right: 'তীব্র ডানে ঘুরুন', uturn: 'ইউ-টার্ন নিন' },
      onto: () => '', in: (d, t) => `${d} মিটার পরে, ${t}।`, now: t => `এখন ${t}।`, then: t => ` তারপর ${t}।`, cont: d => `${d} মিটার সোজা চলুন।`,
      arriveSoon: d => `আপনার গন্তব্য ${d} মিটার সামনে।`, arrived: 'আপনি গন্তব্যে পৌঁছে গেছেন।', head: 'সোজা চলুন', arrive: 'গন্তব্যে পৌঁছান', start: 'নেভিগেশন শুরু হচ্ছে।' },
  };
  function cap(s) { return s ? s[0].toUpperCase() + s.slice(1) : s; }
  const T = lang => W[lang] || W.en;
  function say(lang, a) {
    const w = T(lang);
    switch (a.kind) {
      case 'arrived': return w.arrived;
      case 'arrive_soon': return w.arriveSoon(a.meters);
      case 'continue': return w.cont(a.meters);
      case 'in': return w.in(a.meters, w.turn[a.step.turn], w.onto(a.step.street));
      case 'now': return w.now(w.turn[a.step.turn], w.onto(a.step.street)) + (a.then ? w.then(w.turn[a.then.turn]) : '');
      default: return '';
    }
  }
  const label = (lang, s) => (s.type === 'arrive' ? T(lang).arrive : s.type === 'depart' ? T(lang).head : cap(T(lang).turn[s.turn]).replace(/^./, c => c));
  const api = { create, maneuvers, say, label, distText, roundDist, bearing, hav, ANGLE, W };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SWNav = api;
})(typeof window !== 'undefined' ? window : globalThis);
