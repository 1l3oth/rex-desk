(() => {
  const system = matchMedia('(prefers-color-scheme: dark)');
  let preference = 'system';
  try { preference = localStorage.getItem('rex-desk-theme') || 'system'; } catch {}
  if (!['light', 'dark', 'system'].includes(preference)) preference = 'system';
  const apply = () => {
    document.documentElement.dataset.theme = preference === 'system' ? system.matches ? 'dark' : 'light' : preference;
    window.dispatchEvent(new Event('rex-theme'));
  };
  // A brand-new install is read from <html data-rex-new> (the CSP blocks inline script), so an existing person on a fresh browser keeps Midnight.
  let skin = null; try { skin = localStorage.getItem('rex-desk-skin'); } catch {}
  if (!skin) {
    if (document.documentElement.dataset.rexNew === 'true') { skin = 'waterfest'; try { localStorage.setItem('rex-desk-skin', 'waterfest'); } catch {} }
    else skin = 'midnight';
  }
  document.documentElement.dataset.skin = skin;
  window.rexSkin = { get value() { return document.documentElement.dataset.skin; }, set(value) { document.documentElement.dataset.skin = value; try { localStorage.setItem('rex-desk-skin', value); } catch {} } };
  if (new URLSearchParams(location.search).get('embed') === '1') document.documentElement.classList.add('embed');
  let size = 'compact'; try { size = localStorage.getItem('rex-desk-size') || 'compact'; } catch {}
  document.documentElement.dataset.size = size;
  window.rexSize = { get value() { return document.documentElement.dataset.size; }, set(value) { document.documentElement.dataset.size = value; try { localStorage.setItem('rex-desk-size', value); } catch {} } };
  window.rexTheme = { get preference() { return preference; }, set(value) {
    if (!['light', 'dark', 'system'].includes(value)) return;
    preference = value;
    try { localStorage.setItem('rex-desk-theme', value); } catch {}
    apply();
  } };
  system.addEventListener('change', () => { if (preference === 'system') apply(); });
  apply();
})();
