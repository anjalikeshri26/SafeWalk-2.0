/* Voice + chat safety assistant. Works in two modes: AI mode (signed in and the server has an AI key) or basic mode (offline command
   parser). Either way the emergency check runs locally first and the SOS button is always on screen, so nothing depends on the AI.
   The AI only picks an action; places, distances and scores always come from SafeWalk's own data. Alerting other people always needs
   a tap or a spoken "yes". */
const SWAssistant = (() => {
  const A = SWAlerts, V = SWVoice, main = document.querySelector('main'), SR = SWCodeword.SR;
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const LOC = { en: 'en-IN', hi: 'hi-IN', bn: 'bn-IN' }, hdr = { 'Content-Type': 'application/json', 'X-SafeWalk': '1' };
  let panel, log, history = [], pending = null, sid = null, ai = false, user = null, places = [], rec = null, listening = false, wantVoice = false;

  // ---------- UI ----------
  const fab = document.createElement('button'); fab.id = 'asstfab'; fab.type = 'button'; fab.setAttribute('aria-label', 'Open safety assistant'); fab.title = 'Safety assistant';
  fab.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>'; main.appendChild(fab);
  panel = document.createElement('div'); panel.id = 'asst'; panel.className = 'sheet'; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-labelledby', 'att');
  panel.innerHTML = `<div class="tp"><div><b id="att">Safety assistant</b><span class="chip2" id="amode">…</span></div><div><button type="button" id="avoice" aria-pressed="false" title="Spoken replies">🔊</button> <button type="button" id="aclose">Close</button></div></div>
    <div><div id="aemerg" role="alert"><b>If you are in danger:</b> <span class="cap">stay calm. You do not need to wait for me.</span><div class="acts" style="display:flex;gap:8px;margin-top:6px"><button type="button" class="sos" id="aemsos">Send SOS now</button><a class="call" href="tel:112" style="border:1px solid var(--line);border-radius:12px;padding:9px 13px;color:inherit;text-decoration:none">Call 112</a></div></div>
    <div id="alog" role="log" aria-live="polite" aria-label="Conversation"></div></div>
    <div><div class="st2" id="ast" aria-live="polite"></div><div class="sug"><button type="button">Take me home</button><button type="button">Nearest hospital</button><button type="button">I think I'm lost</button><button type="button">What can you do?</button></div>
    <div class="row2" style="margin-top:8px"><button type="button" id="amic" aria-label="Speak to the assistant" ${SR ? '' : 'disabled title="Voice input needs Chrome or Edge"'}>🎙</button><input type="text" id="ain" maxlength="300" placeholder="Type or tap the microphone" aria-label="Message to the assistant" autocomplete="off"><button type="button" class="go" id="asend">Send</button><button type="button" class="sos" id="asos" aria-label="SOS">SOS</button></div></div>`;
  main.appendChild(panel); log = panel.querySelector('#alog');
  const $ = s => panel.querySelector(s), status = t => ($('#ast').textContent = t || '');
  function bubble(role, text, buttons) {
    const b = document.createElement('div'); b.className = 'bub ' + (role === 'user' ? 'u' : 'a'); b.textContent = text;
    if (buttons) { const r = document.createElement('div'); r.className = 'acts'; buttons.forEach(x => { const k = document.createElement('button'); k.type = 'button'; k.textContent = x.label; if (x.primary) k.className = 'go'; k.onclick = () => { r.remove(); x.fn(); }; r.appendChild(k); }); b.appendChild(r); }
    log.appendChild(b); log.scrollTop = log.scrollHeight; return b;
  }
  function say(text, o = {}) {
    bubble('a', text, o.buttons); history.push({ role: 'assistant', content: text }); try { sessionStorage.setItem('sw-asst', JSON.stringify(history.slice(-20))); } catch (e) { /* ignore */ }
    if (o.speak !== false) A.speak(text, { assistant: true, onend: o.onend });
  }
  function ask(prompt, yes, no) {                                      // confirmation with Yes / No buttons AND spoken "yes" / "no"
    pending = { yes, no };
    say(prompt, { buttons: [{ label: 'Yes', primary: true, fn: () => { pending = null; yes(); } }, { label: 'No', fn: () => { pending = null; say('Okay, I won’t.'); if (no) no(); } }], onend: () => { if (wantVoice && pending) listen(); } });
  }
  function showEmergency(spoken) {
    $('#aemerg').classList.add('on'); panel.classList.add('on');
    if (spoken !== false) A.speak('I’m here. The SOS button is ready, and you can call 112. You do not need to wait for me.', { assistant: true });
  }

  // ---------- speech in ----------
  function listen() {
    if (!SR || listening) return; if (window.SWCodewordListener) SWCodewordListener.pause();
    rec = new SR(); rec.lang = LOC[lang] || 'en-IN'; rec.interimResults = false; rec.maxAlternatives = 1; let got = false;
    rec.onstart = () => { listening = true; $('#amic').classList.add('live'); status('Listening… speak now'); };
    rec.onresult = e => { got = true; const t = e.results[0][0].transcript; wantVoice = true; send(t, 'voice'); };
    rec.onerror = e => { status(e.error === 'not-allowed' ? 'Microphone is blocked. Allow it in your browser settings, or type instead.' : e.error === 'no-speech' ? 'I didn’t hear anything.' : 'Voice input failed. You can type instead.'); };
    rec.onend = () => { listening = false; $('#amic').classList.remove('live'); if (window.SWCodewordListener) SWCodewordListener.resume(); if (!got && !/blocked|failed/.test($('#ast').textContent)) status(''); };
    try { rec.start(); } catch (e) { listening = false; }
  }
  $('#amic').onclick = () => { if (listening) { try { rec.stop(); } catch (e) { /* stopped */ } } else { wantVoice = true; try { speechSynthesis.cancel(); } catch (e) { /* none */ } listen(); } };

  // ---------- data helpers (always real data) ----------
  async function me() { if (user !== null) return user; try { const d = await fetch('/api/auth/me', { credentials: 'same-origin' }).then(r => r.json()); user = d.user ? d : false; } catch (e) { user = false; } return user; }
  async function loadPlaces() { if (!(await me())) return (places = []); try { const r = await fetch('/api/locations', { credentials: 'same-origin' }); places = r.ok ? await r.json() : []; } catch (e) { places = []; } return places; }
  const geocode = async q => { try { const r = await fetch('/api/geocode?q=' + encodeURIComponent(q)).then(x => x.json()); return Array.isArray(r) ? r : []; } catch (e) { return []; } };
  const bandOf = s => (s >= 70 ? 'fairly good' : s >= 50 ? 'moderate' : 'low');

  // ---------- actions ----------
  async function act(a) {
    const g = (lat, lon, name) => SWNearby.goTo(lat, lon, name, { autostart: true });
    switch (a.type) {
      case 'go_saved': {
        await loadPlaces(); const want = String(a.args.place || '').toLowerCase();
        if (!user) return say('Sign in to use your saved places. You can also tell me a destination, like “navigate to Science City”.');
        const l = places.find(p => p.kind === want) || places.find(p => p.label.toLowerCase().includes(want) || want.includes(p.label.toLowerCase()));
        if (!l) return say(`I couldn’t find a saved “${a.args.place}”. You can add it in your account under Saved places.`);
        return ask(`I found your saved ${l.label}. Shall I start the safest available route?`, () => g(l.lat, l.lon, l.label));
      }
      case 'start_navigation': {
        const r = await geocode(a.args.destination); if (!r.length) return say(`I couldn’t find “${a.args.destination}” on the map. Try a more specific name.`);
        const p = r[0], nm = p.name.split(', ').slice(0, 2).join(', ');
        return ask(`I found ${nm}. Start the safest route there?`, () => g(p.lat, p.lon, nm));
      }
      case 'stop_navigation': if (typeof Wk !== 'undefined' && Wk) { endWalk(); return say('Navigation stopped.'); } return say('You aren’t navigating right now.');
      case 'nearest': {
        say(`Let me find the nearest ${a.args.kind} around your current location.`, { speak: false });
        const r = await SWNearby.find(a.args.kind, { limit: 3 });
        if (!r.ok) return say(r.error + ' If it’s urgent, call 112.');
        if (!r.results.length) return say(`I couldn’t find a ${a.args.kind} within 3 kilometres in the map data. If it’s urgent, call 112.`);
        const top = r.results.slice(0, 3).map(x => `${x.name}, ${SWNav.distText(x.distance_m)} away`).join('. ');
        say(`Nearest ${a.args.kind}${r.results.length > 1 ? 's' : ''}: ${top}. I’ve opened the list, where you can start navigation.${r.pos.approx ? ' (Your location wasn’t available, so this is near the map centre.)' : ''}`);
        panel.classList.remove('on'); return SWNearby.open(a.args.kind);
      }
      case 'explain_safety': {
        const r = typeof Wk !== 'undefined' && Wk ? Wk.r : routes && routes.safe; if (!r) return say('Plan a route first, then ask me why it’s rated the way it is.');
        const low = (r.profile || []).filter(s => s[1] < 40), lowM = low.reduce((x, s) => x + s[0], 0);
        return say(`This route’s safety score is ${r.safety} out of 100 (${bandOf(r.safety)}) for the time you chose. ${low.length ? `About ${Math.round(lowM)} metres of it is rated low, mostly from dim lighting or little foot traffic.` : 'None of it is rated low.'} Scores are estimates from lighting, activity and open shops, not guarantees.`);
      }
      case 'summarize_reports': {
        const p = await SWNearby.position(), d = .004;
        const r = await fetch(`/api/reports/map?south=${p.lat - d}&west=${p.lon - d}&north=${p.lat + d}&east=${p.lon + d}`, { credentials: 'same-origin' }).then(x => (x.ok ? x.json() : null)).catch(() => null);
        if (!r) return say('I couldn’t load community reports right now.');
        const v = r.reports.filter(x => x.status === 'verified'); if (!v.length) return say('There are no verified community reports within about 400 metres of you.');
        const c = {}; v.forEach(x => (c[x.category_label] = (c[x.category_label] || 0) + 1));
        return say(`Within about 400 metres there are ${v.length} verified community report${v.length > 1 ? 's' : ''}: ${Object.entries(c).map(([k, n]) => `${n} × ${k.toLowerCase()}`).join(', ')}. These are user reports that were reviewed as plausible, not confirmed incidents.`);
      }
      case 'safest_time': {
        const r = await geocode(a.args.place); if (!r.length) return say(`I couldn’t find “${a.args.place}” on the map.`);
        const nm = r[0].name.split(', ')[0], d = await fetch(`/api/assistant/safest-time?lat=${r[0].lat}&lon=${r[0].lon}&name=${encodeURIComponent(nm)}`).then(x => x.json()).catch(() => null);
        return say(d && d.summary ? d.summary : 'I couldn’t work that out right now.');
      }
      case 'send_location': return ask(`Send your current location to ${(typeof contacts !== 'undefined' && contacts.length) || 'your'} emergency contact${(typeof contacts !== 'undefined' && contacts.length === 1) ? '' : 's'}?`, () => { say('Opening the sharing screen.', { speak: false }); panel.classList.remove('on'); SWSOS.share(); });
      case 'sos': return ask('Shall I alert your emergency contacts with your location now?', () => { panel.classList.remove('on'); SWSOS.trigger({ source: 'assistant' }); });
      case 'lost': {
        if (typeof Wk !== 'undefined' && Wk && window.SWSafety) { say('I’ll check your location and find a safer route from here.'); return SWSafety.recalc(); }
        const p = await SWNearby.position(); let nm = ''; try { nm = (await fetch(`/api/reverse?lat=${p.lat}&lon=${p.lon}`).then(x => x.json())).name || ''; } catch (e) { /* offline */ }
        say(`${nm ? `You appear to be near ${nm}.` : 'I have your location.'}${p.approx ? ' (This is the map centre, because your location isn’t available.)' : ''} I can take you to a saved place or help you find the nearest hospital or police station.`);
        await loadPlaces(); const home = places.find(x => x.kind === 'home');
        if (home && !p.approx) ask('Shall I start the safest route home?', () => g(home.lat, home.lon, home.label));
        return;
      }
      case 'features': return say('I can take you to saved places or any destination with turn-by-turn directions, find the nearest hospital, police station or pharmacy, explain route safety scores, summarise nearby community reports, estimate the safest time to visit a place, share your location with your contacts, and start SOS. Safety scores are estimates, not guarantees.');
      default: return say('I’m not sure how to help with that yet.');
    }
  }

  // ---------- conversation ----------
  async function askServer(text) {
    const r = await fetch('/api/assistant', { method: 'POST', credentials: 'same-origin', headers: hdr, body: JSON.stringify({ text, history: history.slice(-7, -1), sid, context: { lang, places: places.map(p => p.label), walking: typeof Wk !== 'undefined' && !!Wk } }) });
    if (!r.ok) throw new Error('ai'); const d = await r.json(); sid = d.sid || sid; return d;
  }
  async function send(text, via) {
    text = String(text || '').trim(); if (!text) return; $('#ain').value = ''; bubble('user', text); history.push({ role: 'user', content: text });
    if (pending) { const yn = V.yesNo(text); if (yn) { const p = pending; pending = null; if (yn === 'yes') return p.yes(); say('Okay, I won’t.'); return p.no && p.no(); } }
    const emergency = V.detectEmergency(text); if (emergency) showEmergency();        // never waits for the AI
    let out = null; status('Thinking…');
    if (ai && (await me())) { try { out = await askServer(text); } catch (e) { out = null; } }
    status('');
    if (!out) { const a = V.parseIntent(text, { places: places.map(p => p.label) }); out = { reply: a ? '' : (emergency ? '' : 'I can help with directions, nearby hospitals or police, your saved places, route safety and SOS. Try “take me home” or “nearest hospital”.'), action: a, emergency }; }
    if (out.emergency && !emergency) showEmergency();
    if (out.action) { if (out.reply) say(out.reply, { speak: false }); await act(out.action); }
    else if (out.reply && !(emergency && !ai)) say(out.reply);
    if (!wantVoice) return; wantVoice = via === 'voice';
  }

  // ---------- wiring ----------
  async function open() {
    panel.classList.add('on'); SWNearby.close && SWNearby.close(); $('#ain').focus();
    try { const s = await fetch('/api/assistant/status').then(r => r.json()); ai = !!s.ai && !!(await me()); } catch (e) { ai = false; }
    $('#amode').textContent = ai ? 'AI + voice' : 'Basic mode'; $('#amode').title = ai ? 'AI answers are on. Places and scores come from SafeWalk data.' : (user === false ? 'Sign in and add an AI key on the server for open-ended questions. Common commands work now.' : 'Common commands work. The server has no AI key configured.');
    loadPlaces();
    if (!log.children.length) { const saved = (() => { try { return JSON.parse(sessionStorage.getItem('sw-asst') || '[]'); } catch (e) { return []; } })(); if (saved.length) { history = saved; saved.forEach(m => bubble(m.role === 'user' ? 'user' : 'a', m.content)); } else say('Hi, I’m your safety assistant. Ask me to take you somewhere, find the nearest hospital, or tell me if you need help.', { speak: false }); }
  }
  fab.onclick = open; $('#aclose').onclick = () => { panel.classList.remove('on'); try { speechSynthesis.cancel(); rec && rec.abort(); } catch (e) { /* none */ } };
  $('#asend').onclick = () => send($('#ain').value, 'text'); $('#ain').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); send($('#ain').value, 'text'); } });
  panel.querySelector('.sug').onclick = e => { const b = e.target.closest('button'); if (b) send(b.textContent, 'text'); };
  $('#asos').onclick = () => { panel.classList.remove('on'); SWSOS.trigger({ source: 'button' }); }; $('#aemsos').onclick = () => { panel.classList.remove('on'); SWSOS.trigger({ source: 'button' }); };
  $('#avoice').onclick = () => { const on = A.config().assistant_voice === false; A.configure({ assistant_voice: on }); $('#avoice').textContent = on ? '🔊' : '🔇'; $('#avoice').setAttribute('aria-pressed', String(!on)); if (!on) try { speechSynthesis.cancel(); } catch (e) { /* none */ } };
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && panel.classList.contains('on')) $('#aclose').click(); });
  return { open, send, act, ask };
})();
