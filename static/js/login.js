(() => {
  const { $, post, safeNext, fieldError, banner, emailOk, pwProblem } = SWA;
  let first = true;
  const views = { login: $('#v-login'), forgot: $('#v-forgot'), reset: $('#v-reset') };
  const show = k => { Object.entries(views).forEach(([n, el]) => (el.hidden = n !== k)); const h = views[k].querySelector('h1'); h.tabIndex = -1; if (!first) h.focus(); first = false; };
  $('#go-forgot').onclick = e => { e.preventDefault(); $('#f-email').value = $('#l-email').value; show('forgot'); };
  $('#back-login').onclick = e => { e.preventDefault(); show('login'); };
  const resetToken = new URLSearchParams(location.search).get('reset');
  if (resetToken) show('reset');
  try { const last = localStorage.getItem('sw-last-email'); if (last) $('#l-email').value = last; } catch (e) { /* storage may be blocked */ }
  // already signed in? go straight on
  fetch('/api/auth/me', { credentials: 'same-origin' }).then(r => r.json()).then(d => { if (d.user && !resetToken) location.replace(safeNext()); }).catch(() => {});

  $('#f-login').onsubmit = async e => {
    e.preventDefault();
    const email = $('#l-email').value.trim(), password = $('#l-pw').value;
    banner($('#b-login'), '');
    fieldError('l-email', !email ? 'Enter your email address.' : !emailOk(email) ? 'That doesn’t look like an email address.' : '');
    fieldError('l-pw', password ? '' : 'Enter your password.');
    if (!email || !emailOk(email) || !password) return;
    const btn = $('#l-go'); btn.disabled = true; btn.textContent = 'Signing in…';
    const r = await post('/api/auth/login', { email, password, remember: $('#l-remember').checked });
    if (r.user) {
      try { $('#l-remember').checked ? localStorage.setItem('sw-last-email', email) : localStorage.removeItem('sw-last-email'); } catch (e) { /* ignore */ }
      location.replace(safeNext()); return;
    }
    btn.disabled = false; btn.textContent = 'Sign in';
    banner($('#b-login'), r.error || 'Could not sign in. Please try again.');
    if (r.fields) { fieldError('l-email', r.fields.email); fieldError('l-pw', r.fields.password); }
  };

  $('#f-forgot').onsubmit = async e => {
    e.preventDefault();
    const email = $('#f-email').value.trim(); banner($('#b-forgot'), '');
    fieldError('f-email', emailOk(email) ? '' : 'Enter a valid email address.');
    if (!emailOk(email)) return;
    const btn = $('#f-go'); btn.disabled = true;
    const r = await post('/api/auth/forgot', { email });
    btn.disabled = false;
    banner($('#b-forgot'), r.error || r.message, r.error ? 'bad' : 'good');
  };

  $('#f-reset').onsubmit = async e => {
    e.preventDefault();
    const pw = $('#r-pw').value, p = pwProblem(pw); banner($('#b-reset'), '');
    fieldError('r-pw', p); if (p) return;
    const btn = $('#r-go'); btn.disabled = true;
    const r = await post('/api/auth/reset', { token: resetToken, password: pw });
    btn.disabled = false;
    if (r.ok) { history.replaceState(null, '', '/login'); show('login'); banner($('#b-login'), 'Password updated. Please sign in.', 'good'); }
    else banner($('#b-reset'), r.error || 'Could not reset the password.');
  };
})();
