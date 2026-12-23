// The last look before the Mac version goes out: it was built and clicked through. Usage: node scripts/click-app/ready.mjs
// Only with WITHOUT_MAC_CLICKS=true (an input of the Desktop installers run) may one thing be missing: a Mac click test that
// GitHub never gave a machine. A Mac test that started, failed, ran out of time or was cancelled by a person always stops it.
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const MAC = 'click-macos';
// GitHub calls a job it never gave a machine "abandoned" in needs, and "cancelled" in the list of jobs.
const DROPPED = ['cancelled', 'abandoned'];
export const neverGotAMachine = (job, notes) => job?.conclusion === 'cancelled' && !job.runner_id && !job.runner_name && !job.steps?.length
  && notes.some(note => /not acquired by runner/i.test(note.message || ''));
export function decide({ results, allowed, noMac }) {
  const missing = Object.entries(results).filter(([, result]) => result !== 'success').map(([job, result]) => `${job}: ${result}`);
  if (!missing.length) return { go: true, say: 'The Mac app was built and clicked through.' };
  if (allowed && noMac && missing.length === 1 && DROPPED.includes(results[MAC])) return { go: true, untested: true, say: 'Mac clicks not tested: GitHub had no free Mac. The Mac version goes on without them, as the person who started the run chose.' };
  return { go: false, say: `The Mac version is not ready to go out. ${missing.join(', ')}.` };
}

async function main() {
  const { GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: run, GITHUB_RUN_ATTEMPT: attempt, GITHUB_TOKEN: token, NEEDS, WITHOUT_MAC_CLICKS } = process.env;
  const results = Object.fromEntries(Object.entries(JSON.parse(NEEDS)).map(([job, { result }]) => [job, result])), allowed = WITHOUT_MAC_CLICKS === 'true';
  const ask = async route => {
    const response = await fetch(`https://api.github.com/repos/${repo}/${route}`, { headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${route}`);
    return response.json();
  };
  let noMac = false;
  if (allowed && DROPPED.includes(results[MAC])) {
    const job = (await ask(`actions/runs/${run}/attempts/${attempt}/jobs?per_page=100`)).jobs.find(item => item.name === 'click macos');
    noMac = Boolean(job) && neverGotAMachine(job, await ask(`check-runs/${job.id}/annotations`));
  }
  const { go, untested, say } = decide({ results, allowed, noMac });
  console.log(`${go ? untested ? '::warning::' : '' : '::error::'}${say}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${say}\n`);
  if (!go) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
