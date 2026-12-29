import { hideSecrets } from './hide-secrets.js';
import { gitLimit } from './processes.js';

const clean = line => hideSecrets(line.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s'"]+/gi, '(address)')).replace(/\b(?=\w*\d)\w{32,}\b/g, '…').trim().slice(0, 240);
const NOISE = /^(?:npm (?:err!|error)|husky\b|hint:|to \S+$|> |error: failed to push some refs)/i;
const BAD = /\b(?:error|fail(?:ed|ure|s)?|fatal|not ok|cannot|missing|refused|denied)\b|[✖✗×]/i, NONE = /\b(?:0|no) (?:errors?|fail(?:ed|ures?)|problems?)\b|\bfail(?:ed|ures?)?:? 0\b/i;
// Test runners mark each line: one marked as failed comes first, one marked as passed only when it also counts failures ("✔ 12 passed, ✖ 3 failed"),
// and a total ("✖ 1 problem") only when no line names the error itself.
const PASSED = /^(?:[✔✓√]|ok\b)/i, FAILED = /^(?:[✖✗×]|not ok\b)/i, TOTAL = /^[✖✗×]\s*\d+ (?:problems?|errors?|fail\w*|tests?)\b/i, MIXED = /[✖✗×]|\b[1-9]\d* (?:\w+ )?(?:fail\w*|errors?|problems?)\b/i;
const tidy = text => String(text || '').replace(/\u001b\[[0-9;]*[a-z]/gi, '').split(/\r?\n/).map(line => line.trim()).filter(line => line && !NOISE.test(line));

// Why a git push failed, in one line for the person. A project's own checks (its pre-push hook) print to stdout, which git's error leaves out;
// git itself adds only "failed to push some refs" after them, with no "! [...]" or "fatal:" line.
export function pushProblem(error, target) {
  const out = tidy(error.stdout), err = tidy(error.stderr), refused = err.find(line => line.startsWith('! ['));
  const useful = all => {
    const lines = all.filter(line => !PASSED.test(line)), named = lines.filter(line => !TOTAL.test(line));
    return clean(named.find(line => FAILED.test(line)) || named.find(line => BAD.test(line) && !NONE.test(line)) || all.find(line => PASSED.test(line) && MIXED.test(line)) || lines.find(line => TOTAL.test(line)) || lines.at(-1) || '');
  };
  if (error.killed && error.signal) { const last = clean([...err, ...out].at(-1) || ''); return `The push to ${target} was not done after ${gitLimit(['push']) / 60000} minutes, so it was stopped. The checks this project runs before a push count in that time.${last ? ` The last thing it said: ${last}` : ''}`; }
  if (refused && /^! \[rejected\]/.test(refused)) return `${target} has commits this branch does not have. Rebase onto origin/${target} (git fetch, then git rebase origin/${target}), then push again.`;
  if (refused) { const said = err.filter(line => /^remote:/.test(line)).map(line => line.replace(/^remote:\s*/, '')).filter(Boolean); return `The push to ${target} was refused: ${said.length ? useful(said) : clean(refused)}`; }
  const fatal = err.find(line => /^fatal:/.test(line)); if (fatal) return `The push to ${target} did not work: ${clean(fatal.replace(/^fatal:\s*/, ''))}`;
  const missing = err.find(line => /^error: src refspec /.test(line)); if (missing) return `The push to ${target} did not work: ${clean(missing.replace(/^error:\s*/, ''))}`;
  if (/failed to push some refs/.test(error.stderr || '')) { const said = useful([...out, ...err]); return `The check this project runs before a push failed, so nothing was pushed to ${target}. ${said ? `It said: ${said}` : 'It did not say why.'}`; }
  return `The push to ${target} did not work: ${useful([...err, ...out]) || clean(String(error.message).split('\n')[0])}`;
}
