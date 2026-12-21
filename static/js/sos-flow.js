/* One SOS workflow for every trigger (codeword, voice assistant, button): optional cancel countdown -> latest GPS -> message with a
   Google Maps link + time -> /api/sos -> an honest status screen. Never says "sent" unless the server says the SMS provider accepted it. */
const SWSOS = (() => {
  const A = SWAlerts, esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let box = null, timer = null, active = false;
  const modal = () => {
    if (box) return box; box = document.createElement('div'); box.id = 'sosflow'; box.className = 'rmodal'; box.setAttribute('role', 'alertdialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-labelledby', 'sft');
    box.innerHTML = '<div class="rbox"><h2 id="sft"></h2><div id="sfb"></div></div>'; document.body.appendChild(box); return box;
  };
  const close = () => { clearInterval(timer); timer = null; active = false; if (box) box.classList.remove('on'); A.stopSound(); };
  const body = html => { modal().classList.add('on'); modal().querySelector('#sfb').innerHTML = html; };
  const title = t => { modal().querySelector('#sft').textContent = t; };

  function gps(ms) { return new Promise(ok => { if (!navigator.geolocation) return ok(null); navigator.geolocation.getCurrentPosition(p => ok({ lat: p.coords.latitude, lon: p.coords.longitude }), () => ok(null), { enableHighAccuracy: true, timeout: ms, maximumAge: 30000 }); }); }
  async function position() {                                   // latest available fix: live monitor -> simulated walker -> GPS -> last known
    const S = window.SWSafety, fresh = S && S.last && Date.now() - S.last.t < 90000 ? S.last : null;
    if (fresh) return { lat: fresh.lat, lon: fresh.lon };
    if (typeof Wk !== 'undefined' && Wk && Wk.sim && typeof SP !== 'undefined') { const p = locate(SP, Wk.m).p; return { lat: p[0], lon: p[1] }; }
    return (await gps(6000)) || (S && S.last ? { lat: S.last.lat, lon: S.last.lon } : null);
  }
  const phones = () => (typeof contacts !== 'undefined' ? contacts.map(c => c.p) : []);
  const localText = (kind, pos) => {                              // used only if the server can't be reached
    const link = pos ? `https://maps.google.com/?q=${pos.lat.toFixed(5)},${pos.lon.toFixed(5)}` : '(location unavailable)', when = new Date().toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
    return kind === 'codeword' ? `EMERGENCY! I need help. My SafeWalk emergency codeword has been activated. My latest available location is: ${link}. Time: ${when}. Please contact me immediately.`
      : kind === 'location' ? `SafeWalk: I'm sharing my location with you: ${link}. Sent at ${when}.` : `SafeWalk SOS: I need immediate help. My current location is ${link}. My emergency was triggered at ${when}.`;
  };
  function resultHtml(r, pos) {
    const nums = (r.numbers || phones()).filter(Boolean), msg = r.message, enc = encodeURIComponent(msg);
    const status = r.status === 'sent' ? `<div class="st ok">Alert sent to ${r.sent} of ${r.recipients} contact${r.recipients === 1 ? '' : 's'}.</div>`
      : r.status === 'demo' ? '<div class="st warn">Nothing was sent automatically: this SafeWalk server has no SMS service set up. Send it yourself with the buttons below.</div>'
      : r.status === 'failed' ? '<div class="st bad">The SMS service did not accept the message. Contact them another way with the buttons below.</div>'
      : '<div class="st bad">Could not reach SafeWalk, so nothing was sent. Use the buttons below.</div>';
    return `${status}<div class="cap">${pos ? 'Location included: ' + esc(pos.lat.toFixed(5) + ', ' + pos.lon.toFixed(5)) : 'Your location could not be determined.'}</div>
      <div class="acts">${r.status === 'sent' ? '' : `<a class="btn2 go" style="background:var(--gold);color:#241a00" href="sms:${nums.join(',')}?body=${enc}">Open SMS</a><a class="btn2" target="_blank" rel="noopener" href="https://wa.me/?text=${enc}">WhatsApp</a>`}<a class="btn2" href="tel:112">Call 112</a>${nums[0] ? `<a class="btn2" href="tel:${esc(nums[0])}">Call contact</a>` : ''}</div>
      <div class="acts"><button type="button" id="sfcopy">Copy message</button><button type="button" id="sfclose">Close</button></div>`;
  }
  const TIPS = ['Call 112 first if you are in danger. It works without mobile data.', 'Move toward a lit, busy place: a shop, petrol pump, bus stop or hospital entrance.', 'The SMS below is already written with your location. Sending SMS works even when mobile data does not.', 'Keep your phone charged: turn on battery saver and lower the screen brightness.'];
  function queuedHtml(item, pos, msg) {
    const nums = phones().filter(Boolean), enc = encodeURIComponent(msg);
    let near = ''; try { const c = JSON.parse(localStorage.getItem('sw-last-nearby-hospital')); if (c && c.results && c.results.length) near = `<div class="cap" style="margin-top:8px"><b>Nearest hospitals from your last search:</b> ${c.results.slice(0, 3).map(x => esc(x.name) + (x.phone ? ` (<a href="tel:${esc(x.phone.replace(/[^\d+]/g, ''))}" style="color:var(--gold)">${esc(x.phone)}</a>)` : '')).join('; ')}</div>`; } catch (e) { /* none */ }
    return `<div class="st warn">You are offline. Your alert is saved on this device and will be sent automatically when you are back online. <b>Nothing has been sent yet.</b></div>
      <div class="cap" id="sfq">Status: ${esc(SWOffline.LABEL[item.status] || item.status)}</div><div class="cap">${pos ? 'Location saved: ' + esc(pos.lat.toFixed(5) + ', ' + pos.lon.toFixed(5)) : 'Your location could not be determined.'}</div>
      <div class="acts"><a class="btn2" style="background:var(--gold);color:#241a00;font-weight:700" href="tel:112">Call 112</a>${nums[0] ? `<a class="btn2" href="tel:${esc(nums[0])}">Call contact</a>` : ''}<a class="btn2" href="sms:${nums.join(',')}?body=${enc}">Open SMS</a></div>
      <div class="acts"><button type="button" id="sfcopy">Copy message</button><button type="button" id="sfclose">Close</button></div>${near}<ul class="cap" style="padding-left:18px;margin:10px 0 0">${TIPS.map(t => `<li>${esc(t)}</li>`).join('')}</ul>`;
  }
  let unsub = null;
  async function send(kind) {
    title(kind === 'location' ? 'Sharing your location' : 'Sending SOS…'); body('<div class="cap">Getting your latest location…</div>');
    const pos = await position(), payload = { kind, phones: phones(), lat: pos && pos.lat, lon: pos && pos.lon, sid: typeof Wk !== 'undefined' && Wk ? Wk.sid : undefined, journey_id: window.SWSafety ? SWSafety.jid : undefined, at: new Date().toISOString(), tz: new Date().getTimezoneOffset() };
    if (window.SWNative && SWNative.smsGranted()) {                   // Android app with SMS permission: the phone sends the SMS itself (works with no data)
      const nr = await SWNative.sendSos({ kind, lat: pos && pos.lat, lon: pos && pos.lon }), ok = nr.result === 'dev_pending', nums = phones().filter(Boolean);
      title(ok ? 'SOS handed to your phone' : 'SOS not sent automatically');
      body(`<div class="st ${ok ? 'warn' : 'bad'}">${ok ? 'Your phone is sending the SMS to your contacts now. The real result (sent, delivered or failed) is recorded under Account → SOS history.' : 'The phone could not send it automatically. Use the buttons below.'}</div>
        <div class="cap">${pos ? 'Location included: ' + esc(pos.lat.toFixed(5) + ', ' + pos.lon.toFixed(5)) : 'Your location could not be determined.'}</div><div class="acts"><a class="btn2" href="tel:112">Call 112</a>${nums[0] ? `<a class="btn2" href="tel:${esc(nums[0])}">Call contact</a>` : ''}<a class="btn2" href="sms:${nums.join(',')}?body=${encodeURIComponent(nr.message || '')}">Open SMS</a></div><div class="acts"><button type="button" id="sfclose">Close</button></div>`);
      box.querySelector('#sfclose').onclick = close; active = false; return { status: 'native' };
    }
    let r = null;
    if (SWOffline.online()) {
      try {
        const res = await fetch('/api/sos', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-SafeWalk': '1' }, body: JSON.stringify(payload) });
        const d = await res.json().catch(() => ({})); r = res.ok ? d : { status: 'error', message: localText(kind, pos), recipients: 0, sent: 0, error: d.error };
      } catch (e) { r = null; }                                       // network failure: fall through to the offline queue
    }
    if (!r) {                                                         // offline or unreachable: queue it, never pretend it was sent
      const msg = localText(kind, pos), item = SWOffline.enqueue(payload); title('Offline: SOS saved, not sent yet'); body(queuedHtml(item, pos, msg));
      const upd = () => { const cur = SWOffline.list().find(x => x.id === item.id), el = box && box.querySelector('#sfq'); if (el && cur) el.textContent = 'Status: ' + (SWOffline.LABEL[cur.status] || cur.status); };
      if (unsub) unsub(); unsub = SWOffline.onChange(upd); SWOffline.flush();
      box.querySelector('#sfclose').onclick = () => { if (unsub) { unsub(); unsub = null; } close(); };
      box.querySelector('#sfcopy').onclick = async () => { try { await navigator.clipboard.writeText(msg); toast('Message copied.'); } catch (e) { toast('Copy is not available here.'); } };
      active = false; return { status: 'queued' };
    }
    title(r.status === 'sent' ? (kind === 'location' ? 'Location shared' : 'SOS sent') : kind === 'location' ? 'Location not sent yet' : 'SOS not sent automatically');
    body(resultHtml(r, pos) + (r.error ? `<div class="cap">${esc(r.error)}</div>` : ''));
    box.querySelector('#sfclose').onclick = close;
    box.querySelector('#sfcopy').onclick = async () => { try { await navigator.clipboard.writeText(r.message); toast('Message copied.'); } catch (e) { toast('Copy is not available here.'); } };
    active = false; return r;
  }
  /* trigger({source:'codeword'|'assistant'|'button', immediate}) */
  function trigger(o = {}) {
    if (active) return; active = true;
    const secs = o.immediate ? 0 : Math.max(0, Math.min(30, Number.isFinite(A.config().sos_cancel_seconds) ? A.config().sos_cancel_seconds : 5)), kind = o.source === 'codeword' ? 'codeword' : o.source === 'assistant' ? 'assistant' : 'button';
    A.play('emergency'); A.vibrate([400, 150, 400]);
    if (secs === 0) return send(kind);
    let left = secs; title('SOS activated');
    const draw = () => body(`<div class="cap">${o.source === 'codeword' ? 'Your emergency codeword was heard.' : o.source === 'assistant' ? 'You asked the assistant for SOS.' : 'SOS was requested.'} Your contacts will be alerted with your location in:</div><div class="big" role="timer" aria-live="assertive">${left}</div>
      <div class="acts"><button type="button" class="go" id="sfcancel" style="font-size:18px;padding:14px">Cancel, I'm safe</button><button type="button" class="sos" id="sfnow" style="font-size:18px;padding:14px">Send now</button></div>`);
    draw(); box.querySelector('#sfcancel').focus();
    const wire = () => { box.querySelector('#sfcancel').onclick = () => { close(); toast('SOS cancelled. Nothing was sent.'); }; box.querySelector('#sfnow').onclick = () => { clearInterval(timer); send(kind); }; };
    wire();
    timer = setInterval(() => { left--; if (left <= 0) { clearInterval(timer); send(kind); } else { box.querySelector('.big').textContent = left; } }, 1000);
  }
  const share = () => { if (active) return; active = true; return send('location'); };
  return { trigger, share, close, position };
})();
