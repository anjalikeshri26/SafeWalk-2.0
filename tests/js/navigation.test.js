// Run: node tests/js/navigation.test.js
const assert = require('assert'); const N = require('../../static/js/navigation.js');
const lat0 = 22.55, kx = 111320 * Math.cos(lat0 * Math.PI / 180);
const P = (e, n) => [lat0 + n / 110540, 88.35 + e / kx];                       // metres east / north of the origin
const dense = (a, b, step = 10) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.round(L / step)); return Array.from({ length: n + 1 }, (_, i) => P(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n)); };
const join = (...legs) => legs.reduce((a, l) => a.concat(a.length ? l.slice(1) : l), []);
let n = 0; const test = (name, f) => { f(); n++; console.log('ok', name); };
const turns = r => N.maneuvers(r).filter(s => s.type === 'turn');

test('straight road: depart and arrive only', () => { const m = N.maneuvers(dense([0, 0], [500, 0])); assert.deepStrictEqual(m.map(s => s.type), ['depart', 'arrive']); assert(Math.abs(m[1].atM - 500) < 2); });
test('right angle right and left turns, with positions', () => {
  const r = join(dense([0, 0], [300, 0]), dense([300, 0], [300, -200]));          // east then south = right turn
  const t = turns(r); assert.strictEqual(t.length, 1); assert.strictEqual(t[0].turn, 'right'); assert(Math.abs(t[0].atM - 300) < 3); assert(Math.abs(t[0].legM - 200) < 3);
  const l = turns(join(dense([0, 0], [300, 0]), dense([300, 0], [300, 200]))); assert.strictEqual(l[0].turn, 'left');
});
test('slight, sharp and U-turn classification', () => {
  const ang = d => { const a = d * Math.PI / 180; return join(dense([0, 0], [200, 0]), dense([200, 0], [200 + 200 * Math.cos(a), -200 * Math.sin(a)])); };   // d degrees clockwise
  assert.strictEqual(turns(ang(40))[0].turn, 'slight_right'); assert.strictEqual(turns(ang(90))[0].turn, 'right'); assert.strictEqual(turns(ang(140))[0].turn, 'sharp_right');
  assert.strictEqual(turns(ang(-40))[0].turn, 'slight_left'); assert.strictEqual(turns(ang(-150))[0].turn, 'sharp_left');
  const u = turns(join(dense([0, 0], [200, 0]), dense([200, 0], [200, 4]), dense([200, 4], [0, 4]))); assert.strictEqual(u.length, 1); assert.strictEqual(u[0].turn, 'uturn');
});
test('surveying noise on a straight street creates no turns', () => {
  let s = 3; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647; const r = Array.from({ length: 61 }, (_, i) => P(i * 8, (rnd() - .5) * 3)); assert.strictEqual(turns(r).length, 0);
});
test('a smooth 90° curve is ONE turn, not many', () => {
  const r = join(dense([0, 0], [200, 0]), Array.from({ length: 10 }, (_, i) => { const a = i / 9 * Math.PI / 2; return P(200 + 30 * Math.sin(a), -30 + 30 * Math.cos(a)); }), dense([230, -30], [230, -300]));
  const t = turns(r); assert.strictEqual(t.length, 1); assert.strictEqual(t[0].turn, 'right');
});
test('a left-right zig-zag within 30 m cancels out (staggered crossing)', () => {
  const r = join(dense([0, 0], [200, 0]), dense([200, 0], [210, 10]), dense([210, 10], [400, 10])); assert.strictEqual(turns(r).length, 0);
});
test('two real turns far apart are both reported in order', () => {
  const r = join(dense([0, 0], [300, 0]), dense([300, 0], [300, 400]), dense([300, 400], [600, 400])); const t = turns(r);
  assert.deepStrictEqual(t.map(x => x.turn), ['left', 'right']); assert(t[0].atM < t[1].atM);
});
test('turns come from geometry, not names: wrong/missing names do not change them; names attach only when known', () => {
  const r = join(dense([0, 0], [300, 0]), dense([300, 0], [300, -200]));
  const a = N.maneuvers(r, [{ name: 'Park Street', m: 300 }, { name: 'Lake Road', m: 200 }]), b = N.maneuvers(r, [{ name: 'Nonsense', m: 500 }]), c = N.maneuvers(r, [{ name: 'Unnamed lane', m: 300 }, { name: 'Unnamed lane', m: 200 }]);
  const tt = x => x.filter(s => s.type === 'turn').map(s => s.turn); assert.deepStrictEqual(tt(a), tt(b)); assert.deepStrictEqual(tt(a), tt(c));
  assert.strictEqual(a.find(s => s.type === 'turn').street, 'Lake Road'); assert.strictEqual(c.find(s => s.type === 'turn').street, null); assert.strictEqual(a[0].street, 'Park Street');
});
test('update(): next turn, distance, remaining distance and ETA', () => {
  const nav = N.create(join(dense([0, 0], [300, 0]), dense([300, 0], [300, -200])), { speed: 1.25 }); let u = nav.update(100);
  assert.strictEqual(u.step.turn, 'right'); assert(Math.abs(u.distance - 200) < 3); assert(Math.abs(u.remaining - 400) < 3); assert(Math.abs(u.etaSec - 320) < 4); assert(!u.arrived);
  u = nav.update(300 + 100); assert.strictEqual(u.step.type, 'arrive'); assert(Math.abs(u.distance - 100) < 3); assert(nav.update(495).arrived);
});
test('announcement ladder: continue, 200, 100, now, then arrival, each spoken once', () => {
  const nav = N.create(join(dense([0, 0], [500, 0]), dense([500, 0], [500, -400])), { steps: [{ name: 'Park Street', m: 500 }, { name: 'Lake Road', m: 400 }] }); const said = [];
  for (let p = 0; p <= 900; p += 5) { const a = nav.announcements(p); if (a) said.push(N.say('en', a)); }
  assert.deepStrictEqual(said, ['Continue straight for 500 metres.', 'In 200 metres, turn right onto Lake Road.', 'In 100 metres, turn right onto Lake Road.', 'Turn right onto Lake Road now.',
    'Continue straight for 400 metres.', 'Your destination is in 100 metres.', 'You have arrived at your destination.']);
  for (let p = 0; p <= 900; p += 5) assert.strictEqual(nav.announcements(p), null, 'nothing is repeated');
});
test('a big jump only says the most urgent instruction', () => {
  const nav = N.create(join(dense([0, 0], [500, 0]), dense([500, 0], [500, -400]))); nav.announcements(0);
  const a = nav.announcements(485); assert.strictEqual(a.kind, 'now'); assert.strictEqual(nav.announcements(486), null);
});
test('close turns: "turn left now, then turn right"', () => {
  const nav = N.create(join(dense([0, 0], [300, 0]), dense([300, 0], [300, 50]), dense([300, 50], [600, 50]))); let said = null;
  for (let p = 0; p <= 300; p += 5) { const a = nav.announcements(p); if (a && a.kind === 'now') said = N.say('en', a); } assert.strictEqual(said, 'Turn left now. Then turn right.');
});
test('Hindi and Bengali sentences are produced', () => {
  const a = { kind: 'in', meters: 100, step: { turn: 'left', street: 'X' } };
  assert.strictEqual(N.say('hi', a), '100 मीटर बाद, बाएँ मुड़ें।'); assert.strictEqual(N.say('bn', a), '100 মিটার পরে, বাঁয়ে ঘুরুন।'); assert.strictEqual(N.say('xx', a), 'In 100 metres, turn left onto X.');
});
test('distance wording', () => { assert.strictEqual(N.distText(7), '5 m'); assert.strictEqual(N.distText(84), '85 m'); assert.strictEqual(N.distText(430), '430 m'); assert.strictEqual(N.distText(1240), '1.2 km'); });
test('degenerate routes do not crash', () => { assert.strictEqual(N.maneuvers([P(0, 0)]).length, 2); assert.strictEqual(N.maneuvers([P(0, 0), P(0, 0)]).length, 2); assert.strictEqual(N.create([P(0, 0), P(5, 0)]).announcements(0).kind, 'arrived'); });
console.log(n, 'navigation tests passed');
