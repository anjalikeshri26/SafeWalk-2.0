/* Offline-first support: registers the service worker, keeps a local copy of the active route, queues SOS alerts that could not be
   sent and retries them when the connection returns. Every queued item shows its real status; nothing is called "sent" unless the
   server said the SMS provider accepted it. */
const SWOffline = (() => {
  const QK = 'sw-queue', RK = 'sw-active-route', listeners = new Set();
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage full or blocked */ } };
  const online = () => navigator.onLine !== false;
  if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => { /* needs https or localhost */ }));
  const saveRoute = o => write(RK, { ...o, savedAt: Date.now() });
  const loadRoute = () => { const r = read(RK, null); return r && Date.now() - r.savedAt < 6 * 3600 * 1000 ? r : null; };
  const clearRoute = () => { try { localStorage.removeItem(RK); } catch (e) { /* ignore */ } };
  const list = () => read(QK, []);
  const save = q => { write(QK, q); listeners.forEach(f => { try { f(q); } catch (e) { /* listener error */ } }); };
  function enqueue(payload) {
    const item = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), created: Date.now(), status: 'queued', tries: 0, payload };
    save([...list(), item]); return item;
  }
  let flushing = false;
  async function flush() {
    if (flushing || !online()) return; flushing = true;
    try {
      for (const it of list().filter(x => x.status === 'queued' || x.status === 'retry')) {
        let q = list(), cur = q.find(x => x.id === it.id); if (!cur) continue; cur.status = 'sending'; cur.tries++; save(q);
        let next = 'retry', result = null;
        try {
          const r = await fetch('/api/sos', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-SafeWalk': '1' }, body: JSON.stringify(it.payload) });
          const d = await r.json().catch(() => ({}));
          if (r.ok) { next = d.status === 'sent' ? 'sent' : d.status === 'failed' ? 'failed' : 'not_sent'; result = d; }
          else if (r.status >= 400 && r.status < 500) next = 'failed';              // rejected (no contacts, rate limit): retrying would not help
        } catch (e) { next = 'retry'; }
        q = list(); cur = q.find(x => x.id === it.id); if (cur) { cur.status = next; cur.result = result ? { status: result.status, sent: result.sent, recipients: result.recipients } : cur.result; save(q); }
      }
    } finally { flushing = false; }
  }
  const retryNow = id => { const q = list(), it = q.find(x => x.id === id); if (it && it.status !== 'sent') { it.status = 'queued'; save(q); flush(); } };
  const dismiss = id => save(list().filter(x => x.id !== id));
  window.addEventListener('online', flush); setInterval(() => { if (list().some(x => x.status === 'queued' || x.status === 'retry')) flush(); }, 20000); window.addEventListener('load', () => setTimeout(flush, 1500));
  const LABEL = { queued: 'Queued: will send when you are back online', sending: 'Sending…', retry: 'Retrying…', sent: 'Sent to your contacts', not_sent: 'Reached the server, but no SMS service is set up, so nothing was sent', failed: 'Could not be sent' };
  /* Remove personal data cached by this browser (call on logout / account deletion). */
  async function clear() {
    clearRoute(); try { localStorage.removeItem(QK); localStorage.removeItem('sw-cache-me'); Object.keys(localStorage).filter(k => k.startsWith('sw-last-nearby')).forEach(k => localStorage.removeItem(k)); } catch (e) { /* ignore */ }
    try { if (navigator.serviceWorker && navigator.serviceWorker.controller) navigator.serviceWorker.controller.postMessage('clear-private'); const ks = await caches.keys(); await Promise.all(ks.filter(k => k.startsWith('sw-api') || k.startsWith('sw-shell')).map(k => caches.delete(k))); } catch (e) { /* no Cache API */ }
  }
  return { online, saveRoute, loadRoute, clearRoute, enqueue, flush, list, retryNow, dismiss, clear, LABEL, onChange: f => { listeners.add(f); return () => listeners.delete(f); } };
})();
window.SWOffline = SWOffline;

/* Active-route persistence + "resume your walk" (needs the map page's globals, so it only does anything there). Installed after every
   script has loaded so no later script can overwrite the hook chain. */
function installRouteHooks() {
  if (typeof window.SWSafety === 'undefined' || !window.SWSafety.hooks) return;
  const H = window.SWSafety.hooks, ps = H.start, pe = H.end;
  H.start = () => { if (ps) ps(); try { SWOffline.saveRoute({ route: Wk.r, origin: { lat: pts[0].lat, lon: pts[0].lng }, dest: { lat: pts[1].lat, lon: pts[1].lng }, fromLabel: $('#from').value, destLabel: $('#to').value }); } catch (e) { /* route not storable */ } };
  H.end = () => { if (pe) pe(); SWOffline.clearRoute(); };
  window.addEventListener('load', () => setTimeout(() => {
    const r = SWOffline.loadRoute(); if (!r || (typeof Wk !== 'undefined' && Wk) || typeof walk !== 'function') return;
    SWAlerts.showBanner({ kind: 'warn', title: 'You have an unfinished walk', detail: `To ${r.destLabel || 'your destination'}. You can resume it, even without internet.`, buttons: [
      { label: 'Resume walk', primary: true, onClick: () => { routes = { fast: r.route, safe: r.route }; SP = mkPath(r.route); pts = [L.latLng(r.origin.lat, r.origin.lon), L.latLng(r.dest.lat, r.dest.lon)]; $('#from').value = r.fromLabel || ''; $('#to').value = r.destLabel || ''; walk(false); } },
      { label: 'Discard', onClick: () => SWOffline.clearRoute() }] });
  }, 2500));
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', installRouteHooks); else installRouteHooks();
