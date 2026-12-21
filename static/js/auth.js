/* Helpers shared by login and registration. */
const SWA = (() => {
  const $ = s => document.querySelector(s);
  const post = (u, b) => fetch(u, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-SafeWalk': '1' }, body: JSON.stringify(b) })
    .then(async r => { let d = {}; try { d = await r.json(); } catch (e) { /* non-JSON error page */ } d._status = r.status; return d; })
    .catch(() => ({ error: 'Cannot reach SafeWalk. Check your connection and try again.', _status: 0 }));
  const safeNext = () => { const n = new URLSearchParams(location.search).get('next') || '/'; return /^\/(?!\/)/.test(n) ? n : '/'; };
  function fieldError(id, msg) {
    const el = document.getElementById(id), er = document.getElementById(id + '-err');
    if (el) el.setAttribute('aria-invalid', msg ? 'true' : 'false');
    if (er) er.textContent = msg || '';
  }
  function banner(el, msg, kind) { el.className = 'banner ' + (kind || 'bad') + (msg ? ' on' : ''); el.textContent = msg || ''; el.setAttribute('role', kind === 'good' ? 'status' : 'alert'); }
  function togglePw(btn) {
    const inp = document.getElementById(btn.dataset.for), show = inp.type === 'password';
    inp.type = show ? 'text' : 'password'; btn.textContent = show ? 'Hide' : 'Show'; btn.setAttribute('aria-pressed', show);
  }
  document.addEventListener('click', e => { const b = e.target.closest('[data-togglepw]'); if (b) togglePw(b); });
  const emailOk = v => /^[^@\s]{1,64}@[^@\s]{1,255}\.[^@\s]{2,}$/.test(v);
  const pwProblem = p => (p || '').length < 8 ? 'Use at least 8 characters.' : !/[A-Za-z]/.test(p) || !/\d/.test(p) ? 'Include at least one letter and one number.' : '';
  return { $, post, safeNext, fieldError, banner, emailOk, pwProblem };
})();
