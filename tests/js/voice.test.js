// Run: node tests/js/voice.test.js
global.window = undefined; const assert = require('assert'); const V = require('../../static/js/voice-logic.js');
let n = 0; const test = (name, f) => { f(); n++; console.log('ok', name); }; const I = (t, c) => V.parseIntent(t, c);
test('emergency detection works without any AI (English, Hinglish, Hindi, Bengali)', () => {
  ['I need help', 'help me please', 'Someone is following me', 'I think a man is following me', "I'm being chased", 'this is an emergency', 'I am in danger', 'bachao', 'मुझे मदद चाहिए', 'বাঁচাও'].forEach(t => assert(V.detectEmergency(t), t));
  ['where is the nearest hospital', 'take me home', 'what is the safest time to visit Ruby bus stand', 'this help page is useful', 'I helped my friend'].forEach(t => assert(!V.detectEmergency(t), t));
});
test('example commands from the spec', () => {
  assert.deepStrictEqual(I('Take me home.'), { type: 'go_saved', args: { place: 'home' } });
  assert.deepStrictEqual(I("I think I am lost"), { type: 'lost', args: {} });
  assert.deepStrictEqual(I('Where is the nearest hospital?'), { type: 'nearest', args: { kind: 'hospital' } });
  assert.deepStrictEqual(I('Where is the nearest police station?'), { type: 'nearest', args: { kind: 'police' } });
  assert.deepStrictEqual(I('Send my location to my emergency contacts'), { type: 'send_location', args: {} });
  assert.deepStrictEqual(I('What is the safest time to visit Ruby Bus Stand?'), { type: 'safest_time', args: { place: 'ruby bus stand' } });
  assert.deepStrictEqual(I('Navigate me to the nearest pharmacy'), { type: 'nearest', args: { kind: 'pharmacy' } });
  assert.deepStrictEqual(I('Show police stations within 2 kilometres'), { type: 'nearest', args: { kind: 'police' } });
});
test('other commands', () => {
  assert.strictEqual(I('stop navigation').type, 'stop_navigation'); assert.strictEqual(I('end my walk').type, 'stop_navigation');
  assert.strictEqual(I('trigger SOS').type, 'sos'); assert.strictEqual(I('why is this route score low').type, 'explain_safety');
  assert.strictEqual(I('what has been reported near me').type, 'summarize_reports'); assert.strictEqual(I('what can you do').type, 'features');
  assert.deepStrictEqual(I('take me to the gym', { places: ['Gym'] }), { type: 'go_saved', args: { place: 'Gym' } });
  assert.deepStrictEqual(I('navigate to Science City'), { type: 'start_navigation', args: { destination: 'science city' } });
  assert.deepStrictEqual(I('take me to the office'), { type: 'go_saved', args: { place: 'office' } });
  assert.strictEqual(I('what is the weather'), null); assert.strictEqual(I(''), null);
});
test('yes / no', () => { ['yes', 'Yes please', 'okay', 'confirm', 'haan', 'हाँ'].forEach(t => assert.strictEqual(V.yesNo(t), 'yes', t)); ['no', 'not now', 'cancel', 'nahi'].forEach(t => assert.strictEqual(V.yesNo(t), 'no', t)); assert.strictEqual(V.yesNo('maybe later'), null); });
const R = (...t) => t.map(x => (typeof x === 'string' ? { transcript: x, confidence: .9 } : x));
test('codeword: exact, spacing and enrolled variants trigger', () => {
  assert(V.codewordHit(R('Bluebird'), 'bluebird', []).hit); assert(V.codewordHit(R('blue bird'), 'bluebird', []).hit); assert(V.codewordHit(R('Blue bird!'), 'bluebird', []).hit);
  assert(V.codewordHit(R('blue bert'), 'bluebird', ['blue bert']).hit); assert(V.codewordHit(R('um', 'bluebird'), 'bluebird', []).hit);
  assert(V.codewordHit(R('Golden Lantern'), 'golden lantern', []).hit);
});
test('codeword: anti-false-trigger rules', () => {
  assert(!V.codewordHit(R('good morning everyone'), 'bluebird', []).hit);
  assert(!V.codewordHit(R('I saw a bluebird in the park yesterday near the lake'), 'bluebird', []).hit, 'long sentence merely containing the word is ignored');
  assert(!V.codewordHit([{ transcript: 'bluebird', confidence: .2 }], 'bluebird', []).hit, 'low confidence ignored');
  assert(!V.codewordHit(R('blue bud'), 'bluebird', []).hit); assert(!V.codewordHit(R('bluebirds'), 'bluebird', [], { fuzzy: false }).hit);
  assert(!V.codewordHit(R('moan'), 'moon', []).hit, 'short phrases never fuzzy match'); assert(!V.codewordHit([], 'bluebird', []).hit);
  assert(V.codewordHit([{ transcript: 'bluebird', confidence: 0 }], 'bluebird', []).hit, 'confidence 0 = unknown (Chrome interim), not low');
});
test('codeword: one-letter slip only for long single words', () => { assert(V.codewordHit(R('bluebirt'), 'bluebird', []).fuzzy); assert(!V.codewordHit(R('bluebirt'), 'bluebird', [], { fuzzy: false }).hit); });
console.log(n, 'voice tests passed');
