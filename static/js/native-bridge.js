/* Android app bridge (only active inside the SafeWalk Android app; does nothing in a normal browser). Starts the native foreground
   service when a walk starts, so route-deviation warnings, the codeword and SOS keep working with the screen off, and uses the phone's
   own SMS / dialer. Permissions are requested only after a plain-language explanation. */
const SWNative = (() => {
  const cap = window.Capacitor, isNative = !!(cap && cap.isNativePlatform && cap.isNativePlatform()), P = isNative ? (cap.Plugins && cap.Plugins.SafeWalkNative) || (cap.registerPlugin && cap.registerPlugin('SafeWalkNative')) : null;
  const ready = () => !!P;
  let perms = {};
  async function check() { if (!P) return {}; try { const r = await P.checkPermissions(); perms = r || {}; } catch (e) { perms = {}; } return perms; }
  const granted = k => perms[k] === 'granted';
  const smsGranted = () => ready() && granted('sms');

  function rationale() {                                           // plain-language explanation BEFORE any Android permission prompt
    return new Promise(done => {
      const m = document.createElement('div'); m.className = 'rmodal on'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.setAttribute('aria-labelledby', 'nbt');
      m.innerHTML = `<div class="rbox"><h2 id="nbt">Keep you protected with the screen off</h2><p class="cap" style="color:var(--mute);margin-bottom:10px">SafeWalk asks only for what each feature needs. You can say no to any optional one.</p>
        <label class="cap" style="display:block;margin:8px 0"><b style="color:var(--ink)">Location (needed)</b><br>To follow your route and warn you if you leave it while your phone is locked. Only used during a walk.</label>
        <label class="cap" style="display:block;margin:8px 0"><b style="color:var(--ink)">Notifications (needed)</b><br>Shows the “SafeWalk is monitoring your journey” notice and your safety warnings.</label>
        <label style="display:flex;gap:8px;margin:8px 0;color:var(--mute);font-size:13px"><input type="checkbox" id="pm" style="width:18px;height:18px;margin-top:2px"><span><b style="color:var(--ink)">Microphone (optional)</b><br>Lets your emergency codeword start SOS hands-free. Audio is handled by Android's speech service and is never uploaded to SafeWalk.</span></label>
        <label style="display:flex;gap:8px;margin:8px 0;color:var(--mute);font-size:13px"><input type="checkbox" id="ps" style="width:18px;height:18px;margin-top:2px"><span><b style="color:var(--ink)">Send SMS (optional)</b><br>Lets SafeWalk text your emergency contacts directly from your phone, even with no mobile data. Your carrier may charge for SMS. Without it, SafeWalk opens your messaging app with the text ready.</span></label>
        <div class="acts" style="display:flex;gap:10px;margin-top:12px"><button class="rbtn go" id="pgo" type="button">Continue</button><button class="rbtn" id="pno" type="button">Not now</button></div></div>`;
      document.body.appendChild(m); m.querySelector('#pgo').focus();
      m.querySelector('#pgo').onclick = () => { const w = { mic: m.querySelector('#pm').checked, sms: m.querySelector('#ps').checked }; m.remove(); done(w); };
      m.querySelector('#pno').onclick = () => { m.remove(); done(null); };
    });
  }
  async function ensurePermissions() {
    await check(); const need = []; if (!granted('location')) need.push('location'); if (!granted('notifications')) need.push('notifications');
    let asked = null; try { asked = JSON.parse(localStorage.getItem('sw-native-asked')); } catch (e) { /* none */ }
    if (need.length || !asked) {
      const w = need.length || !asked ? await rationale() : null; if (!w) return granted('location');
      if (w.mic && !granted('microphone')) need.push('microphone'); if (w.sms && !granted('sms')) need.push('sms');
      try { localStorage.setItem('sw-native-asked', JSON.stringify({ at: Date.now() })); } catch (e) { /* ignore */ }
      if (need.length) { try { await P.requestPermissions({ permissions: need }); } catch (e) { /* user declined */ } await check(); }
    }
    return granted('location');
  }
  async function toBase64(blob) { return new Promise(ok => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.readAsDataURL(blob); }); }
  async function syncSounds() {
    for (const ev of ['deviation', 'unsafe_zone', 'emergency']) {
      try { if (SWAlerts.hasCustom(ev)) { const b = await fetch(`/api/sounds/${ev}/file`, { credentials: 'same-origin' }).then(r => (r.ok ? r.blob() : null)); if (b) await P.setSound({ event: ev, base64: await toBase64(b) }); } else await P.clearSound({ event: ev }); } catch (e) { /* offline: keep what is stored */ }
    }
  }
  async function startJourney() {
    if (!P || !(await ensurePermissions())) { toast('Location permission is needed for background protection. The walk still works while the screen is on.'); return; }
    const c = SWAlerts.config(), acct = window.SW_ACCOUNT || {}, cw = acct.codeword;
    await syncSounds();
    try {
      await P.startJourney({ route: SP.pts, profile: Wk.r.profile, thresholdM: c.dev_threshold_m || 40, confirmFixes: c.dev_confirm_fixes || 3, cooldownS: c.dev_cooldown_s || 60, sosCancel: Number.isFinite(c.sos_cancel_seconds) ? c.sos_cancel_seconds : 5,
        warnVolume: c.warn_volume ?? 1, emergencyVolume: c.emergency_volume ?? 1, voice: c.voice_alerts !== false, lang: (typeof lang === 'string' ? lang : 'en'), baseUrl: location.origin, directSms: smsGranted(),
        contacts: (typeof contacts !== 'undefined' ? contacts : []).map(x => ({ name: x.n, phone: x.p })),
        codeword: cw && cw.enabled && cw.listening_consent && granted('microphone') ? { phrase: cw.phrase, variants: cw.variants || [], enabled: true, consent: true, mode: cw.trigger_mode } : null });
      toast('Background protection is on. SafeWalk keeps following your route with the screen off.');
    } catch (e) { toast('Could not start background protection on this phone.'); }
  }
  async function stopJourney() { if (P) { try { await P.stopJourney(); } catch (e) { /* not running */ } } }
  async function whileAway() {                                    // events that happened while the screen was off
    if (!P) return; try { const r = await P.pendingEvents(); const ev = (r && r.events) || []; if (ev.length) toast(`While you were away: ${ev.filter(e => e.type.startsWith('deviation')).length} route warning(s)${ev.some(e => e.type === 'sos') ? ', an SOS alert' : ''}. See Account → SOS history.`); } catch (e) { /* none */ }
  }
  if (P) { document.addEventListener('visibilitychange', () => { if (!document.hidden) whileAway(); }); window.addEventListener('load', () => { check(); whileAway(); }); }
  function install() {
    if (!P || !window.SWSafety || !SWSafety.hooks) return; const H = SWSafety.hooks, ps = H.start, pe = H.end;
    H.start = () => { if (ps) ps(); startJourney(); }; H.end = () => { if (pe) pe(); stopJourney(); };
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install); else install();
  return { ready, smsGranted, check, dial: n => P && P.dial({ number: n }), openSms: (numbers, message) => P && P.openSms({ numbers, message }), sendSos: o => P.sendSos(o), startJourney, stopJourney };
})();
window.SWNative = SWNative;
