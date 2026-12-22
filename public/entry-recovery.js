// A cached page can point to a retired bundle during deployment. Reload the
// whole page once so the app and the lazy admin view use the same modules.
(() => {
  const entry = document.querySelector('script[type="module"][src^="/assets/index-"]');
  const root = document.getElementById('root');
  if (!entry || !root) return;

  const retryKey = 'naijapages:entry-retry';
  entry.addEventListener('load', () => {
    try { sessionStorage.removeItem(retryKey); } catch { /* Storage is optional. */ }
  }, { once: true });
  entry.addEventListener('error', () => {
    if (root.hasChildNodes()) return;
    try {
      if (!sessionStorage.getItem(retryKey)) {
        sessionStorage.setItem(retryKey, '1');
        location.reload();
        return;
      }
    } catch { /* Without storage, only offer a manual retry. */ }

    const message = document.createElement('p');
    message.textContent = 'NaijaPages could not load. Check your connection and try again.';
    const reload = document.createElement('button');
    reload.textContent = 'Reload page';
    reload.addEventListener('click', () => location.reload());
    root.append(message, reload);
  }, { once: true });
})();
