/* Shared codeword helpers (enrolment now, detection in the voice phase). Text only: no audio is handled here. */
const SWCodeword = (() => {
  // Same normalisation as the server (validators.norm_codeword): lower-case, strip punctuation/symbols, collapse spaces.
  const norm = s => String(s || '').normalize('NFKC').toLowerCase().replace(/[\p{P}\p{S}]/gu, '').replace(/\s+/g, ' ').trim();
  const lev = (a, b) => {
    const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[n];
  };
  const tight = s => s.replace(/ /g, '');
  /* Does any heard transcript match the phrase (or a known variant)? tol = allowed edit distance for short/long phrases.
     Enrolment uses a forgiving tolerance; live detection should use a stricter one (tol 0 or 1). */
  function match(phrase, variants, heard, tol) {
    const known = [norm(phrase), ...(variants || []).map(norm)].filter(Boolean);
    let best = { ok: false, score: 0, heard: '' };
    for (const raw of heard || []) {
      const h = norm(raw); if (!h) continue;
      for (const k of known) {
        const d = Math.min(lev(h, k), lev(tight(h), tight(k)));
        const L = tight(k).length, allowed = tol == null ? (L <= 4 ? 0 : L <= 9 ? 1 : 2) : tol; // short phrases must match exactly
        const score = 1 - d / Math.max(tight(k).length, 1);
        if (d <= allowed && score > best.score) best = { ok: true, score, heard: h };
      }
    }
    return best;
  }
  const W = typeof window !== 'undefined' ? window : {}, SR = W.SpeechRecognition || W.webkitSpeechRecognition;
  return { norm, lev, match, supported: !!SR, SR };
})();
if (typeof window !== 'undefined') window.SWCodeword = SWCodeword;
if (typeof module !== 'undefined' && module.exports) module.exports = SWCodeword;
