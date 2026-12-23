// Usage: node scripts/click-app/report.mjs <run number> <new folder>. Fetches only the small result files of a Desktop installers run
// and writes result.html (one page with every picture in it), then prints one line for each system.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const NAMES = { windows: 'Windows', linux: 'Linux', macos: 'Mac' };
const safe = text => String(text ?? '').replace(/[&<>"]/g, letter => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[letter]);

// A system passed only when each of its jobs did; a job GitHub never gave a machine to is "not tested", not a failure of the app.
export function verdict(jobs, result) {
  if (jobs.some(job => job.conclusion === 'failure')) return 'failed';
  if (jobs.length && jobs.every(job => job.conclusion === 'success') && result?.passed) return 'passed';
  return 'not tested';
}
export function read(run, folder) {
  return Object.keys(NAMES).map(system => {
    const jobs = run.jobs.filter(job => new RegExp(`^(build|try|click) ${system}\\b`).test(job.name)), home = path.join(folder, `tried-${system}`);
    const result = existsSync(path.join(home, 'result.json')) ? JSON.parse(readFileSync(path.join(home, 'result.json'), 'utf8')) : null;
    const pictures = existsSync(home) ? readdirSync(home).filter(name => name.endsWith('.png')).sort().map(name => path.join(home, name)) : [];
    const bad = result?.steps.find(step => !step.passed), stopped = jobs.find(job => job.conclusion !== 'success');
    const state = verdict(jobs, result), why = state === 'passed' ? '' : bad ? `${bad.name}: ${bad.why}` : stopped ? `the job "${stopped.name.split(' (')[0]}" ended as ${stopped.conclusion || stopped.status}` : 'no result came back';
    return { system, name: NAMES[system], state, why, steps: result?.steps || [], pictures, video: existsSync(path.join(home, 'video.webm')) };
  });
}
const unread = item => { const names = item.steps.filter(step => step.look).map(step => step.name); return names.length ? `. Picture not read, look at it: ${names.join(', ')}` : ''; };
export const line = item => `${item.name}: ${item.state}${item.why ? ` (${item.why})` : `, ${item.steps.length} of ${item.steps.length} steps`}${unread(item)}`;
export function page(title, systems) {
  const shot = (file, step) => `<figure><img src="data:image/png;base64,${readFileSync(file).toString('base64')}" alt="${safe(step?.name)}"><figcaption>${step?.passed ? '✓' : '✕'} ${safe(step?.name)}${step?.look ? ` (${safe(step.look)})` : ''}</figcaption></figure>`;
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${safe(title)}</title>
<style>:root{color-scheme:light dark}body{font:15px/1.5 system-ui;margin:0;padding:24px}h1{font-size:20px;margin:0 0 12px}h2{font-size:16px;margin:28px 0 4px}p{margin:0 0 10px}ul{margin:0;padding-left:18px}.shots{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px}figure{margin:0}img{width:100%;border:1px solid #8886;border-radius:6px}figcaption{font-size:13px}</style>
<h1>${safe(title)}</h1><ul>${systems.map(item => `<li><b>${safe(line(item))}</b></li>`).join('')}</ul>
${systems.map(item => `<h2>${item.name}: ${item.state}</h2>${item.why ? `<p>${safe(item.why)}</p>` : ''}<div class="shots">${item.pictures.map((file, at) => shot(file, item.steps[at])).join('')}</div>`).join('\n')}`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , id, folder] = process.argv;
  if (!/^\d+$/.test(id || '') || !folder) { console.error('Give the run number and a folder.'); process.exit(2); }
  mkdirSync(folder, { recursive: true });
  const run = JSON.parse(execFileSync('gh', ['run', 'view', id, '--json', 'jobs,headBranch,headSha,displayTitle'], { encoding: 'utf8' }));
  try { execFileSync('gh', ['run', 'download', id, '--pattern', 'tried-*', '--dir', folder], { stdio: 'pipe' }); } catch (error) { console.error(`No result files: ${String(error.stderr).trim()}`); }
  const systems = read(run, folder), title = `${run.displayTitle.split(' → ')[0]} from ${run.headBranch} (${run.headSha.slice(0, 7)})`;
  writeFileSync(path.join(folder, 'result.html'), page(title, systems));
  console.log([title, ...systems.map(line)].join('\n'));
}
