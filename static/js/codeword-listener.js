/* Hands-free codeword listening during a walk (browser version). Starts only if the user turned it on (explicit consent), shows a
   visible microphone indicator with an Off button, and stops when the walk ends. Audio is handled by the browser's speech service
   (in Chrome/Edge that may be a cloud service); SafeWalk's own server never receives audio. It cannot run with the screen locked
   or the tab closed; that needs the Android app. */
const SWCodewordListener = (() => {
  const SR = SWCodeword.SR; let rec = null, on = false, paused = false, cfg = null, pill = null, lastHit = 0, restarts = [], warned = false;
  const LANG = { en: 'en-IN', hi: 'hi-IN', bn: 'bn-IN' };
  function showPill() {
    if (pill) return; pill = document.createElement('div'); pill.id = 'cwpill'; pill.setAttribute('role', 'status');
    pill.innerHTML = '<i aria-hidden="true"></i><span>Listening for your codeword</span><button type="button" aria-label="Turn codeword listening off">Off</button>';
    pill.querySelector('button').onclick = () => { stop(); toast('Codeword listening is off for this walk.'); }; (document.querySelector('main') || document.body).appendChild(pill);
  }
  const setPill = txt => { if (pill) { pill.querySelector('span').textContent = txt; pill.classList.toggle('paused', paused); } };
  function begin() {
    if (!on || paused) return;
    rec = new SR(); rec.lang = LANG[lang] || 'en-IN'; rec.continuous = true; rec.interimResults = false; rec.maxAlternatives = 3;
    rec.onresult = ev => {
      const r = ev.results[ev.results.length - 1]; if (!r.isFinal) return;
      const h = SWVoice.codewordHit(Array.from(r).map(a => ({ transcript: a.transcript, confidence: a.confidence })), cfg.phrase, cfg.variants);
      if (h.hit && Date.now() - lastHit > 20000) { lastHit = Date.now(); SWSOS.trigger({ source: 'codeword', immediate: cfg.trigger_mode === 'immediate' }); }
    };
    rec.onend = () => {                                    // Chrome ends sessions after silence; restart, but not in a tight loop
      if (!on || paused) return; const now = Date.now(); restarts = restarts.filter(t => now - t < 60000); restarts.push(now);
      if (restarts.length > 25) { stop(); toast('Codeword listening stopped because the browser kept ending the microphone session.'); return; }
      setTimeout(begin, 300);
    };
    rec.onerror = e => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { stop(); toast('Microphone access is blocked, so codeword listening is off. Allow it in your browser settings.'); } };
    try { rec.start(); } catch (e) { /* already running */ }
  }
  function start(c) { if (!SR || on) return false; on = true; paused = false; cfg = c; showPill(); setPill('Listening for your codeword'); begin(); return true; }
  function stop() { on = false; paused = false; try { rec && rec.abort(); } catch (e) { /* ignore */ } rec = null; if (pill) { pill.remove(); pill = null; } }
  function pause() { if (!on) return; paused = true; try { rec && rec.abort(); } catch (e) { /* ignore */ } setPill('Codeword paused while the assistant listens'); }
  function resume() { if (!on || !paused) return; paused = false; setPill('Listening for your codeword'); begin(); }

  async function maybeStart() {                            // called when a walk starts
    let acct = window.SW_ACCOUNT; if (!acct) { try { const d = await fetch('/api/auth/me', { credentials: 'same-origin' }).then(r => r.json()); acct = d.user ? d : null; } catch (e) { acct = null; } }
    const cw = acct && acct.codeword; if (!cw) return;
    if (!cw.enabled || !cw.listening_consent) { if (!warned) { warned = true; toast('Hands-free codeword is off. Turn it on in Account → Hands-free SOS.'); } return; }
    if (!SR) { toast('This browser can’t listen for the codeword. Use Chrome or Edge, or the SOS button.'); return; }
    if (start(cw)) toast('Listening for your codeword while this tab stays open.');
  }
  const prevS = SWSafety.hooks.start, prevE = SWSafety.hooks.end;
  SWSafety.hooks.start = () => { if (prevS) prevS(); maybeStart(); };
  SWSafety.hooks.end = () => { if (prevE) prevE(); stop(); };
  return { start, stop, pause, resume, isOn: () => on };
})();
window.SWCodewordListener = SWCodewordListener;   // the assistant pauses this while it uses the microphone
