// Service workers only run on https (or this computer), so on plain http the phone can add it to the home screen but has no offline page.
if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
  navigator.serviceWorker.addEventListener('message', event => {
    const hash = event.data?.type === 'rex-open' ? String(event.data.hash || '') : '';
    if (/^#\/[a-z]+(\/[^\s]*)?$/.test(hash) && location.hash !== hash) location.hash = hash;
  });
  // A tapped notice whose chat was lost on the way (the phone went through sign-in first): sw.js kept it, so open it now.
  navigator.serviceWorker.ready.then(reg => (navigator.serviceWorker.controller || reg.active)?.postMessage({ type: 'rex-opening' })).catch(() => {});
}
