let defsAdded = false;
function addDefs() {
  if (defsAdded || typeof document === 'undefined') return;
  defsAdded = true;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', '0'); svg.setAttribute('height', '0'); svg.setAttribute('aria-hidden', 'true'); svg.classList.add('rex-core-defs');
  svg.innerHTML = '<defs><radialGradient id="rex-core-orb" cx="40%" cy="35%"><stop offset="0" class="rc-s0"/><stop offset=".38" class="rc-s1"/><stop offset="1" class="rc-s2"/></radialGradient></defs>';
  (document.body || document.documentElement).append(svg);
}

const MOONS = [[40, 5.2], [46, 4], [34, 3.6], [46, 3.4], [40, 3]];

export function rexCore(size = 'sm', agents = 3) {
  addDefs();
  const count = Math.max(1, Math.min(5, Number(agents) || 1));
  const moons = MOONS.slice(0, count).map(([radius, dot], index) =>
    `<i class="rc-orbit rc-o${index}" aria-hidden="true"><svg viewBox="0 0 100 100"><circle class="rc-moon" cx="50" cy="${50 - radius}" r="${dot}"/></svg></i>`).join('');
  const glow = '<i class="rc-glow" aria-hidden="true"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="30"/></svg></i>';
  return `<span class="av rex-core ${size}" role="img" aria-label="Rex Agent">${glow}<svg viewBox="0 0 100 100" aria-hidden="true">
    <circle class="rc-ring" cx="50" cy="50" r="40"/><circle class="rc-orb" cx="50" cy="50" r="25"/></svg>${moons}</span>`;
}
