/* Pure voice logic (no DOM, no network): emergency detection, offline intent parsing, yes/no, and the codeword matcher with
   anti-false-trigger rules. The emergency check and intent parser work without the AI service. Needs codeword-core.js for norm(). */
(function (root) {
  const C = (typeof require !== 'undefined' && typeof module !== 'undefined') ? require('./codeword-core.js') : root.SWCodeword;
  const EMERGENCY = [/\bi need help\b/, /\bhelp me\b/, /\b(this is an )?emergency\b/, /\b(someone|somebody|a man|men|they)\b.*\b(following|chasing|stalking)\b/, /\bbeing (followed|chased|stalked|attacked|harass\w*)\b/, /\b(attack(ed|ing)?|kidnap\w*|assault\w*|molest\w*)\b/, /\bi('m| am) (in danger|not safe|scared)\b/, /\bunsafe\b.*\bhelp\b/,
    /\bbachao\b/, /\bmadad\b/, /बचाओ/, /मदद करो/, /मुझे मदद चाहिए/, /বাঁচাও/, /সাহায্য করুন/, /আমাকে সাহায্য/];
  const lc = s => String(s || '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s']/gu, ' ').replace(/\s+/g, ' ').trim();
  const detectEmergency = text => { const t = lc(text); return EMERGENCY.some(r => r.test(t)); };
  const yesNo = text => { const t = lc(text); if (/^(yes|yeah|yep|yup|sure|ok|okay|confirm|do it|go ahead|please do|haan|ha|हाँ|हां|হ্যাঁ|হ্যা)(?=\s|$)/.test(t)) return 'yes'; if (/^(no|nope|nah|cancel|stop|don't|do not|not now|nahi|नहीं|না)(?=\s|$)/.test(t)) return 'no'; return null; };
  const KIND = [[/hospital|emergency room|\ber\b|medical|doctor|ambulance|अस्पताल|হাসপাতাল/, 'hospital'], [/police|thana|थाना|पुलिस|থানা|পুলিশ/, 'police'], [/pharmacy|chemist|medicine|दवा|ওষুধ|ফার্মেসি/, 'pharmacy'], [/clinic|क्लिनिक|ক্লিনিক/, 'clinic']];
  const PLACE = [[/\bhome\b|\bhouse\b|\bघर\b|বাড়ি|\bghar\b/, 'home'], [/\boffice\b|\bwork\b|\bworkplace\b|दफ्तर|অফিস/, 'office'], [/\bcollege\b|\bcampus\b|\buniversity\b|कॉलेज|কলেজ/, 'college'], [/\bhostel\b|हॉस्टल|হোস্টেল/, 'hostel']];
  function parseIntent(text, ctx = {}) {
    const t = lc(text); if (!t) return null; const m = re => re.test(t);
    if (m(/\b(stop|end|cancel|exit)\b.*\b(navigation|navigating|walk|route|directions|trip)\b/)) return { type: 'stop_navigation', args: {} };
    if (m(/\b(send|trigger|activate|raise|start)\b.*\bsos\b/) || /^sos\b/.test(t)) return { type: 'sos', args: {} };
    if (m(/\b(send|share|text)\b.*\b(my )?(live )?(location|position|where i am)\b/) || m(/\bwhere i am\b.*\b(send|share)\b/)) return { type: 'send_location', args: {} };
    if (m(/\b(i('m| am)|i have got|i've got)? ?lost\b|\blost my way\b|\bwhich way\b|\bwhere am i\b|\bi don't know where\b/)) return { type: 'lost', args: {} };
    const sf = t.match(/\b(?:safest|safe|best|good)\b.*\b(?:time|when|hour)\b.*\b(?:to )?(?:visit|go to|go|walk to|be at|at)\s+(.+)$/) || t.match(/\bwhen is (.+?) (?:safe|safest)\b/) || t.match(/\bis (.+?) safe\b.*\b(?:night|evening|morning|day|time)\b/);
    if (sf) return { type: 'safest_time', args: { place: sf[1].replace(/^(the|to|at)\s+/, '').trim() } };
    for (const [re, kind] of KIND) if (m(/\b(nearest|nearby|closest|near me|find|show|where('s| is)|navigate to|take me to|directions to|need|looking for)\b/) && m(re)) return { type: 'nearest', args: { kind } };
    if (m(/\b(why|explain|how)\b.*\b(score|safe|safety|rated)\b/) || m(/\bhow safe\b/)) return { type: 'explain_safety', args: {} };
    if (m(/\b(reports?|incidents?|reported)\b/) && m(/\b(near|nearby|around|here|my)\b/) || m(/\bwhat('s| has been| was) reported\b/)) return { type: 'summarize_reports', args: {} };
    if (m(/\bwhat can you do\b|\bwhat do you do\b|\b(your )?features\b|\bhow do(es)? (this|safewalk) work\b|\bhelp with\b/)) return { type: 'features', args: {} };
    if (m(/\b(take me|bring me|go|navigate|walk|route|directions?|head)\b/)) {
      for (const [re, kind] of PLACE) if (m(re)) return { type: 'go_saved', args: { place: kind } };
      for (const p of ctx.places || []) if (p && t.includes(lc(p))) return { type: 'go_saved', args: { place: p } };
      const d = t.match(/\b(?:take me to|navigate to|directions to|go to|walk to|route to|head to|take me)\s+(?:the\s+)?(.+)$/); if (d && d[1].length > 1) return { type: 'start_navigation', args: { destination: d[1].trim() } };
    }
    return null;
  }
  /* Codeword matcher for live listening. Stricter than enrolment: the phrase must be a whole-word match inside a SHORT utterance
     (so a long sentence that merely contains the word is ignored), confidence must be reasonable and fuzzy matches are limited to
     long single-word phrases. results: [{transcript, confidence}] for ONE final recognition result (its alternatives). */
  function codewordHit(results, phrase, variants, o = {}) {
    const known = [phrase, ...(variants || [])].map(C.norm).filter(Boolean), maxExtra = o.maxExtraWords == null ? 3 : o.maxExtraWords, minConf = o.minConfidence == null ? .45 : o.minConfidence;
    for (const r of results || []) {
      if (r.confidence != null && r.confidence > 0 && r.confidence < minConf) continue;
      const h = C.norm(r.transcript); if (!h) continue; const words = h.split(' ');
      for (const k of known) {
        const kw = k.split(' ').length, tight = s => s.replace(/ /g, '');
        if (words.length > kw + maxExtra) continue;
        if (h === k || tight(h) === tight(k) || (' ' + h + ' ').includes(' ' + k + ' ')) return { hit: true, heard: h, via: k };
        if (o.fuzzy !== false && kw === 1 && tight(k).length >= 8 && words.length <= 2 && C.lev(tight(h), tight(k)) <= 1) return { hit: true, heard: h, via: k, fuzzy: true };
      }
    }
    return { hit: false };
  }
  const api = { detectEmergency, yesNo, parseIntent, codewordHit, lc };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SWVoice = api;
})(typeof window !== 'undefined' ? window : globalThis);
