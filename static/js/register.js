(() => {
  const { $, post, fieldError, banner, emailOk, pwProblem } = SWA;
  const REL = ['parent', 'sibling', 'spouse', 'partner', 'friend', 'relative', 'colleague', 'guardian', 'other'];
  const COMMON = ['help', 'yes', 'no', 'ok', 'okay', 'hello', 'hi', 'hey', 'stop', 'please', 'sos', 'emergency', 'police', 'mom', 'dad', 'madad', 'bachao', 'বাঁচাও', 'बचाओ', 'मदद'];
  const NAMES = ['Account', 'Contacts', 'Codeword', 'Places'];
  let step = 0;
  const cw = { phrase: '', variants: [], samples: 0 };
  const contacts = [{ name: '', phone: '', relationship: 'parent' }];

  // ---------- stepper ----------
  function go(n, focus = true) {
    step = n;
    document.querySelectorAll('.pane').forEach(p => p.classList.toggle('on', +p.dataset.pane === n));
    document.querySelectorAll('#steps li').forEach((li, i) => { li.className = i === n ? 'on' : i < n ? 'done' : ''; });
    $('#stepname').textContent = `Step ${n + 1} of 4 · ${NAMES[n]}`;
    $('#back').hidden = n === 0; $('#next').textContent = n === 3 ? 'Create my account' : 'Continue';
    banner($('#banner'), '');
    if (focus) { const h = document.querySelector(`.pane.on h1`); if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); } scrollTo({ top: 0, behavior: 'smooth' }); }
  }

  // ---------- step 1 ----------
  function validate0() {
    const v = { name: $('#name').value.trim(), email: $('#email').value.trim(), phone: $('#phone').value.trim(), pw: $('#password').value, cf: $('#confirm').value };
    const e = {
      name: v.name.length < 2 ? 'Enter your full name.' : '',
      email: !emailOk(v.email) ? 'Enter a valid email address.' : '',
      phone: v.phone.replace(/\D/g, '').length < 10 ? 'Enter a valid phone number.' : '',
      password: pwProblem(v.pw), confirm: !v.cf ? 'Re-enter your password.' : v.pw !== v.cf ? 'Passwords do not match.' : '',
    };
    Object.entries(e).forEach(([k, m]) => fieldError(k, m));
    return !Object.values(e).some(Boolean);
  }

  // ---------- step 2: contacts (add / edit / delete) ----------
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function drawContacts() {
    $('#contacts').innerHTML = contacts.map((c, i) => `<div class="crow" data-i="${i}">
      <div class="top"><span>Contact ${i + 1}</span>${contacts.length > 1 ? `<button type="button" class="xbtn" data-rm="${i}" aria-label="Remove contact ${i + 1}">Remove</button>` : ''}</div>
      <div class="grid2"><div><label class="lbl" for="cn${i}">Name</label><input id="cn${i}" type="text" data-k="name" value="${esc(c.name)}" autocomplete="off" maxlength="60"></div>
      <div><label class="lbl" for="cp${i}">Phone</label><input id="cp${i}" type="tel" inputmode="tel" data-k="phone" value="${esc(c.phone)}" autocomplete="off"></div></div>
      <label class="lbl" for="cr${i}">Relationship to you</label><select id="cr${i}" data-k="relationship">${REL.map(r => `<option value="${r}" ${r === c.relationship ? 'selected' : ''}>${r[0].toUpperCase() + r.slice(1)}</option>`).join('')}</select></div>`).join('');
    $('#addc').hidden = contacts.length >= 5;
  }
  $('#contacts').addEventListener('input', e => { const row = e.target.closest('.crow'); if (row && e.target.dataset.k) contacts[+row.dataset.i][e.target.dataset.k] = e.target.value; });
  $('#contacts').addEventListener('click', e => { const b = e.target.closest('[data-rm]'); if (b) { contacts.splice(+b.dataset.rm, 1); drawContacts(); } });
  $('#addc').onclick = () => { if (contacts.length < 5) { contacts.push({ name: '', phone: '', relationship: 'friend' }); drawContacts(); $(`#cn${contacts.length - 1}`).focus(); } };
  function validate1() {
    let m = ''; const seen = new Set(), own = $('#phone').value.replace(/\D/g, '').slice(-10);
    contacts.forEach((c, i) => {
      const d = c.phone.replace(/\D/g, '');
      if (!m && !c.name.trim()) m = `Contact ${i + 1}: enter a name.`;
      else if (!m && d.length < 10) m = `Contact ${i + 1}: enter a valid phone number.`;
      else if (!m && d.slice(-10) === own) m = `Contact ${i + 1}: that is your own number.`;
      else if (!m && seen.has(d.slice(-10))) m = 'Each contact needs a different phone number.';
      seen.add(d.slice(-10));
    });
    $('#contacts-err').textContent = m; return !m;
  }

  // ---------- step 3: codeword ----------
  const SR = SWCodeword.SR; let rec = null, listening = false;
  if (!SR) { $('#nosr').hidden = false; $('#rec-ui').style.display = 'none'; }
  function drawCW() {
    $('#cw-none').hidden = !!cw.phrase; $('#cw-have').hidden = !cw.phrase;
    $('#cw-phrase').textContent = cw.phrase;
    $('#cw-dots').innerHTML = [0, 1, 2].map(i => `<i class="${i < cw.samples ? 'f' : ''}"></i>`).join('') + `<span>&nbsp;${cw.samples} of 3 recordings${cw.samples === 0 && cw.phrase ? ' (typed)' : ''}</span>`;
    $('#cw-variants').innerHTML = cw.variants.length ? '<div class="hint" style="margin:0 0 6px">Also recognised as:</div>' + cw.variants.map((v, i) => `<span class="chip">${esc(v)}<button type="button" data-rmv="${i}" aria-label="Remove ${esc(v)}">×</button></span>`).join('') : '';
    $('#mic-label').textContent = cw.phrase ? 'Tap and say it again to improve recognition' : 'Tap and say your codeword';
  }
  $('#cw-variants').addEventListener('click', e => { const b = e.target.closest('[data-rmv]'); if (b) { cw.variants.splice(+b.dataset.rmv, 1); drawCW(); } });
  $('#cw-reset').onclick = e => { e.preventDefault(); cw.phrase = ''; cw.variants = []; cw.samples = 0; $('#heard').textContent = ''; $('#codeword-err').textContent = ''; drawCW(); };
  function setPhrase(p, samples) {
    const n = SWCodeword.norm(p);
    if (n.length < 2 || n.split(' ').length > 4) { $('#codeword-err').textContent = 'Codeword must be 2–40 characters and at most 4 words.'; return false; }
    if (COMMON.includes(n)) { $('#codeword-err').textContent = 'That word is too common and could trigger by accident. Choose something unusual, like “bluebird”.'; return false; }
    $('#codeword-err').textContent = ''; cw.phrase = n; cw.variants = []; cw.samples = samples; drawCW(); return true;
  }
  $('#cw-use').onclick = () => { if (setPhrase($('#cw-type').value, 0)) { $('#cw-type').value = ''; $('#heard').textContent = 'Typed codeword saved. You can also record it to improve recognition.'; } };
  function stop() { listening = false; $('#mic').classList.remove('live'); $('#mic').setAttribute('aria-label', 'Record your codeword'); }
  $('#mic').onclick = () => {
    if (listening) { try { rec.stop(); } catch (e) { /* already stopped */ } return; }
    rec = new SR(); rec.lang = $('#cw-lang').value; rec.interimResults = false; rec.maxAlternatives = 5; rec.continuous = false;
    rec.onstart = () => { listening = true; $('#mic').classList.add('live'); $('#mic').setAttribute('aria-label', 'Stop recording'); $('#heard').textContent = 'Listening… say your codeword now.'; $('#codeword-err').textContent = ''; };
    rec.onend = stop;
    rec.onerror = ev => {
      stop();
      $('#heard').textContent = '';
      $('#codeword-err').textContent = ev.error === 'not-allowed' || ev.error === 'service-not-allowed' ? 'Microphone access was blocked. Allow it in your browser’s site settings, or type your codeword instead.'
        : ev.error === 'no-speech' ? 'We didn’t hear anything. Tap the microphone and try again.' : ev.error === 'network' ? 'Speech recognition needs an internet connection in this browser. Type your codeword instead.' : 'Recording failed. Try again or type your codeword.';
    };
    rec.onresult = ev => {
      const heard = Array.from(ev.results[0]).map(a => a.transcript.trim()).filter(Boolean); if (!heard.length) return;
      $('#heard').textContent = `Heard: “${heard[0]}”`;
      if (!cw.phrase) { if (setPhrase(heard[0], 1)) $('#heard').textContent = `Saved “${cw.phrase}”. Say it two more times to teach SafeWalk your voice.`; return; }
      const m = SWCodeword.match(cw.phrase, cw.variants, heard);
      if (m.ok) {
        cw.samples = Math.min(cw.samples + 1, 20);
        const top = SWCodeword.norm(heard[0]);
        if (top && top !== cw.phrase && !cw.variants.includes(top) && cw.variants.length < 8) cw.variants.push(top);
        drawCW(); $('#heard').textContent = `Matched “${top}”. ${cw.samples >= 3 ? 'Great, that’s enough.' : 'Do it once more.'}`;
      } else {
        $('#heard').innerHTML = `Heard “${esc(heard[0])}”, which doesn’t match “${esc(cw.phrase)}”. Try again, or <a href="#" id="newcw">use “${esc(heard[0])}” as your codeword instead</a>.`;
        $('#newcw').onclick = ev2 => { ev2.preventDefault(); if (setPhrase(heard[0], 1)) $('#heard').textContent = `Codeword changed to “${cw.phrase}”.`; };
      }
    };
    try { rec.start(); } catch (e) { stop(); }
  };
  function validate2() { const ok = !!cw.phrase; $('#codeword-err').textContent = ok ? '' : 'Choose a codeword by recording or typing it.'; return ok; }

  // ---------- step 4: places ----------
  const home = SWPlacePicker.mount($('#pp-home'), { label: 'Home location', placeholder: 'Search for your home address or area' });
  const office = SWPlacePicker.mount($('#pp-office'), { label: 'Office or college location', placeholder: 'Search for your office or college' });
  function validate3() {
    const e = { home: home.get() ? '' : 'Set your home location by searching, using your location, or picking it on the map.', terms: $('#terms').checked ? '' : 'Please confirm to continue.' };
    $('#home-err').textContent = e.home; $('#terms-err').textContent = e.terms; return !e.home && !e.terms;
  }

  // ---------- submit ----------
  const FIELD_STEP = { name: 0, email: 0, phone: 0, password: 0, confirm: 0, contacts: 1, codeword: 2, home: 3, office: 3 };
  async function submit() {
    const btn = $('#next'); btn.disabled = true; btn.textContent = 'Creating your account…'; banner($('#banner'), '');
    const place = (p, label) => p ? { label, name: p.name, lat: p.lat, lon: p.lon, address: p.name } : null;
    const r = await post('/api/auth/register', {
      name: $('#name').value.trim(), email: $('#email').value.trim(), phone: $('#phone').value.trim(), password: $('#password').value, confirm: $('#confirm').value,
      contacts: contacts.map(c => ({ name: c.name.trim(), phone: c.phone.trim(), relationship: c.relationship })),
      codeword: cw, home: place(home.get(), 'Home'), office: place(office.get(), 'Office / college'), remember: true,
      language: (() => { try { return localStorage.getItem('sw-lang') || 'en'; } catch (e) { return 'en'; } })(),
    });
    btn.disabled = false; btn.textContent = 'Create my account';
    if (r.user) {
      try { localStorage.removeItem('sw-contacts'); localStorage.removeItem('sw-contact'); } catch (e) { /* ignore */ }  // contacts now live in the database
      location.replace('/'); return;
    }
    banner($('#banner'), r.error || 'Could not create your account. Please try again.');
    if (r.fields) {
      const first = Math.min(...Object.keys(r.fields).map(k => FIELD_STEP[k] ?? 0));
      Object.entries(r.fields).forEach(([k, m]) => { if (document.getElementById(k + '-err')) fieldError(k, m); });
      go(first); banner($('#banner'), r.error);
    }
  }

  const validators = [validate0, validate1, validate2, validate3];
  $('#next').onclick = () => { if (!validators[step]()) return; step === 3 ? submit() : go(step + 1); };
  $('#back').onclick = () => go(Math.max(0, step - 1));
  document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.type !== 'search' && e.target.id !== 'cw-type') { e.preventDefault(); $('#next').click(); } });
  $('#cw-type').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('#cw-use').click(); } });
  // signed-in users have no reason to be here
  fetch('/api/auth/me', { credentials: 'same-origin' }).then(r => r.json()).then(d => { if (d.user) location.replace('/'); }).catch(() => {});
  drawContacts(); drawCW(); go(0, false);
})();
