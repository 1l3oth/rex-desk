(() => {
  // One report at a time: while the server opens the desk (a one-time compact can take minutes) a report waits for it, and a
  // new one every 15 s would fill the browser's few connections, so the start screen could no longer ask how far it is.
  let pending = false, again = false;
  // Leaving the page always reports at once: it is the last chance.
  const send = (event) => {
    if (pending && event?.type !== 'pagehide') { again = true; return; }
    pending = true; again = false;
    const focused = document.visibilityState === 'visible' && document.hasFocus();
    fetch('/api/presence', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-rex-desk': '1' }, body: JSON.stringify({ focused, view: window.rexView || '' }), keepalive: true })
      .catch(() => {})
      .finally(() => { pending = false; if (again) send(); });
  };
  for (const name of ['focus', 'blur', 'visibilitychange', 'pagehide']) window.addEventListener(name, send);
  window.rexPresence = send;
  setInterval(send, 15000); send();
})();
