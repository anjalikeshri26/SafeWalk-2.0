// Run: node tests/js/deviation.test.js   (no dependencies)
const assert = require('assert'); const D = require('../../static/js/deviation.js');
const lat0 = 22.55, kLon = 111320 * Math.cos(lat0 * Math.PI / 180);
const east = m => 88.35 + m / kLon, north = m => lat0 + m / 110540;
const route = [[lat0, east(0)], [lat0, east(200)], [lat0, east(400)], [north(100), east(400)], [north(200), east(400)]];   // 400 m east, then 200 m north
const fix = (e, n, acc = 8, t = 0) => ({ lat: lat0 + n / 110540, lon: 88.35 + e / kLon, accuracy: acc, t });
const types = o => o.events.map(e => e.type);
let n = 0; const test = (name, f) => { f(); n++; console.log('ok', name); };

test('GPS jitter around the route never alerts', () => {
  const m = D.create(route); let t = 0, any = false; let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let e = 0; e < 400; e += 4) { const o = m.update(fix(e, (rnd() - .5) * 24, 12, t += 1000)); any = any || types(o).some(x => x.startsWith('dev')); }
  assert(!any);
});
test('one or two stray fixes are ignored, three confirm', () => {
  const m = D.create(route); m.update(fix(50, 0, 8, 1000));
  assert.deepStrictEqual(types(m.update(fix(60, 90, 8, 2000))), []); assert.deepStrictEqual(types(m.update(fix(65, 95, 8, 3000))), []);
  m.update(fix(70, 0, 8, 4000)); m.update(fix(75, 90, 8, 5000)); m.update(fix(80, 90, 8, 6000));
  assert.deepStrictEqual(types(m.update(fix(85, 0, 8, 7000))), [], 'returning resets the counter');
});
test('sustained deviation alerts once, with the distance', () => {
  const m = D.create(route); m.update(fix(100, 0, 8, 1000)); let got = [];
  for (let i = 0; i < 5; i++) got = got.concat(m.update(fix(100, 80, 8, 2000 + i * 1000)).events);
  assert.strictEqual(got.length, 1); assert.strictEqual(got[0].type, 'deviation'); assert(Math.abs(got[0].distance - 80) <= 2);
});
test('poor-accuracy fixes are ignored entirely', () => {
  const m = D.create(route); for (let i = 0; i < 10; i++) assert.strictEqual(m.update(fix(100, 300, 120, 1000 + i * 1000)).ignored, 'poor_accuracy');
  assert.strictEqual(m.state().mode, 'on');
});
test('accuracy widens the limit: 45 m off with 30 m accuracy is not a deviation at 40 m threshold... but 85 m off is', () => {
  const m = D.create(route); for (let i = 0; i < 5; i++) assert.deepStrictEqual(types(m.update(fix(100, 45, 30, 1000 * i))), []);
  const m2 = D.create(route); let seen = false; for (let i = 0; i < 5; i++) seen = seen || types(m2.update(fix(100, 85, 30, 1000 * i))).includes('deviation'); assert(seen);
});
test('cooldown: repeats only after cooldown, escalates sooner if it gets much worse', () => {
  const m = D.create(route, { cooldownS: 60 }); let t = 1000, ev = []; const step = (n) => { ev = ev.concat(m.update(fix(100, n, 8, t += 1000)).events.map(e => e.type)); };
  step(0); for (let i = 0; i < 3; i++) step(80); assert.deepStrictEqual(ev.filter(x => x !== undefined), ['deviation']);
  for (let i = 0; i < 20; i++) step(85); assert.deepStrictEqual(ev, ['deviation'], 'no spam within cooldown');
  t += 20000; step(200); assert(ev.includes('deviation_worse'), 'much further away escalates after half the cooldown');
  const before = ev.length; t += 70000; step(200); assert(ev.length === before + 1 && ev[ev.length - 1] === 'deviation_repeat');
});
test('hysteresis: must be clearly back (inside 60% of threshold) before re-arming', () => {
  const m = D.create(route); let t = 0; m.update(fix(100, 0, 8, t += 1000)); for (let i = 0; i < 3; i++) m.update(fix(100, 80, 8, t += 1000));
  for (let i = 0; i < 5; i++) assert.deepStrictEqual(types(m.update(fix(100, 35, 8, t += 1000))), []);   // inside 40 m but not inside 24 m
  assert.strictEqual(m.state().mode, 'off');
  let got = []; for (let i = 0; i < 3; i++) got = got.concat(types(m.update(fix(100, 5, 8, t += 1000)))); assert(got.includes('back_on_route'));
});
test('"intentional" suppresses alerts for a while, then resumes', () => {
  const m = D.create(route, { suppressS: 300 }); let t = 0; m.update(fix(100, 0, 8, t += 1000)); for (let i = 0; i < 3; i++) m.update(fix(100, 80, 8, t += 1000));
  m.acknowledge('intentional', t); let any = false; for (let i = 0; i < 20; i++) any = any || types(m.update(fix(100, 90, 8, t += 1000))).length > 0; assert(!any);
  t += 400000; let later = []; for (let i = 0; i < 4; i++) later = later.concat(types(m.update(fix(100, 90, 8, t += 1000)))); assert(later.includes('deviation'));
});
test('progress and remaining distance follow the route', () => {
  const m = D.create(route); const o = m.update(fix(300, 3, 8, 1000)); assert(Math.abs(o.progress - 300) < 5 && Math.abs(o.remaining - 300) < 6);
  const o2 = m.update(fix(400, 100, 8, 2000)); assert(Math.abs(o2.progress - 500) < 6);
});
test('unsafe stretch ahead warns once at ~150 m, then "unsafe now" on entering', () => {
  const profile = [[200, 80], [200, 25], [100, 70], [100, 70]];
  const m = D.create(route, { profile }); let all = []; for (let e = 0; e <= 380; e += 10) all = all.concat(m.update(fix(e, 0, 8, e * 1000)).events);
  const a = all.filter(e => e.type === 'unsafe_ahead'), b = all.filter(e => e.type === 'unsafe_now');
  assert.strictEqual(a.length, 1); assert(a[0].meters <= 150 && a[0].meters >= 100); assert.strictEqual(a[0].score, 25); assert.strictEqual(b.length, 1);
});
test('verified-report hazard ahead warns once', () => {
  const m = D.create(route, { hazards: [{ id: 5, lat: lat0 + 20 / 110540, lon: 88.35 + 250 / kLon, label: 'Broken streetlight' }] }); let all = [];
  for (let e = 0; e <= 380; e += 10) all = all.concat(m.update(fix(e, 0, 8, e * 1000)).events);
  const h = all.filter(e => e.type === 'hazard_ahead'); assert.strictEqual(h.length, 1); assert(h[0].meters <= 200 && h[0].meters > 100);
});
test('out-and-back route keeps progress continuous', () => {
  const r = [[lat0, east(0)], [lat0, east(300)], [lat0 + 2 / 110540, east(0)]]; const m = D.create(r); let last = -1;
  for (let e = 0; e <= 300; e += 20) { const o = m.update(fix(e, 0, 8, 1000 * e)); assert(o.progress >= last - 1); last = o.progress; }
  const back = m.update(fix(250, 1, 8, 400000)); assert(back.progress > 300, 'on the way back the progress is past the turn-around, got ' + back.progress);
});
test('weak GPS warning after a long run of poor fixes', () => {
  const m = D.create(route, { weakGpsS: 45 }); m.update(fix(10, 0, 8, 1000)); let w = [];
  for (let i = 1; i < 80; i++) w = w.concat(types(m.update(fix(10, 0, 150, 1000 + i * 1000)))); assert.strictEqual(w.filter(x => x === 'gps_weak').length, 1);
});
test('new route (recalculate) resets state', () => {
  const m = D.create(route); let t = 0; m.update(fix(100, 0, 8, t += 1000)); for (let i = 0; i < 3; i++) m.update(fix(100, 80, 8, t += 1000)); assert.strictEqual(m.state().mode, 'off');
  m.setRoute([[lat0 + 80 / 110540, east(100)], [lat0 + 80 / 110540, east(500)]]); assert.strictEqual(m.state().mode, 'on');
  assert.deepStrictEqual(types(m.update(fix(150, 80, 8, t += 1000))), []);
});
console.log(n, 'deviation tests passed');
