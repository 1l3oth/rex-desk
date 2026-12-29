(() => {
  // One report at a time: while the server opens the desk (a one-time compact can take minutes) a report waits for it, and a
  // new one every 15 s would fill the browser's few connections, so the start screen could no longer ask how far it is.
  let pending = false, again = false;
  // Leaving the page always reports at once: it is the last chance.
  const send = (event) => {
    if (pending && event?.type !== 'pagehide') { again = true; return; }
    pending = true; again = false;
    const visible = document.visibilityState === 'visible', focused = visible && document.hasFocus();
    // __rexOutOfSight: the desktop window is minimized, in the tray or behind others.
    const seen = visible && !window.__rexOutOfSight && event?.type !== 'pagehide';
    fetch('/api/presence', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-rex-desk': '1' }, body: JSON.stringify({ focused, seen, view: window.rexView || '' }), keepalive: true })
      .catch(() => {})
      .finally(() => { pending = false; if (again) send(); });
  };
  for (const name of ['focus', 'blur', 'visibilitychange', 'pagehide', 'rex-sight']) window.addEventListener(name, send);
  window.rexPresence = send;
  setInterval(send, 15000); send();
})();
