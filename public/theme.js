(() => {
  const system = matchMedia('(prefers-color-scheme: dark)');
  let preference = 'system';
  try { preference = localStorage.getItem('rex-desk-theme') || 'system'; } catch {}
  if (!['light', 'dark', 'system'].includes(preference)) preference = 'system';
  const apply = () => {
    document.documentElement.dataset.theme = preference === 'system' ? system.matches ? 'dark' : 'light' : preference;
    window.dispatchEvent(new Event('rex-theme'));
  };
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
  // Coming from the sign-in page: its open door is shown again before the start screen can be (ui/src/features/signin/walk-in.ts).
  try { if (Date.now() - JSON.parse(sessionStorage.getItem('rex-walk-in')).at < 8000) document.documentElement.classList.add('walk-in'); } catch {}
  window.rexSize = { get value() { return document.documentElement.dataset.size; }, set(value) { document.documentElement.dataset.size = value; try { localStorage.setItem('rex-desk-size', value); } catch {} } };
  // Plain lists and no motion, only when the person picks it: a computer that asks for less motion keeps the desks and loses the movement (sidebar.css).
  const calm = on => { document.documentElement.dataset.calm = on ? 'on' : 'off'; };
  try { calm(localStorage.getItem('rex-desk-calm') === 'on'); } catch { calm(false); }
  window.rexCalm = { get value() { return document.documentElement.dataset.calm === 'on'; }, set(on) { calm(on); try { localStorage.setItem('rex-desk-calm', on ? 'on' : 'off'); } catch {} window.dispatchEvent(new Event('rex-calm')); } };
  // An agent's own window follows what another window of this desk picked.
  window.addEventListener('storage', event => { if (event.key !== 'rex-desk-calm') return; calm(event.newValue === 'on'); window.dispatchEvent(new Event('rex-calm')); });
  window.rexTheme = { get preference() { return preference; }, set(value) {
    if (!['light', 'dark', 'system'].includes(value)) return;
    preference = value;
    try { localStorage.setItem('rex-desk-theme', value); } catch {}
    apply();
  } };
  system.addEventListener('change', () => { if (preference === 'system') apply(); });
  apply();
})();
