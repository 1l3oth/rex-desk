// Node 26 before 26.15.1 and the 27 alphas before 27.0.0-alpha.0.4.0 have a hole in JSON.parse (CVE-2026-143945):
// broken JSON sent to the server can crash it, or worse. Node 22 and 24 do not have it.
// https://nodejs.org/en/blog/vulnerability/december-2026-json-parse-vulnerability
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const before = (left, right) => { const at = right.findIndex((part, index) => (left[index] || 0) !== part); return at >= 0 && (left[at] || 0) < right[at]; };
export function unsafeNode(version = process.version) {
  const [, major, minor, patch, extra = ''] = /^v?(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/.exec(String(version)) || [];
  if (major === '26') return before([Number(minor), Number(patch)], [15, 1]);
  const alpha = major === '27' && `${minor}.${patch}` === '0.0' && /^alpha\.([\d.]+)$/.exec(extra);
  return Boolean(alpha) && before(alpha[1].split('.').map(Number), [0, 4, 0]);
}
export const nodeAdvice = (version = process.version) => `Node.js ${version} has a serious security hole (CVE-2026-143945). Install Node.js 24, or 26.15.1 or newer, from https://nodejs.org.`;

// Start-RexDesk.ps1 asks this way, because the server's own output goes to a file.
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href && unsafeNode()) console.log(nodeAdvice());
