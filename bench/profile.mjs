// CPU profile of this process between two moments, summed by the code that ran (temporary, for the 13 s pause).
import { Session } from 'node:inspector/promises';
import { performance } from 'node:perf_hooks';
export function profileBetween(born, fromS, toS) {
  const session = new Session(); session.connect();
  let base = 0;
  const begin = async () => { await session.post('Profiler.enable'); await session.post('Profiler.setSamplingInterval', { interval: 1000 }); base = performance.now(); await session.post('Profiler.start'); };
  const finish = async () => {
    const { profile } = await session.post('Profiler.stop');
    const byId = new Map(profile.nodes.map(node => [node.id, node])), parent = new Map();
    for (const node of profile.nodes) for (const child of node.children || []) parent.set(child, node.id);
    const name = node => `${node.callFrame.functionName || '(anon)'} ${node.callFrame.url.replace(/^.*\/(src|node_modules)\//, '$1/').replace(/^file:\/\/.*\//, '')}:${node.callFrame.lineNumber + 1}`;
    const own = id => { for (let at = id; at; at = parent.get(at)) { const node = byId.get(at); if (/\/src\//.test(node.callFrame.url)) return name(node); } return '(no src frame)'; };
    const outer = id => { let found = '(none)'; for (let at = id; at; at = parent.get(at)) { const node = byId.get(at); if (/\/src\//.test(node.callFrame.url)) found = name(node); } return found; };
    const windows = new Map(); let t = profile.startTime;
    profile.samples.forEach((id, index) => {
      t += profile.timeDeltas[index]; const s = (base + (t - profile.startTime) / 1000 - born) / 1000;
      const node = byId.get(id); if (/^\((idle|program|garbage collector)\)$/.test(node.callFrame.functionName) && node.callFrame.functionName !== '(garbage collector)') return;
      const slot = Math.floor(s * 2) / 2; if (!windows.has(slot)) windows.set(slot, new Map());
      const key = `${name(node)} | in ${own(id)} | from ${outer(id)}`, map = windows.get(slot); map.set(key, (map.get(key) || 0) + profile.timeDeltas[index] / 1000);
    });
    for (const [slot, map] of [...windows].sort((a, b) => a[0] - b[0])) {
      const busy = [...map.values()].reduce((a, b) => a + b, 0); if (busy < 60) continue;
      console.log('PROFILE', `${slot.toFixed(1)}s busy ${Math.round(busy)} ms`);
      for (const [key, ms] of [...map].sort((a, b) => b[1] - a[1]).slice(0, 8)) console.log('PROFILE   ', Math.round(ms), 'ms', key.slice(0, 400));
    }
  };
  const wait = ms => new Promise(resolve => setTimeout(resolve, Math.max(0, ms)));
  return wait(fromS * 1000 - (performance.now() - born)).then(begin).then(() => wait(toS * 1000 - (performance.now() - born))).then(finish).catch(error => console.log('PROFILE failed', error.message));
}
