/* Alert delivery: warning sounds (built-in or the user's own), spoken announcements, vibration, system notifications and the
   on-screen banner. Used by the live walk monitor and by the account page's "test sound" buttons. */
const SWAlerts = (() => {
  const EVENTS = ['deviation', 'unsafe_zone', 'emergency'];
  const MSG = {
    en: { dev: 'You have moved away from your planned route.', devDist: d => `You are ${d} metres from your route.`, devAgain: 'You are still away from your planned route.', devWorse: 'You are moving further from your planned route.',
      unsafeAhead: m => `You are approaching an area with a low safety score. Please be alert. It starts in about ${m} metres.`, unsafeNow: 'You are in an area with a low safety score. Stay alert.',
      hazard: (l, m) => `Please be alert. People have reported “${l}” about ${m} metres ahead.`, back: 'You are back on your route.', gps: 'GPS signal is weak. Route alerts are paused until it improves.',
      recalc: 'Find a safer route from here', intentional: 'I meant to leave the route', dismiss: 'Dismiss', ok: 'OK', paused: 'Okay. Route alerts are paused for 5 minutes.', outside: 'Your current location is outside your expected walking route.' },
    hi: { dev: 'आप अपने तय रास्ते से हट गए हैं।', devDist: d => `आप अपने रास्ते से ${d} मीटर दूर हैं।`, devAgain: 'आप अब भी अपने तय रास्ते से दूर हैं।', devWorse: 'आप अपने रास्ते से और दूर जा रहे हैं।',
      unsafeAhead: m => `आप कम सुरक्षा स्कोर वाले क्षेत्र के पास पहुँच रहे हैं। कृपया सतर्क रहें। यह लगभग ${m} मीटर आगे शुरू होता है।`, unsafeNow: 'आप कम सुरक्षा स्कोर वाले क्षेत्र में हैं। सतर्क रहें।',
      hazard: (l, m) => `कृपया सतर्क रहें। लोगों ने लगभग ${m} मीटर आगे “${l}” की सूचना दी है।`, back: 'आप अपने रास्ते पर वापस आ गए हैं।', gps: 'जीपीएस सिग्नल कमज़ोर है। सुधरने तक रूट अलर्ट रुके हैं।',
      recalc: 'यहाँ से सुरक्षित रास्ता खोजें', intentional: 'मैं जानबूझकर हटा हूँ', dismiss: 'बंद करें', ok: 'ठीक है', paused: 'ठीक है। 5 मिनट के लिए रूट अलर्ट रुके हैं।', outside: 'आपकी मौजूदा जगह आपके अपेक्षित रास्ते से बाहर है।' },
    bn: { dev: 'আপনি আপনার নির্ধারিত পথ থেকে সরে গেছেন।', devDist: d => `আপনি আপনার পথ থেকে ${d} মিটার দূরে আছেন।`, devAgain: 'আপনি এখনও নির্ধারিত পথ থেকে দূরে আছেন।', devWorse: 'আপনি আপনার পথ থেকে আরও দূরে যাচ্ছেন।',
      unsafeAhead: m => `আপনি কম নিরাপত্তা স্কোরের এলাকার কাছে যাচ্ছেন। অনুগ্রহ করে সতর্ক থাকুন। এটি প্রায় ${m} মিটার সামনে শুরু।`, unsafeNow: 'আপনি কম নিরাপত্তা স্কোরের এলাকায় আছেন। সতর্ক থাকুন।',
      hazard: (l, m) => `অনুগ্রহ করে সতর্ক থাকুন। প্রায় ${m} মিটার সামনে মানুষ “${l}” জানিয়েছেন।`, back: 'আপনি আবার আপনার পথে ফিরে এসেছেন।', gps: 'জিপিএস সিগন্যাল দুর্বল। ভালো না হওয়া পর্যন্ত রুট সতর্কতা বন্ধ।',
      recalc: 'এখান থেকে নিরাপদ পথ খুঁজুন', intentional: 'আমি ইচ্ছে করেই সরেছি', dismiss: 'বন্ধ করুন', ok: 'ঠিক আছে', paused: 'ঠিক আছে। ৫ মিনিট রুট সতর্কতা বন্ধ।', outside: 'আপনার বর্তমান অবস্থান প্রত্যাশিত পথের বাইরে।' },
  };
  const LOCALE = { en: 'en-IN', hi: 'hi-IN', bn: 'bn-IN' };
  const cfg = { nav_voice: true, nav_volume: 1, warn_volume: 1, emergency_volume: 1, voice_alerts: true, notify_deviation: true, notify_unsafe_zone: true };
  const custom = {};            // event -> object URL of the user's own sound
  let ctx = null, curAudio = null, banner = null, bannerTimer = null, lang = 'en';
  const m = () => MSG[lang] || MSG.en;

  function configure(o) { Object.assign(cfg, o || {}); }
  function setLang(l) { lang = MSG[l] ? l : 'en'; }
  /* Browsers only allow sound after a user gesture. Call from a click (e.g. "Start walk"). */
  function unlock() { try { ctx = ctx || new (window.AudioContext || window.webkitAudioContext)(); if (ctx.state === 'suspended') ctx.resume(); } catch (e) { /* no WebAudio */ } }

  // ---------- built-in sounds (synthesised, so they work offline and need no files) ----------
  function tone(freq, at, dur, vol, type) {
    const o = ctx.createOscillator(), g = ctx.createGain(), t0 = ctx.currentTime + at;
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(Math.max(.0002, vol), t0 + .02); g.gain.exponentialRampToValueAtTime(.0001, t0 + dur);
    o.connect(g); g.connect(ctx.destination); o.start(t0); o.stop(t0 + dur + .05);
  }
  const BUILTIN = {
    deviation: v => { [880, 660, 880, 660].forEach((f, i) => tone(f, i * .26, .2, .5 * v, 'square')); return 1.2; },        // urgent two-tone beeps
    unsafe_zone: v => { [440, 440, 330].forEach((f, i) => tone(f, i * .4, .32, .55 * v, 'triangle')); return 1.3; },          // calmer low pulses
    emergency: v => {                                                                                                            // siren sweep, 3 s
      const o = ctx.createOscillator(), g = ctx.createGain(), t0 = ctx.currentTime;
      o.type = 'sawtooth'; g.gain.value = .45 * v; o.connect(g); g.connect(ctx.destination);
      for (let i = 0; i < 6; i++) { o.frequency.linearRampToValueAtTime(i % 2 ? 650 : 1050, t0 + (i + 1) * .5); }
      o.frequency.setValueAtTime(650, t0); o.start(t0); o.stop(t0 + 3.05); return 3;
    },
  };

  /* Download the signed-in user's custom sounds once so they can play instantly (also when the connection drops mid-walk). */
  async function loadCustom() {
    try {
      const list = await fetch('/api/sounds', { credentials: 'same-origin' }).then(r => (r.ok ? r.json() : []));
      for (const s of list) {
        if (s.source !== 'custom') { if (custom[s.event]) { URL.revokeObjectURL(custom[s.event]); delete custom[s.event]; } continue; }
        const b = await fetch(`/api/sounds/${s.event}/file`, { credentials: 'same-origin' }).then(r => (r.ok ? r.blob() : null));
        if (b) { if (custom[s.event]) URL.revokeObjectURL(custom[s.event]); custom[s.event] = URL.createObjectURL(b); }
      }
    } catch (e) { /* offline or signed out: built-in sounds are used */ }
    return Object.keys(custom);
  }
  const hasCustom = ev => !!custom[ev];

  /* Play the sound for an event. Resolves to {source:'custom'|'builtin'} so tests/UI can tell which one played. */
  async function play(ev, opts = {}) {
    if (!EVENTS.includes(ev)) return { source: 'none' };
    const vol = Math.max(0, Math.min(1, opts.volume != null ? opts.volume : ev === 'emergency' ? cfg.emergency_volume : cfg.warn_volume));
    if (vol === 0) return { source: 'muted' };
    if (curAudio) { try { curAudio.pause(); } catch (e) { /* ignore */ } curAudio = null; }
    if (custom[ev]) {
      try {
        const a = new Audio(custom[ev]); a.volume = vol; curAudio = a; await a.play();
        return { source: 'custom', audio: a };
      } catch (e) { /* blocked or undecodable: fall back to the built-in sound so the warning is never silent */ }
    }
    unlock();
    if (!ctx) return { source: 'none' };
    BUILTIN[ev](vol);
    return { source: 'builtin' };
  }
  function stopSound() { if (curAudio) { try { curAudio.pause(); } catch (e) { /* ignore */ } curAudio = null; } }

  let lastAlertSpeech = 0;
  /* Spoken text. Safety warnings use warn_volume / voice_alerts; navigation ({nav:true}) has its own mute + volume and stays quiet for
     6 s after a safety warning so it never talks over it. */
  function speak(text, o = {}) {
    if (!('speechSynthesis' in window) || !text) return false;
    const nav = !!o.nav, asst = !!o.assistant;
    if (asst ? cfg.assistant_voice === false : nav ? (cfg.nav_voice === false || Date.now() - lastAlertSpeech < 6000) : !cfg.voice_alerts) return false;
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text); u.lang = LOCALE[lang] || 'en-IN'; u.volume = Math.max(0, Math.min(1, nav || asst ? cfg.nav_volume : cfg.warn_volume)); u.rate = .95;
      if (o.onend) { u.onend = o.onend; u.onerror = o.onend; }
      if (!nav && !asst) lastAlertSpeech = Date.now();
      speechSynthesis.speak(u); return true;
    } catch (e) { return false; }
  }
  const vibrate = p => { try { navigator.vibrate && navigator.vibrate(p); } catch (e) { /* unsupported */ } };

  async function askNotifyPermission() {
    if (!('Notification' in window) || Notification.permission !== 'default') return Notification.permission || 'unsupported';
    try { return await Notification.requestPermission(); } catch (e) { return 'denied'; }
  }
  /* System notification, only when the page is hidden (otherwise the banner is enough). Works while the browser keeps the tab alive;
     for a locked phone use the Android app. */
  function notify(title, body) {
    if (!('Notification' in window) || Notification.permission !== 'granted' || !document.hidden) return false;
    try { new Notification(title, { body, tag: 'safewalk-alert', renotify: true, requireInteraction: true }); return true; } catch (e) { return false; }
  }

  // ---------- banner ----------
  function ensureBanner() {
    if (banner) return banner;
    banner = document.createElement('div'); banner.id = 'swbanner'; banner.setAttribute('role', 'alert'); banner.setAttribute('aria-live', 'assertive');
    (document.querySelector('main') || document.body).appendChild(banner); return banner;   // anchored to the map area
  }
  function showBanner({ kind = 'danger', title, detail = '', buttons = [], autoHideMs = 0 }) {
    const b = ensureBanner(); clearTimeout(bannerTimer);
    b.className = 'on ' + kind + (kind === 'danger' ? ' pulse' : '');
    b.innerHTML = ''; const t = document.createElement('div'); t.className = 't'; t.textContent = title; b.appendChild(t);
    if (detail) { const d = document.createElement('div'); d.className = 'd'; d.textContent = detail; b.appendChild(d); }
    const acts = document.createElement('div'); acts.className = 'acts';
    buttons.forEach(x => { const btn = document.createElement('button'); btn.type = 'button'; btn.textContent = x.label; if (x.primary) btn.className = 'go'; btn.onclick = () => { if (x.keep !== true) hideBanner(); x.onClick && x.onClick(); }; acts.appendChild(btn); });
    b.appendChild(acts);
    if (autoHideMs) bannerTimer = setTimeout(hideBanner, autoHideMs);
    const first = acts.querySelector('button'); if (first && kind === 'danger') { try { first.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
  }
  function hideBanner() { clearTimeout(bannerTimer); if (banner) banner.className = ''; }
  const bannerVisible = () => !!banner && banner.classList.contains('on');

  return { EVENTS, MSG, m, configure, setLang, unlock, loadCustom, hasCustom, play, stopSound, speak, vibrate, notify, askNotifyPermission, showBanner, hideBanner, bannerVisible, config: () => cfg };
})();
