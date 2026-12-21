/* Connects the existing SafeWalk map app to the signed-in account.
   - Shows the account link.
   - Emergency contacts used by SOS/Guardian come from the database (not just localStorage) when signed in.
   Anonymous visitors keep the original localStorage behaviour, so the app still works without an account. */
(async () => {
  const link = document.getElementById('acct');
  let me = null;
  try { const r = await fetch('/api/auth/me', { credentials: 'same-origin' }); me = await r.json(); } catch (e) { /* offline or server down: stay anonymous */ }
  if (!me || !me.user) { link.href = '/login?next=' + encodeURIComponent(location.pathname + location.search); return; }
  link.textContent = me.user.name.split(' ')[0]; link.href = '/account'; link.title = 'Your account';
  window.SW_ACCOUNT = me;

  const hdr = { 'Content-Type': 'application/json', 'X-SafeWalk': '1' };
  const call = (m, u, b) => fetch(u, { method: m, credentials: 'same-origin', headers: hdr, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ ok: r.ok, d: await r.json().catch(() => ({})) }));
  let server = me.contacts.map(c => ({ id: c.id, n: c.name, p: c.phone }));

  // One-time import of contacts that were saved in this browser before the user had an account
  try {
    const local = JSON.parse(localStorage.getItem('sw-contacts') || '[]');
    for (const c of local) {
      if (server.length >= 5 || !c.p || server.some(s => s.p === c.p)) continue;
      const r = await call('POST', '/api/contacts', { name: c.n || c.p, phone: c.p, relationship: 'other' });
      if (r.ok) server.push({ id: r.d.id, n: r.d.name, p: r.d.phone });
    }
    localStorage.removeItem('sw-contacts');
  } catch (e) { /* storage unavailable */ }

  // Replace the two storage functions defined in index.js
  loadContacts = () => { contacts = server.map(c => ({ n: c.n, p: c.p })); };
  saveContacts = async () => {
    const want = contacts.slice(); let failed = null;
    for (const s of server.filter(s => !want.some(w => w.p === s.p))) {            // removed in the SOS dialog
      if (server.length <= 1) { failed = 'Keep at least one emergency contact.'; break; }
      const r = await call('DELETE', '/api/contacts/' + s.id); if (r.ok) server = server.filter(x => x.id !== s.id); else failed = r.d.error;
    }
    for (const w of want.filter(w => !server.some(s => s.p === w.p))) {              // added in the SOS dialog
      const r = await call('POST', '/api/contacts', { name: w.n || w.p, phone: w.p, relationship: 'other' });
      if (r.ok) server.push({ id: r.d.id, n: r.d.name, p: r.d.phone }); else failed = r.d.error;
    }
    loadContacts(); sosLinks();
    if (failed) toast(failed);
  };
  loadContacts(); sosLinks();
})();
