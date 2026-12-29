import { readsAhead, tidyDatabase, warmDatabase } from './db-tidy.js';
import { keepStartCopy, lookAtStartCopy } from './start-copy.js';
import { watchStalls, watchAnswers, openRequests, doing, requestName } from './stall-watch.js';
import { holdIdleConnections } from './keep-alive.js';
import { cutLog } from './cut-log.js';
import { exitLog } from './exit-log.js';
import { nodeAdvice, unsafeNode } from './node-version.js';
import { prepareNetwork } from './reach.js';
import { openDefault } from './open-default.js';
import { saveDownload, showDownload } from './downloads.js';
import { aiProvider } from './codex.js';
import { agyCommand } from './antigravity.js';
import http from 'node:http';
import { gzipSync } from 'node:zlib';
import { tailscaleAddresses } from './peers.js';
import QRCode from 'qrcode';
import { randomUUID, createHash } from 'node:crypto';
import path from 'node:path';
import { installedServer } from './disk.js';
import { Pulse, tellsCounts } from './pulse.js';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readFileSync, writeFileSync, mkdirSync, unlinkSync, existsSync, openSync, closeSync, fstatSync, createReadStream, createWriteStream, rmSync, statSync } from 'node:fs';
import { openText, Store } from './store.js';
import { Accounts, cleanEmail } from './accounts.js';
import { arriveLocked, bringLater, findCloudWorkspace } from './turso.js';
import { Updates } from './updates.js';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Desk } from './coordinator.js';
import { aboutRexDesk } from './about.js';
import { handleMcp } from './mcp.js';
import { git, resolveCommand } from './processes.js';
import { homedir } from 'node:os';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { inspectRepository, pickRepositoryFolder, cloneRepository, discoverRepositories } from './repositories.js';
import { githubAccounts, startGithubLogin, cancelGithubLogin, switchGithubAccount } from './github.js';
import { autostartStatus, repairAutostart, setAutostart } from './autostart.js';
import { issueBranch } from './branches.js';
import { profileEnvironment, discoverProfiles } from './agents.js';
import { CLI_PROVIDERS } from './cli-updates.js';
import { kindOf, mimeOf } from './files.js';
import { NEURAL_VOICES } from './voice-out.js';
import { Speaker } from './tts.js';
import { readyLines } from '../public/voice-phrases.js';
import { setupPrompt } from './setup-prompt.js';
import { fromRequest, saidBy } from './outside.js';
import { handleA2aHttp, a2aSettings, setA2a, A2aRelay } from './a2a.js';
import { PhoneRelay, phoneOffPage } from './phone-relay.js';
import { Outside } from './outside/connections.js';
import { act as outsideAct, view as outsideView } from './outside/page.js';
import { Programs } from './outside/programs.js';
import { Question } from './outside/question.js';
import { Tasks } from './outside/task.js';
import { PhoneList } from './phone-list.js';
import { doorPage, DOOR_FILES } from './phone-door.js';
import { PeerFiles, RETRY_REASONS, dataKey, servableFile, openedInside } from './peer-files.js';
import { handoffPrompt } from './handoff.js';
import { cachedTaskImage, cachedTaskMedia } from './images.js';
import { weeklyReport } from './report.js';
import { Computer } from './computer.js';
import { Voice } from './voice.js';
import { transcribeGemini, transcribeElevenLabs } from './cloud-voice.js';
import { noted } from './ai-usage/notes.js';
import { mintScribeToken } from './cloud-voice-stream.js';
const missingHeaders = (store, key) => { const why = store.cloud?.files?.why?.(key); return why ? { 'X-Rex-Missing': why.reason, ...(why.detail ? { 'X-Rex-Missing-Detail': encodeURIComponent(why.detail) } : {}) } : {}; };
const MISSING_SAYS = {
  'not-paid': ['This file is on another computer.', 'Open it there, or turn on Rex Desk Plus to open files from your other computers here.'],
  off: ['Pictures and files are left out of the cloud backup.', 'Turn them on in Settings, Cloud backup, on the computer that made it, or open it there.'],
  'not-connected': ['Cloud backup is not connected on this computer.', 'Sign in to the same Rex Desk account here, or open it on the computer that made it.'],
  'not-in-backup': ['This file is not in the cloud backup yet.', 'The computer that made it has not backed it up yet. Open it there, or try again later.'],
  changed: ['This file in your cloud copy is not the one that was saved.', 'Open it on the computer that made it.'],
  'too-big': ['This file is too big for the cloud backup.', 'Open it on the computer that made it.'],
  failed: ['Rex Desk could not download this file.', 'Try again later, or open it on the computer that made it.'],
};
// Streamed files show like media in a frame; anything else (a page, an SVG) only in a sandbox with no origin and no script.
// An agent's page may run its inline script, in a sandbox with no origin: no reach to Rex Desk or the network.
const PAGE_POLICY = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; media-src 'self' data:; font-src data:;";
const FILE_POLICY = "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; media-src 'self';";
// page: an agent's shared page brought from another computer gets the same rules as here (its script runs), or a page over the
// carry limit, streamed instead of kept, came up blank: most pages draw their content with script.
const peerSafety = (file, { page = false } = {}) => /\.(png|jpe?g|gif|webp|bmp|avif|ico|mp4|webm|mov|m4v|ogv|mp3|wav|ogg|m4a|flac|pdf)$/i.test(String(file)) ? { 'Content-Security-Policy': "frame-ancestors 'self'" } : { 'Content-Security-Policy': page && /\.html?$/i.test(String(file)) ? PAGE_POLICY : FILE_POLICY };
const escapeHtml = text => String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
function signInPage(response) {
  response.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" });
  return response.end('<!doctype html><meta charset="utf-8"><body style="margin:0;display:grid;place-items:center;min-height:100vh;font:15px/1.6 system-ui,sans-serif;background:#16181d;color:#e6e8eb;text-align:center;padding:24px"><div style="max-width:440px"><p style="font-size:17px;font-weight:600;margin:0 0 8px">This page opens from Rex Desk.</p><p style="margin:0;color:#aab0ba">Close this window and open the page again from its chat in Rex Desk.</p></div></body>');
}
const NO_DRIVE = 'The drive with the files of Rex Desk cannot be reached. Check that it is connected, then try again.';
const folderHere = (store, name) => { try { return store.media(name); } catch { return ''; } };
function sendKept(response, name, data, headers = {}) {
  response.writeHead(200, { 'Content-Type': mime[path.extname(name).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Length': data.length, ...headers });
  response.end(data);
}
const asDownload = name => ({ 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name.replace(/^\d{10,}-/, ''))}` });
function missingPage(response, store, key, peerFiles = null, { download = false } = {}) {
  const why = store.cloud?.files?.why?.(key), peer = peerFiles?.say?.(key) || '';
  // What the computer that has it said comes first: it is the real reason (that computer is off, the file is too large).
  const [title, body] = peer ? ['This file is on your other computer.', peer] : MISSING_SAYS[why?.reason] || ['This file is not on this computer yet.', 'It was made on your other computer. It arrives here once both computers are connected through your Rex Desk account. Open it on the computer that made it, or try again later.'];
  // A Download asks for the file itself: a page here would only be a failed download the window drops without a word (L824),
  // so it gets the reason as words the app shows.
  if (download) {
    const said = peerFiles?.why?.(key), name = path.basename(key).replace(/^\d{10,}-/, '');
    response.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...missingHeaders(store, key) });
    return response.end(JSON.stringify({ error: `${title} ${body}`, title, body, name, ...(said ? { reason: said.reason, holder: said.holder || '', size: said.size || 0, retry: RETRY_REASONS.includes(said.reason) } : {}) }));
  }
  response.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", ...missingHeaders(store, key) });
  return response.end(`<!doctype html><meta charset="utf-8"><body style="margin:0;display:grid;place-items:center;min-height:100vh;font:15px/1.6 system-ui,sans-serif;background:#16181d;color:#e6e8eb;text-align:center;padding:24px"><div style="max-width:440px"><p style="font-size:17px;font-weight:600;margin:0 0 8px">${escapeHtml(title)}</p><p style="margin:0;color:#9aa3b1">${escapeHtml(body)}</p>${why?.detail ? `<p style="margin:12px 0 0;color:#6b7380;font-size:13px">${escapeHtml(why.detail)}</p>` : ''}</div></body>`);
}
// Over the phone relay the whole desk goes on every change: an agent's full instructions and a task's raw tracker copy are never shown
// by the page, and together they were about a fifth of it (8.8 MB on a busy desk), enough to push a phone's read past its limit.
// Which phone waits, and its number, is for the window on this computer only.
const relaySlim = (snapshot, from = '') => ({ ...(snapshot.database?.lock ? { database: { ...snapshot.database, lock: { ...snapshot.database.lock, from, ...(snapshot.database.lock.stopped ? { stopped: { ...snapshot.database.lock.stopped, id: '' } } : {}) } } } : {}), phones: snapshot.phones && { ...snapshot.phones, pending: [] }, runs: (snapshot.runs || []).map(({ instructions, ...run }) => run), tasks: (snapshot.tasks || []).map(({ raw, ...task }) => task) });

export const LOCAL_VOICE_WAIT_MS = 20000;
// ffmpeg (REX_FFMPEG or PATH, not bundled) only turns Telegram voice notes (Ogg/Opus) into WAV; without it they are posted as audio.
let ffmpegChecked;
function ffmpegPath() {
  if (ffmpegChecked !== undefined) return ffmpegChecked;
  const candidate = process.env.REX_FFMPEG || 'ffmpeg';
  try { execFileSync(candidate, ['-version'], { stdio: 'ignore', windowsHide: true }); ffmpegChecked = candidate; } catch { ffmpegChecked = ''; }
  return ffmpegChecked;
}
import { ORBIT_URL, orbitDeviceStart, orbitDevicePoll } from './orbit.js';
import { catalog as connectorCatalog, connections as connectionList, connector as connectorOf } from './connectors.js';
import { readyCatalog, catalogItem, catalogItemByUrl, probe as probeConnector, saveConnector, catalogConnections, removeCatalogConnection } from './connector-catalog.js';
import { TelegramBridge } from './telegram.js';
import { AgentBots } from './agent-bots.js';
import { dropBugBot } from './bot-use.js';
import { addressOf } from './mcp-signin.js';
import { BRIDGE_PATH, handleBridge } from './mcp-bridge.js';
import { onlyHello } from './ready-programs.js';
import { bridgeOff, signFixed } from './outside/fixed.js';
import { bridgeWatch, held, signMarked, stepGate } from './outside/mark.js';
import { removeJevAnywhere } from './anywhere.js';
import { Awake, keepInMemory } from './awake.js';
import { scanRoots } from './placement.js';
import { tursoSignIn, provisionDatabase } from './turso-setup.js';
import { followDataMove, followMemoryMove, planDataMove, moveMedia, folderStatus, memoryFolder } from './folders.js';
import { readdirSync } from 'node:fs';
import { knowledgeGraph, memoryGraph } from './knowledge.js';
import { BackoffPoll } from './poll-backoff.js';
import { FeatureFlags } from './feature-flags.js';
import { officialBuild } from './build-info.js';
import { feedbackSender } from './orbit-feedback.js';
import { DoorCalls, accountSignIn, accountDatabase, unreached, accountFlags, publicFlags, accountMe, accountSigning, accountRevokeAll, keptToken, stillSignedIn, billingCheckout, billingOffer, billingOfferClose, billingPortal, billingPack, billingPackQuote, billingDetails, accountComputers, studyAddress, STUDY_SITE, ACCOUNT_API } from './rexdesk-account.js';
import { AccountDoor, DOOR_CALLS, firstVisit, refusal, strange } from './account-door.js';
import { READING, saidNo, Signing, SIGNING_CALLS } from './signing.js';
import { DOOR_PROOF, JOIN_CALLS, JoinCalls } from './join-calls.js';
import { LOCK_CALLS, LockCalls } from './lock-calls.js';
import { createSurvey } from './survey.js';
import { bridge } from './local-ai.js';
import { marketList, setToolOff, setItemTeam, setHookTeam, addTeamHook, removeTeamHook, placeInstalled, HOOK_EVENTS_OK } from './market.js';
import { devSkipSetup } from './dev-setup.js';
import { allChatLinks, copiedLinks } from './chat-links.js';
import { chatPage, chatSteps } from './chat-page.js';

const exec = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// The installed app is not a Git checkout: it never asks Git while the server loads and never updates this way.
const startedCode = process.env.REX_DESK_VERSION ? '' : readCode();
function readCode() { try { return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } }
function codeVersion() { return startedCode; }
const mime = { '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.jpeg': 'image/jpeg', '.pdf': 'application/pdf', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.json': 'application/json; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.csv': 'text/plain; charset=utf-8', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp', '.webm': 'video/webm', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.zip': 'application/zip', '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
// Over Tailscale a large answer such as /api/state goes compressed (about a tenth), so a slow relay does not cut it off half way.
const json = (response, code, data) => {
  const text = JSON.stringify(data);
  if (response.rexRemote && text.length > 16384 && /\bgzip\b/i.test(String(response.req?.headers['accept-encoding'] || ''))) {
    response.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' }); return response.end(gzipSync(text));
  }
  response.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); response.end(text);
};
// The ETag is a short hash: /state (~855 KB) comes back 304 when nothing changed, so a phone on a slow relay stops re-downloading it.
const jsonCached = (response, request, code, data) => {
  const text = JSON.stringify(data), etag = `"${createHash('sha1').update(text).digest('base64').slice(0, 22)}"`;
  if (String(request.headers['if-none-match'] || '') === etag) { response.writeHead(304, { ETag: etag, 'Cache-Control': 'no-store' }); return response.end(); }
  if (response.rexRemote && text.length > 16384 && /\bgzip\b/i.test(String(request.headers['accept-encoding'] || ''))) {
    response.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ETag: etag, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' }); return response.end(gzipSync(text));
  }
  response.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ETag: etag }); response.end(text);
};
// The service worker (public/sw.js) names its cache after the running build written in here, so a release drops the old cache; the worker itself is served no-cache.
function buildToken() { return process.env.REX_DESK_VERSION || codeVersion() || 'dev'; }
// The new look (ui/, built by npm run build:ui into public/app): hashed files, so they can be cached for good.
const NEW_LOOK_ASSET = /^\/app\/assets\/[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*\.(?:js|css|woff2|svg|png)$/;
const NEW_LOOK_MISSING = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Rex Desk</title></head><body><main><h1>Rex Desk is not built yet</h1><p>Run <code>npm run build:ui</code> once, then reload.</p></main></body></html>';
// Pages and language files stay out of the phone's saved set (a page carries the sign-in state; a language file may be fixed mid-release).
let appAssetList;
function appAssets() {
  if (appAssetList) return appAssetList;
  const files = new Set(['/offline.html', '/manifest.webmanifest', '/favicon.svg', '/icon-180.png', '/icon-192.png', '/icon-512.png',
    '/vendor/three/three.module.js', '/vendor/three/three.core.js', '/vendor/driver/driver.js.mjs', '/vendor/driver/driver.css']);
  try { for (const name of readdirSync(path.join(root, 'public'))) if (/\.(?:js|css)$/.test(name) && name !== 'sw.js') files.add('/' + name); } catch {}
  try { for (const name of readdirSync(path.join(root, 'public', 'guides'))) if (/\.(?:js|css)$/.test(name)) files.add('/guides/' + name); } catch {}
  try { for (const name of readdirSync(path.join(root, 'public', 'fonts'))) if (name.endsWith('.woff2')) files.add('/fonts/' + name); } catch {}
  try { for (const name of readdirSync(path.join(root, 'public', 'app', 'assets'))) if (NEW_LOOK_ASSET.test('/app/assets/' + name)) files.add('/app/assets/' + name); } catch {}
  appAssetList = [...files];
  return appAssetList;
}
function serveServiceWorker(request, response) {
  let body;
  try { body = readFileSync(path.join(root, 'public', 'sw.js'), 'utf8').replace('__REX_BUILD__', buildToken()).replace("['__REX_PRECACHE__']", JSON.stringify(appAssets())); }
  catch { return json(response, 404, { error: 'Page not found.' }); }
  response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/', 'X-Content-Type-Options': 'nosniff' });
  response.end(body);
}
async function rawBody(request, limit = 20 * 1024 * 1024) {
  const chunks = []; let size = 0;
  for await (const chunk of request) { size += chunk.length; if (size > limit) throw new Error('Recording is too long.'); chunks.push(chunk); }
  return Buffer.concat(chunks);
}
async function body(request, limit = 2 * 1024 * 1024) {
  // Put together as bytes first: a letter of Khmer or Korean can lie on the border of two chunks.
  const chunks = []; let size = 0;
  for await (const chunk of request) { size += chunk.length; if (size > limit) throw new Error(`Request exceeds ${Math.round(limit / 1048576)} MB.`); chunks.push(chunk); }
  const input = Buffer.concat(chunks).toString('utf8');
  try { return input ? JSON.parse(input) : {}; } catch { throw new Error('Request body must be JSON.'); }
}
// ?talk=1 is a page counted in messages (chat-page.js); without it the newest rows of any kind, as older windows ask.
const chatRows = (store, runId, url) => {
  const number = name => Math.max(0, Math.floor(Number(url.searchParams.get(name)) || 0));
  if (number('to')) return chatSteps(store.db, runId, number('from'), number('to'));
  return url.searchParams.has('talk') ? chatPage(store.db, runId, { before: number('before'), newest: historyLimit(url, 60), since: number('since') }) : store.events(runId, { visible: true, limit: historyLimit(url) });
};
// Newest 500 messages (200 for a group chat) unless the page asks for more, like "Show in chat" of an old pin.
const historyLimit = (url, fallback = 500) => Math.min(20000, Math.max(1, Number(url.searchParams.get('limit')) || fallback));
// Stream through one open handle capped at the size read there, so a file that grows or is swapped never sends more than checked (413 over max).
// verify(fd) checks the opened file itself (peer files), so a link swapped after a path check sends nothing.
// The file window asks with ?v=<modified time>; a changed file gets a new address, so the same version opens again from the browser's cache.
const rawCache = (url, file) => { try { return url.searchParams.get('v') === String(statSync(file).mtimeMs) ? 'private, max-age=86400, immutable' : 'no-store'; } catch { return 'no-store'; } };
export function serveFile(request, response, file, { sandbox = false, download = false, cache = 'no-store', frame = false, type: forced = '', max = Infinity, verify = null } = {}) {
  let fd; try { fd = openSync(file, 'r'); } catch (error) { if (error.code === 'EISDIR') return json(response, 404, { error: 'That is a folder, not a file.' }); throw error; }
  let stat; try { stat = fstatSync(fd); } catch (error) { closeSync(fd); throw error; }
  if (!stat.isFile()) { closeSync(fd); return json(response, 404, { error: 'That file is not on this computer.' }); }
  let trusted = true; if (verify) { try { trusted = Boolean(verify(fd)); } catch { trusted = false; } }
  if (!trusted) { closeSync(fd); return json(response, 404, { error: 'That file is not on this computer.' }); }
  if (stat.size > max) { closeSync(fd); response.setHeader('X-Rex-File-Size', String(stat.size)); return json(response, 413, { error: 'That file is too large to pass to another computer.', size: stat.size }); }
  const type = forced || mime[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const headers = { 'Content-Type': type, 'Cache-Control': cache, 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff' };
  // An explainer page may run its inline script but sits in a sandbox with no origin: no reach to Rex Desk or the network.
  if (sandbox === 'scripts') headers['Content-Security-Policy'] = PAGE_POLICY;
  else if (sandbox) headers['Content-Security-Policy'] = FILE_POLICY;
  // The file window shows PDFs and media in a frame of this page; the dashboard's own pages may not be framed.
  else if (frame) headers['Content-Security-Policy'] = "frame-ancestors 'self'";
  // The app's own pages say which build they are, so the phone's saved files are used only with a page of the same build (public/sw.js).
  if (!sandbox && type.startsWith('text/html')) headers['X-Rex-Build'] = buildToken();
  // A name in Khmer or Korean is not allowed in a plain header (the request would fail), so it goes as UTF-8 with a plain fallback.
  if (download) { const name = path.basename(file).replace(/^\d{10,}-/, ''); headers['Content-Disposition'] = `attachment; filename="${name.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`; }
  const range = request.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
  if (range) {
    const start = Number(range[1]), end = Math.min(range[2] ? Number(range[2]) : stat.size - 1, stat.size - 1);
    if (start > end || start >= stat.size) { closeSync(fd); response.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }); response.end(); return; }
    response.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': end - start + 1 });
    const part = createReadStream(null, { fd, start, end }); response.once?.('close', () => part.destroy()); part.pipe(response); return;
  }
  response.writeHead(200, { ...headers, 'Content-Length': stat.size });
  if (!stat.size) { closeSync(fd); response.end(); return; }
  const whole = createReadStream(null, { fd, start: 0, end: stat.size - 1 }); response.once?.('close', () => whole.destroy()); whole.pipe(response);
}

// The installed app (REX_DESK_VERSION) uses 4317; a checkout is development on 4318; PORT overrides. A self-updated checkout with no port stays on 4317.
const defaultPort = () => Number(process.env.PORT || (process.env.REX_DESK_VERSION || process.env.REX_RESTART_AFTER ? 4317 : 4318));

const HERE_ONLY = { error: 'Do this on your computer.', code: 'here_only' };
// A Mac's WebKit gives up on a request held about 60 s ("Load failed"), so the sign-in check is asked short and repeated.
const WAITING = Symbol('waiting');
const SIGN_IN_POLL_MS = Number(process.env.REX_SIGNIN_POLL_MS) || 20000;
const settled = (promise, ms = SIGN_IN_POLL_MS) => Promise.race([promise, new Promise(resolve => { const timer = setTimeout(() => resolve(WAITING), ms); timer.unref?.(); })]);

// The window on this computer, or a phone with a yes from this computer: only what comes that way counts as typed by the person.
const typedHere = (desk, request, response) => !response.rexRemote || Boolean(desk.phoneRelay?.isRelayed(request) && desk.phoneRelay.approved(desk.phoneRelay.device(request).id));
const signInsFor = (desk, response) => desk.mcpSignIns().map(item => response.rexRemote ? { ...item, link: '', elsewhere: true } : item);

export async function createApp({ dataDirectory, port = defaultPort(), runnerFactory, tailscale, fetcher, agentCommand, imageFetcher = fetch, typesafeFetcher, namingFetcher, cloudClientFactory, accountFetcher, accountApi, requireAccount = !process.env.NODE_TEST_CONTEXT && !devSkipSetup(), ownDatabase = process.env.REX_DESK_OWN_DATABASE === '1', updateOptions, catchUp = false, computerFactory, voiceFactory, awakeFactory, peerFetcher, dpapi, flagsEveryMs = Number(process.env.REX_DESK_FLAGS_MS) || undefined, pulseEveryMs } = {}) {
  // A hand-typed database or a Turso account of their own is off unless started with REX_DESK_OWN_DATABASE=1.
  const ACCOUNT_ONLY = 'Cloud backup comes with your Rex Desk account. Turn it on in Settings, Backup and updates.';
  const ownDatabaseOnly = () => { if (!ownDatabase) throw Object.assign(new Error(ACCOUNT_ONLY), { status: 403 }); };
  let dataRoot = dataDirectory || process.env.REX_DATA_DIR || path.join(root, '.local');
  let startProblem = '';
  if (!dataDirectory && existsSync(dataRoot)) {
    const lock = path.join(dataRoot, 'runtime.lock');
    const waitForOld = async () => { const owner = Number(existsSync(lock) ? readFileSync(lock, 'utf8') : 0); const alive = () => { try { process.kill(owner, 0); return true; } catch { return false; } }; for (let i = 0; owner > 0 && owner !== process.pid && i < 240 && alive(); i++) await new Promise(resolve => setTimeout(resolve, 250)); };
    // While a move copies, a stand-in answers on the port with progress so the desktop app does not take the busy server for a stopped one.
    let moveStage = 'Moving your Rex Desk data to its new folder', standIn = null;
    const holdPort = () => new Promise(resolve => {
      const item = http.createServer((request, response) => {
        if (new URL(request.url, 'http://local').pathname === '/api/boot') return json(response, 200, { stage: moveStage, ready: false });
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(`<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="2"><title>Rex Desk</title><body style="margin:0;display:grid;place-items:center;min-height:100vh;background:#0a0e19;color:#cbd5e1;font:16px/1.5 system-ui,sans-serif"><p>${moveStage.replace(/[<>&]/g, '')}…<br><small style="color:#64748b">Rex Desk opens by itself when the move is done. Keep this window open.</small></p></body>`);
      });
      item.once('error', () => resolve(null)); item.listen(port, '127.0.0.1', () => resolve(item));
    });
    dataRoot = await followDataMove(dataRoot, { waitForOld: async () => { await waitForOld(); standIn = await holdPort(); }, log: message => { console.log(message); if (message.startsWith('Could not move Rex Desk data: ')) startProblem = `Your data was not moved. ${message.slice('Could not move Rex Desk data: '.length)}`; },
      progress: (done, total) => { moveStage = `Moving your Rex Desk data to its new folder: ${done} of ${total} files`; } });
    if (standIn) { standIn.closeAllConnections(); await new Promise(resolve => standIn.close(resolve)); }
  }
  if (!dataDirectory) await followMemoryMove({ log: message => console.log(message) });
  // A folder that exists already (even a drive root such as F:\, where mkdir fails with EPERM) is used as it is.
  // A new-install marker is dropped when this data folder is first created, so only a truly new install opens on the Water Festival look.
  const freshInstall = !existsSync(dataRoot);
  if (freshInstall) mkdirSync(dataRoot, { recursive: true, mode: 0o700 });
  const newInstallMarker = path.join(dataRoot, 'new-install');
  if (freshInstall) { try { writeFileSync(newInstallMarker, '1', { mode: 0o600 }); } catch {} }
  const lockPath = path.join(dataRoot, 'runtime.lock');
  if (existsSync(lockPath)) {
    const owner = Number(readFileSync(lockPath, 'utf8'));
    let alive = false;
    const isAlive = () => { try { process.kill(owner, 0); return true; } catch { return false; } };
    if (Number.isInteger(owner) && owner > 0 && owner === Number(process.env.REX_RESTART_AFTER)) { for (let i = 0; i < 240 && isAlive(); i++) await new Promise(resolve => setTimeout(resolve, 250)); }
    if (Number.isInteger(owner) && owner > 0) alive = isAlive();
    if (alive) throw new Error('Rex Desk is already running with this data folder. Open its existing dashboard.');
    unlinkSync(lockPath);
  }
  writeFileSync(lockPath, String(process.pid), { flag: 'wx', mode: 0o600 });
  const accounts = dataDirectory ? null : new Accounts(dataRoot, dpapi === undefined ? {} : { dpapi });
  // A copy with its own data folder never self-updates: agents' shells carry the installed app's version, copies took themselves for the app and filled drive C: with 31 MB installers.
  const updates = new Updates(dataRoot, updateOptions || (dataDirectory ? { version: '' } : undefined));
  updates.startProblem = startProblem;
  const computer = computerFactory ? computerFactory() : new Computer({ directory: path.join(dataRoot, 'screens') });
  const awake = awakeFactory ? awakeFactory() : new Awake(dataDirectory ? { platform: 'none' } : {});
  const voice = voiceFactory ? voiceFactory() : new Voice(process.env.REX_VOICE_DIR || path.join(dataRoot, 'voice'));
  const clients = new Set();
  // A new event names its chat, so open pages refetch only that chat's messages. What an agent is doing now is no message: no chat is read for it.
  const notify = change => { const data = change?.kind === 'event' && change.runId ? JSON.stringify({ runId: change.runId }) : change?.kind === 'babysit' ? '{"babysit":true}' : change?.kind === 'activity' ? '{"activity":true}' : '{}'; for (const client of clients) client.write(`event: change\ndata: ${data}\n\n`); };
  let progressAt = 0;
  updates.onProgress = () => { if (Date.now() - progressAt > 500) { progressAt = Date.now(); notify(); } };
  let updateWhenIdle = false;
  let bootStage = 'Starting Rex Desk', openingId;
  let restartWanted = false, session = null, address = '', tursoPending = null, tursoFound = null, accountPending = null, accountFound = null;
  const accountOptions = { ...(accountFetcher ? { fetcher: accountFetcher } : {}), ...(accountApi ? { base: accountApi } : {}) };
  const accountDoor = accounts ? new AccountDoor({ keep: accounts, ...accountOptions }) : null;
  const accountOf = () => session?.account?.token ? session.account : session?.store?.cloud?.account?.saved || null;
  const flagToken = () => accountOf()?.token || '';
  const signing = new Signing({ accountOf, ...accountOptions, onWaiting: () => notify(), offered: () => featureFlags.values().second_step === true });
  const lockCalls = new LockCalls({ sessionOf: () => session, accounts, signOut: id => signing.run('signOut', { id }), look: () => signing.run('look', {}) });
  const joins = new JoinCalls({ foundOf: () => (accountFound?.workspace === 'locked' ? accountFound : null), sessionOf: () => session, options: accountOptions, ...(cloudClientFactory ? { clientFactory: cloudClientFactory } : {}), onAsk: () => notify() });
  // Who may start with an empty desk from the door: a new computer, or one whose desk never arrived. Not a computer that has its desk.
  const starter = () => (accountFound?.workspace === 'locked' ? accountFound.session : session?.store.cloud?.waiting?.is === 'key' ? session.store.cloud.account.saved : null);
  const doorSigning = new Signing({ accountOf: starter, ...accountOptions });
  lockCalls.join = { asks: () => joins.asks(), answer: input => joins.answer(input), knock: () => joins.knock() };
  // "Is it you?" is answered at the computer only, so a phone is sent there and never shown the question.
  const accountNo = (response, error) => { const { status, body: told } = saidNo(error); return response.rexRemote && told.code === 'confirm_needed' ? json(response, 403, HERE_ONLY) : json(response, status, told); };
  const featureFlags = new FeatureFlags({ file: path.join(dataRoot, 'feature-flags.json'), tokenOf: flagToken, ...(flagsEveryMs ? { everyMs: flagsEveryMs, checkMs: Math.min(15000, flagsEveryMs) } : {}),
    fetchFlags: token => token ? accountFlags(token, accountOptions) : publicFlags(accountOptions) });
  featureFlags.onChange(() => notify());
  // A service that has not named this feature since the start gets nothing, not even a first try.
  const pulse = new Pulse({ sessionOf: () => session, tokenOf: flagToken, wanted: () => featureFlags.confirmed('usage_counts'), options: accountOptions, ...(pulseEveryMs ? { everyMs: pulseEveryMs, checkMs: pulseEveryMs } : {}) });
  const cloud = cloudClientFactory || accountFetcher || accountApi ? { ...(cloudClientFactory ? { clientFactory: cloudClientFactory, retryMs: 50 } : {}), ...(accountFetcher ? { accountFetcher } : {}), ...(accountApi ? { accountApi } : {}) } : undefined;
  // Watched from the start, not only once a session is open: after an update the server stopped answering for 75 s while it
  // opened the session, and nothing was logged because the watch began after that.
  if (catchUp) watchStalls({ logFile: path.join(dataRoot, 'server-error.log') });
  // One desk opens at a time. On a slow disk that takes minutes, and a second sign-in meanwhile (the person tried again) opened the same
  // desk once more: two of them then worked on one database, and every line of a chat came twice.
  let lastTurn = Promise.resolve();
  const openingTurn = async () => { const before = lastTurn; let end; lastTurn = new Promise(resolve => { end = resolve; }); await before; return end; };
  async function openSession(entry, vaultKey, { staySignedIn = false, remembered = false, isOpen = () => {} } = {}) {
    // Each step is timed and written to the log, so a slow start says where its time went (L701).
    const timing = [], began = Date.now(); let lap = began;
    const mark = name => { const at = Date.now(); timing.push(`${name} ${((at - lap) / 1000).toFixed(1)} s`); lap = at; };
    const folder = accounts ? accounts.directory(entry) : dataRoot, file = path.join(folder, 'desk.sqlite');
    doing('open session: database tidy');
    await tidyDatabase(file, { stage: text => { if (bootStage) bootStage = text; }, log: line => console.error(`${new Date().toISOString()} ${line}`) });
    mark('tidy');
    if (bootStage) bootStage = 'Opening your chats and agents';
    doing('open session: read ahead');
    const startCopy = await lookAtStartCopy(file);
    if (!startCopy) await warmDatabase(file);
    mark(startCopy ? 'start copy' : 'read ahead');
    // Between the steps the page's question "what are you doing?" gets its answer.
    const breathe = () => new Promise(resolve => { setImmediate(resolve); });
    doing('open session: database');
    const store = accounts ? new Store(folder, { key: vaultKey, auth: { name: entry.email, kdf: entry.kdf, sealedKey: entry.sealedKey }, cloud, startCopy }) : new Store(dataRoot, { cloud, startCopy });
    mark('database');
    await breathe();
    doing('open session: agents and runs');
    const desk = new Desk(store, { root, runnerFactory, tailscale, fetcher, agentCommand, typesafeFetcher, namingFetcher, imageFetcher, ownRuntime: installedServer(root, dataDirectory), diskWatch: installedServer(root, dataDirectory) });
    // Before the cloud copy is read: only now a new computer still looks new.
    desk.phoneList = new PhoneList(store);
    mark('agents');
    await breathe();
    doing('open session: start');
    if (address) startDesk(desk, store);
    mark('start');
    // The rest is read ahead once the window has its chats (or after 30 s with no window, or when a chat or a memory tool needs
    // the notes first): read at once, it took the disk from the window's first page and the chats came later than before.
    // The copy of today's memory a little after start reads every note: it waits for this, so it never reads a cold disk itself.
    // With the small file of the records a start reads, the notes are in memory already.
    let shown, reading = null; const asked = new Promise(resolve => { shown = resolve; }), noWindow = setTimeout(() => shown(), 30000); noWindow.unref?.();
    desk.chatsShown = () => shown(); desk.notesPending = !store.start && readsAhead(file);
    desk.stopNotes = () => { clearTimeout(noWindow); shown(); return reading ? reading.stop() : Promise.resolve(); };
    if (store.start) shown();
    desk.notesReady = asked.then(() => {
      clearTimeout(noWindow); if (desk.closed || store.start) return;
      const laterAt = Date.now(); reading = warmDatabase(file, { later: true });
      return reading.then(read => { if (read) console.error(`${new Date().toISOString()} Read the notes ahead in ${((Date.now() - laterAt) / 1000).toFixed(1)} s`); }, () => {});
    });
    desk.notesHot = asked.then(() => reading?.notes).finally(() => { desk.notesPending = false; });
    doing('');
    const took = (Date.now() - began) / 1000, line = `${new Date().toISOString()} Opened the desk in ${took.toFixed(1)} s (${timing.join(', ')})`;
    if (took >= 5) console.error(line); else if (catchUp) console.log(line);
    desk.computer = computer;
    desk.feedbackSender = () => feedbackSender({ official: officialBuild(), flags: featureFlags.values(), accountToken: flagToken, ...(accountApi ? { accountBase: accountApi } : {}), ...(accountFetcher ? { fetcher: accountFetcher } : {}) });
    if (catchUp) {
      store.moveLogElsewhere();
      watchStalls({ logFile: path.join(dataRoot, 'server-error.log') });
      // Windows must not move the server's memory to the page file (a black window for minutes on a hard drive).
      keepInMemory();
      // Agent files stay in the data folder unless moved: they matter, and Downloads gets cleared out.
      void desk.scanRepositories().catch(error => store.event('', 'repository-scan-error', { message: error.message }));
      if (store.config().sources.length) void desk.sources.sync().catch(error => store.event('', 'sync-error', { message: error.message }));
    }
    store.on('change', notify);
    // A sign-in that ended is nobody's here any more, so Settings offers the next one.
    if (store.cloud?.account) store.cloud.account.onSignedOut = token => { if (session?.store !== store) return; if (session.account?.token === token) session.account = null; notify(); };
    if (store.cloud) { store.cloud.onAccount = me => void signing.heard(me.signing); store.cloud.offersLock = () => featureFlags.values().copy_lock === true; }
    desk.onSigning = () => void signing.lookNow();
    store.on('partial', data => { const line = `event: partial\ndata: ${JSON.stringify(data)}\n\n`; for (const client of clients) client.write(line); });
    if (store.cloud) joins.attach(store.cloud);
    const keeper = keepStartCopy(store, file, { after: desk.notesReady, log: text => console.log(`${new Date().toISOString()} ${text}`) });
    const opened = session = { keeper, id: entry?.id, email: entry?.email || '', store, desk, cookie: randomBytes(32).toString('base64url'), staySignedIn, cloud: null, openedAt: began, startMs: Math.round(took * 1000) };
    isOpen();
    if (accounts) {
      accounts.touch(entry.id); accounts.know(entry.id, { name: store.cloud.account?.saved?.user?.name });
      if (staySignedIn && !remembered) await accounts.remember(entry.id, vaultKey).catch(error => { opened.staySignedIn = false; console.error(`Stay signed in failed: ${error.message}`); });
      if (session !== opened) return opened;
      // Runs after the workspace opens so Rex Desk shows at once and the window's watchdog does not restart a server that is only syncing.
      const sync = async () => {
        const status = await store.cloud.open(); if (session !== opened) return;
        if (status.state === 'connected' && !store.fresh) opened.cloud = await store.cloud.pullLatest({ live: new Set(desk.live?.keys?.() || []) }).catch(error => ({ pulled: false, reason: error.message }));
        else if (store.cloud.enabled) opened.cloud = { pulled: false, reason: status.error || 'Cloud backup is offline; working from this computer’s copy.' };
        else opened.cloud = { pulled: false, reason: 'No cloud backup.' };
        if (session === opened) notify();
      };
      // One that is still on its way says so on the sign-in page, however long it takes.
      if (store.fresh && !store.cloud.waiting) { if (bootStage) bootStage = 'Bringing your desk back from your cloud backup'; await sync(); }
      else { opened.cloud = { pulled: false, syncing: true }; void sync().catch(error => { opened.cloud = { pulled: false, reason: error.message }; }); }
    } else void store.cloud.open();
    surveyCheck(); return opened;
  }
  let listenPort = 0, remoteAt = '', remoteOpen = () => {}; const remoteServers = [];
  function startDesk(desk, store) {
    if (desk.started) return; desk.started = true;
    desk.port = listenPort; desk.peers.port = listenPort;
    desk.net.token = () => session?.account?.token || store.cloud?.account?.saved?.token || ''; if (accountOptions.base) desk.net.base = accountOptions.base; if (accountOptions.fetcher) desk.net.fetcher = accountOptions.fetcher;
    desk.net.start();
    desk.a2aRelay = new A2aRelay(desk); desk.a2aRelay.start();
    desk.question = new Question(desk);
    // A test never looks for the programs of the person who runs it.
    desk.outside = new Outside(desk, { programs: process.env.NODE_TEST_CONTEXT ? null : new Programs() }); new Tasks(desk.outside); signMarked(desk); signFixed(desk);
    desk.phoneRelay = new PhoneRelay(desk); if (!process.env.NODE_TEST_CONTEXT) desk.phoneRelay.start();
    desk.peerFiles = new PeerFiles(desk, peerFetcher ? { fetcher: peerFetcher } : {});
    // Voice notes transcribe only when ffmpeg and a ready speech engine exist; otherwise the audio is posted as-is.
    const transcribeVoiceNote = async (ogg, language) => {
      const ffmpeg = ffmpegPath(); if (!ffmpeg) return { error: 'ffmpeg is not installed on this computer; it is needed to turn a Telegram voice note (OGG) into sound a voice engine can read' };
      const stem = path.join(dataRoot, 'telegram', `t-${Date.now()}`);
      mkdirSync(path.dirname(stem), { recursive: true });
      const inFile = `${stem}.oga`, wavFile = `${stem}.wav`;
      try {
        writeFileSync(inFile, ogg);
        execFileSync(ffmpeg, ['-y', '-i', inFile, '-ar', '16000', '-ac', '1', '-f', 'wav', wavFile], { stdio: 'ignore', windowsHide: true });
        const wav = readFileSync(wavFile);
        if (voice.status().installed) return await voice.transcribe(wav, language);
        if (desk.openRouterKey()) return await transcribeGemini(wav, language, desk.openRouterKey(), { fetcher: noted(fetch, desk.usage.notes) });
        return { error: 'no voice engine is ready; install the voice model on this computer, or add an OpenRouter key in Settings, AI' };
      } catch (error) { return { error: `transcription failed: ${error.message}` }; }
      finally { for (const file of [inFile, wavFile]) try { unlinkSync(file); } catch { /* ignore */ } }
    };
    desk.telegram = new TelegramBridge(desk, { transcribe: transcribeVoiceNote });
    desk.notifier.telegram = (agentId, name, text) => desk.telegram.sendFromAgent(agentId, name, text);
    if (!process.env.NODE_TEST_CONTEXT) desk.telegram.start();
    desk.agentBots = new AgentBots(desk);
    if (!process.env.NODE_TEST_CONTEXT) desk.agentBots.start();
    if (!process.env.NODE_TEST_CONTEXT) desk.usage.start();
    desk.onMcpSignIn = () => notify();
    // Our Google client secret lives on the Rex Desk server, never in this app.
    desk.mcpSignIn.broker = { base: accountOptions.base || ACCOUNT_API, token: () => session?.account?.token || session?.store?.cloud?.account?.saved?.token || '', fetcher: (...args) => (accountOptions.fetcher || fetch)(...args) };
    if (!process.env.NODE_TEST_CONTEXT) desk.mcpSignIn.startTimer();
    dropBugBot(store);
    try { desk.specialists.ensureAvatars(store.nodeId); } catch (error) { store.event('', 'avatar-error', { message: error.message }); }
    desk.peers.onRemoteChange = () => { remoteAt = '-'; remoteOpen(); }; remoteOpen();
    if (!process.env.NODE_TEST_CONTEXT) desk.peers.start();
    desk.mcpUrl = `${address}/mcp`; desk.reattachHosts(); desk.projectRules.watch(); void desk.findPullRequests();
    try { desk.splitJoinedReviews(); } catch (error) { store.event('', 'error', { message: `Splitting joined reviews: ${error.message}` }); }
    void desk.resumeInterrupted(); desk.reports.start(); desk.notifier.start(); void desk.fillEnglishNames(); desk.memory.ensure(); desk.rooms.cleanup(); desk.specialists.normalizeModels(); desk.specialists.ensureMain();
    if (!process.env.NODE_TEST_CONTEXT) {
      void desk.refreshAllModels().then(notify, error => store.event('', 'models-error', { message: error.message }));
      const first = setTimeout(() => { if (session?.desk === desk) void desk.cliUpdates.checkAll().then(notify, () => {}); }, 30000); first.unref?.();
    }
    if (!process.env.NODE_TEST_CONTEXT) void desk.localAi.status().catch(() => {});
  }
  // A desk that is being signed out still works on its database until it is closed. The next one waits for that.
  // leaving: somebody signs out or another desk comes in, so an open door for an outside AI is closed first.
  const termSessions = new Map();
  const TERM_MARK = '__REX_CWD__:';
  const killTermProc = proc => {
    if (!proc || proc.exitCode !== null) return;
    if (process.platform === 'win32' && proc.pid) {
      try { execFile('taskkill.exe', ['/PID', String(proc.pid), '/T', '/F'], { windowsHide: true }, () => {}); return; } catch {}
    }
    try { proc.kill(); } catch {}
  };
  const closeTerm = id => {
    const s = termSessions.get(id);
    if (!s) return null;
    termSessions.delete(id);
    clearTimeout(s.idle);
    killTermProc(s.proc);
    for (const res of s.clients) { try { res.end(); } catch {} }
    s.clients.clear();
    return s;
  };
  const emitTerm = (s, type, data) => {
    const msg = `data: ${JSON.stringify({ type, data })}\n\n`;
    if (type === 'out' || type === 'err' || type === 'cmd') {
      s.history.push({ type, data });
      if (s.history.length > 600) s.history.splice(0, s.history.length - 600);
    }
    for (const res of s.clients) {
      try { res.write(msg); } catch { s.clients.delete(res); }
    }
  };
  const bumpTermIdle = s => {
    clearTimeout(s.idle);
    s.idle = setTimeout(() => closeTerm(s.id), 30 * 60 * 1000);
    s.idle.unref?.();
  };
  const spawnTerm = target => {
    while (termSessions.size >= 4) {
      const oldest = termSessions.keys().next().value;
      if (oldest) closeTerm(oldest); else break;
    }
    const id = randomBytes(8).toString('hex');
    const isWin = process.platform === 'win32';
    const shell = isWin ? 'C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe' : (process.env.SHELL || '/bin/bash');
    const args = isWin ? ['-NoLogo', '-NoProfile', '-Command', '-'] : [];
    const proc = spawn(isWin ? 'powershell.exe' : shell, args, { cwd: target, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, NO_COLOR: '1' } });
    const s = { id, proc, cwd: target, shell, history: [], clients: new Set(), outBuf: '', idle: null, busy: false };
    termSessions.set(id, s);
    bumpTermIdle(s);
    const banner = isWin
      ? 'Windows PowerShell 5.1\nCopyright (C) Microsoft Corporation. All rights reserved.\n'
      : `Shell started in ${target}\n`;
    s.history.push({ type: 'out', data: banner });
    if (isWin) {
      try { proc.stdin.write('[Console]::OutputEncoding = [Text.Encoding]::UTF8; $OutputEncoding = [Text.Encoding]::UTF8\n'); } catch {}
    }
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', chunk => {
      s.outBuf += chunk;
      const lines = s.outBuf.split(/\r?\n/);
      s.outBuf = lines.pop() ?? '';
      let out = '';
      for (const line of lines) {
        if (line.startsWith(TERM_MARK)) {
          const nextCwd = line.slice(TERM_MARK.length).trim();
          if (nextCwd) { s.cwd = nextCwd; emitTerm(s, 'cwd', nextCwd); }
          s.busy = false;
          emitTerm(s, 'done', s.cwd);
        } else {
          out += `${line}\n`;
        }
      }
      if (out) emitTerm(s, 'out', out);
      if (s.outBuf && !TERM_MARK.startsWith(s.outBuf) && !s.outBuf.startsWith(TERM_MARK)) {
        emitTerm(s, 'out', s.outBuf);
        s.outBuf = '';
      }
    });
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', chunk => emitTerm(s, 'err', chunk));
    proc.on('error', err => emitTerm(s, 'err', `${err.message}\n`));
    proc.on('close', code => {
      if (s.outBuf && !s.outBuf.startsWith(TERM_MARK)) { emitTerm(s, 'out', s.outBuf); s.outBuf = ''; }
      emitTerm(s, 'exit', code ?? 0);
      termSessions.delete(id);
      clearTimeout(s.idle);
      for (const res of s.clients) { try { res.end(); } catch {} }
      s.clients.clear();
    });
    return s;
  };
  let closing = Promise.resolve();
  function closeSession({ forget = false, leaving = forget } = {}) {
    if (!session) return closing;
    const here = session, before = closing;
    const done = leaving && here.desk.outside ? here.desk.outside.leave().then(() => session === here ? closeNow({ forget }) : before) : closeNow({ forget });
    closing = done.catch(() => {}); return done;
  }
  async function closeNow({ forget }) {
    const { desk, store, id, keeper } = session; session = null; joins.detach(); void signing.confirmStop();
    if (forget) { accounts?.forget(id); store.cloud.account?.clearAvatar(); }
    // Telegram polling writes the update offset to the store, so it is stopped (and its loop awaited) before the store closes.
    for (const id of [...termSessions.keys()]) closeTerm(id);
    desk.peers?.goodbye?.(); desk.outside?.stop(); desk.phoneRelay?.stop(); desk.mcpSignIn.stop(); await desk.telegram?.stop(); await desk.agentBots?.stop(); await desk.shutdown(); await store.cloud.close(); await keeper.stop().catch(error => console.error(`Start copy: ${error.message}`)); store.close(); notify();
  }
  const speakerOf = () => (session.speaker ||= new Speaker(session.store));
  // Which account's desk this is: a window shows the last desk it kept only for the same one (ui/src/lib/last-desk.ts).
  const deskId = () => session.id || 'single';
  const role = () => accounts ? accounts.role(session?.email) : 'superadmin';
  const cookieOf = request => /(?:^|;\s*)rex_session=([^;]+)/.exec(request.headers.cookie || '')?.[1];
  // Lasts 30 days: a cookie with no lifetime is dropped when macOS restarts WebKit's network process, which signed the person out mid-work.
  const sessionCookie = value => `rex_session=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000`;
  const signedIn = request => Boolean(session) && (!accounts || cookieOf(request) === session.cookie);
  // "Stay signed in" needs the window key, a random value in a file in their own data folder that other Windows users cannot read.
  // Any other program or user asking /api/auth gets the sign-in screen, not the session.
  let windowKeyValue = '';
  const windowKey = () => {
    if (windowKeyValue) return windowKeyValue;
    const file = path.join(dataRoot, 'window.key');
    try { windowKeyValue = readFileSync(file, 'utf8').trim(); } catch {}
    if (windowKeyValue.length < 32) { windowKeyValue = randomBytes(32).toString('base64url'); try { mkdirSync(dataRoot, { recursive: true }); writeFileSync(file, windowKeyValue, { mode: 0o600 }); } catch (error) { console.error(`Could not write the window key: ${error.message}`); } }
    return windowKeyValue;
  };
  const windowCookie = () => `rex_window=${windowKey()}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`;
  const sameSecret = (left, right) => { const a = Buffer.from(String(left || '')), b = Buffer.from(String(right || '')); return a.length === b.length && a.length > 0 && timingSafeEqual(a, b); };
  // A shared page's address carries a key for its run's files (/artifacts/k/<key>/<run>/<file>): the page sits in a sandbox with no
  // origin, which sends no sign-in cookie, so a page that reloads itself (or loads its own pictures) was refused with raw JSON.
  // The key opens only that run's shared files, nothing else.
  const artifactKey = runId => createHmac('sha256', windowKey()).update(`artifacts:${runId}`).digest('base64url').slice(0, 32);
  const holdsWindowKey = request => sameSecret(/(?:^|;\s*)rex_window=([^;]+)/.exec(request.headers.cookie || '')?.[1], windowKey());
  // A cloud copy that cannot be asked is no reason to offer a new desk.
  async function workspaceFor(email, database) {
    if (!accounts || !email) return 'new';
    if (accounts.byEmail(email.toLowerCase())) return 'here';
    // What the account says counts, also when the copy looks open: somebody may have put an old one there.
    if (database?.locked) return 'locked';
    if (database) { try { await findCloudWorkspace({ url: database.url, authToken: database.authToken, name: email }, cloudClientFactory); return 'backup'; } catch (error) { if (error.code !== 'no_desk') throw unreached('CLOUD_COPY'); } }
    return accounts.workspaces.some(item => !item.email) ? 'claim' : 'new';
  }
  // Signing in must not make a cloud database by itself: ask only when the account already has one.
  async function foundAccount(signedIn) {
    const me = requireAccount ? await accountMe(signedIn.token, accountOptions).catch(error => { if (error.reason) throw error; if (error.status !== 401) throw strange(); return null; }) : null;
    if (me && !me.user) throw strange();
    // The service gives one key every few seconds: asked too soon is no wrong try of the person.
    const database = !requireAccount || me?.sync?.on ? await accountDatabase(signedIn.token, accountOptions).then(made => ({ ...made, at: Date.now() }), error => { throw error.status === 429 ? unreached('SLOW_DOWN') : error; }) : null;
    const workspace = await workspaceFor(signedIn.user?.email || '', database);
    // Without an answer about the devices the plain page for a new desk is right as well.
    const first = workspace === 'new' && me && !me.sync?.on ? await accountSigning(signedIn.token, accountOptions).then(firstVisit, error => { if (error.reason) throw error; return null; }) : null;
    return { session: signedIn, database, workspace, ...first };
  }
  const accountView = ({ session: { user }, workspace, database, first, offered } = accountFound) => ({ email: user?.email || '', name: user?.name || '', image: user?.image || '', workspace, copy: Boolean(database), ...(first ? { first, offered } : {}) });
  // It never mixes two desks: when the account's database already holds another desk, this computer keeps its own and says so in Devices. One that cannot be asked may hold one.
  let joiningFor = null;
  const joinAccount = () => {
    const opened = session, store = opened?.store, signedIn = opened?.account || store?.cloud?.account?.saved;
    if (!requireAccount || !store || store.cloud.enabled || store.cloud.stopped || !signedIn?.token || joiningFor === opened) return;
    joiningFor = opened;
    // Written only while the same desk is still open: a sign-out or a closed workspace ends it quietly.
    const note = value => { try { if (session === opened) store.put('meta', 'account-join', value); } catch { /* the desk closed meanwhile */ } };
    void (async () => {
      try {
        const database = await accountDatabase(signedIn.token, accountOptions);
        if (session !== opened) return;
        const found = await findCloudWorkspace({ url: database.url, authToken: database.authToken, name: signedIn.user?.email || opened.email || '' }, cloudClientFactory).catch(error => { if (error.code === 'no_desk') return null; throw unreached('CLOUD_COPY'); });
        if (session !== opened) return;
        if ((found || database.locked) && found?.id !== store.cloud.workspace) { note({ state: 'other-desk', at: new Date().toISOString() }); return; }
        if (store.cloud.enabled || store.cloud.stopped) return;
        store.cloud.account.save({ token: signedIn.token, expiresAt: signedIn.expiresAt, user: signedIn.user }, database);
        await store.cloud.connect({ url: database.url, authToken: database.authToken });
        note({ state: 'joined', at: new Date().toISOString() });
      } catch (error) { note(error.code === 'needs_plan' ? { state: 'no-plan', at: new Date().toISOString() } : { state: 'failed', error: String(error.message || error).slice(0, 300), at: new Date().toISOString() }); }
      finally { if (joiningFor === opened) joiningFor = null; }
    })();
  };
  lockCalls.reconnect = joinAccount;
  const survey = createSurvey({ store: () => session?.store, token: () => session?.account?.token || session?.store?.cloud?.account?.saved?.token || '', base: accountOptions.base || ACCOUNT_API, fetcher: (...args) => (accountOptions.fetcher || fetch)(...args) });
  const sendSurvey = survey.send;
  let surveyStamp = 0;
  const surveyCheck = () => { surveyStamp++; void sendSurvey().catch(() => {}); notify(); };
  // After the payment page opens the plan is polled every 5 s, slowing to 30 s, for 20 minutes.
  let billingWatch = null, billingSeen = null;
  const watchPlan = (token, claim = '') => {
    billingWatch?.stop(); const until = Date.now() + 20 * 60000;
    const watch = billingWatch = new BackoffPoll(async () => {
      if (Date.now() > until || !session) { watch.stop(); if (billingWatch === watch) billingWatch = null; return false; }
      const me = await accountMe(token, accountOptions).catch(() => null);
      if (billingWatch !== watch) return false;
      // A claim of the first month offer that ended without a payment: the page asks again and shows why.
      if (claim && me?.offer?.last?.at === claim && ['refused', 'failed'].includes(me.offer.last.state)) { watch.stop(); billingWatch = null; billingSeen = null; return false; }
      if (!me?.space?.paid) return false;
      watch.stop(); billingWatch = null; billingSeen = null;
      const store = session?.store; if (!store) return false;
      store.event('', 'billing-paid', { plan: me.plan }); joinAccount(); void featureFlags.refresh();
      if (store.cloud.checkSpace) { store.cloud.spaceAt = 0; void store.cloud.checkSpace(); }
      notify(); return false;
    }, { minMs: 5000, maxMs: 30000 });
    watch.start();
  };
  // A plan can be granted in the admin dashboard: a signed-in desk not yet in the cloud checks hourly and joins once paid.
  let planChecking = null;
  const checkPlan = (known = null) => planChecking ||= (async () => {
    const opened = session, store = opened?.store;
    if (!requireAccount || !store || store.cloud.enabled || store.cloud.stopped || billingWatch) return false;
    if (store.get('meta', 'account-join')?.state === 'other-desk') return false;
    const token = opened.account?.token || store.cloud.account?.saved?.token; if (!token) return false;
    const me = known || await accountMe(token, accountOptions).catch(() => null);
    if (!me?.space?.paid || session !== opened || store.cloud.enabled) return false;
    store.event('', 'billing-paid', { plan: me.plan, granted: true }); joinAccount(); void featureFlags.refresh(); notify(); return true;
  })().finally(() => { planChecking = null; });
  // After "Start with an empty desk" in front of a locked copy the new one gets its lock before anything else.
  const lockFirst = () => Boolean(session?.store.get('meta', 'lock-first')) && !session.store.cloud?.lock && !session.store.cloud?.stopped && !['no-plan', 'other-desk'].includes(session.store.get('meta', 'account-join')?.state) && featureFlags.values().copy_lock !== false;
  // A desk that is still on its way from the cloud is not open yet, whoever is signed in.
  const waiting = () => session?.store.cloud?.waiting || null, whose = () => { const { name = '', email = session.email } = accounts?.find(session.id) || {}; return { name, email }; };
  async function handleAuth(request, response, url, peerSignedIn = false) {
    if (url.pathname === '/api/auth' && request.method === 'GET') {
      if (session && accounts && session.staySignedIn && !signedIn(request) && (holdsWindowKey(request) || peerSignedIn)) {
        response.setHeader('Set-Cookie', sessionCookie(session.cookie));
        if (waiting()) return json(response, 200, { mode: 'accounts', workspaces: accounts.summary(), current: null, waiting: waiting(), who: whose() });
        return json(response, 200, { mode: 'accounts', workspaces: accounts.summary(), current: { id: session.id, email: session.email, role: role(), staySignedIn: true, cloud: session.cloud } });
      }
      const waits = signedIn(request) ? waiting() : null;
      return json(response, 200, { mode: accounts ? 'accounts' : 'single', workspaces: accounts?.summary() || [], ...(waits ? { waiting: waits, who: whose() } : {}), current: signedIn(request) && !waits ? { id: session.id, email: session.email, role: role(), staySignedIn: session.staySignedIn, cloud: session.cloud } : null, occupied: Boolean(session && !signedIn(request)) && session?.email,
        ...(signedIn(request) && !peerSignedIn && joins.knocked ? { join: true } : {}), requireAccount: Boolean(accounts && requireAccount), account: accountFound ? accountView() : null, half: Boolean(accountDoor?.half) });
    }
    if (!accounts) return json(response, 400, { error: 'This Rex Desk opens a single data folder without accounts.' });
    if (request.method !== 'POST') return json(response, 405, { error: 'Use POST.' });
    const input = await body(request);
    const describe = () => ({ id: session.id, email: session.email, role: role(), staySignedIn: session.staySignedIn, cloud: session.cloud });
    const activate = async ({ entry, vaultKey }) => {
      const isOpen = await openingTurn();
      try {
        if (session?.id !== entry.id) { await closeSession({ leaving: true }); return await openSession(entry, vaultKey, { staySignedIn: Boolean(input.staySignedIn), isOpen }); }
        const here = session; here.cookie = randomBytes(32).toString('base64url');
        if (input.staySignedIn && !here.staySignedIn) here.staySignedIn = await accounts.remember(entry.id, vaultKey).then(() => true, error => { console.error(`Stay signed in failed: ${error.message}`); return false; });
        return here;
      } finally { isOpen(); }
    };
    // Opening can take minutes on a slow line. A desk that another window opened meanwhile is left alone, and this window is not let into it.
    const replaced = here => session?.id !== here.id && (json(response, 409, { error: 'Another desk was opened in the meantime. Sign in again.', code: 'signed_out' }), true);
    const respond = () => { response.setHeader('Set-Cookie', [sessionCookie(session.cookie), windowCookie()]); const waits = waiting(); return json(response, 200, waits ? { current: null, waiting: waits, who: whose() } : { current: describe() }); };
    const slow = async error => { await new Promise(resolve => setTimeout(resolve, 700)); throw error; };
    // Only when the account service cannot be reached does an existing workspace open with its passphrase alone.
    const doorCall = url.pathname.startsWith('/api/auth/door/') ? url.pathname.slice(15) : '';
    if (doorCall) {
      if (!accountDoor || !DOOR_CALLS.has(doorCall)) return json(response, 404, { error: 'Unknown sign-in action.' });
      if (doorCall === 'leave' || doorCall === 'code' || doorCall === 'password') { accountFound = null; if (accountPending?.token) accountPending = null; }
      try {
        const answer = await accountDoor[doorCall](input); if (answer.state !== 'in') return json(response, 200, answer);
        // Two looks at once get the same yes. Someone who left while the account was looked up is not signed in after all.
        const whole = accountDoor.whole, found = whole && await foundAccount(whole);
        if (!found || accountDoor.whole?.token !== whole.token) return json(response, 200, { state: 'out' });
        accountFound = found; return json(response, 200, { ...answer, ...accountView() });
      } catch (error) { const told = refusal(error); return json(response, told.status, told.body); }
    }
    const joinCall = url.pathname.startsWith('/api/auth/join/') ? url.pathname.slice(15) : '';
    if (joinCall) {
      if (response.rexRemote) return json(response, 403, HERE_ONLY);
      const erases = joinCall === 'empty' || DOOR_PROOF.has(joinCall);
      if (!requireAccount || !(erases || JOIN_CALLS.has(joinCall) || joinCall === 'open')) return json(response, 404, { error: 'Unknown sign-in action.' });
      if (accountFound?.workspace !== 'locked' && !signedIn(request)) return json(response, 401, { error: 'Your sign-in ended. Sign in again.', code: 'signed_out' });
      if (erases) {
        try {
          const account = starter(), ended = () => Object.assign(new Error('Your sign-in ended. Sign in again.'), { code: 'signed_out', status: 409 }); if (!account?.token) throw ended();
          if (joinCall !== 'empty') return json(response, 200, await doorSigning.run(joinCall, input));
          // Another window may sign somebody else in while this one waits: that sign-in and its desk are left alone.
          const door = accountFound?.session.token, open = session, mine = () => { if (accountFound?.session.token !== door || session !== open) throw ended(); };
          // A copy that is not locked any more can be opened, so it stays.
          const calls = new DoorCalls(account.token, accountOptions), there = await calls.place(); mine(); if (there.url && !there.locked) return json(response, 200, { step: 'open' });
          await calls.removeCopy(); mine(); joins.drop();
          // A desk that never arrived opens no more. It is put aside, so the new one takes its place.
          const aside = !door; if (aside) { await closeSession({ forget: true }); if (accountFound || session) throw ended(); }
          accountFound = { session: account, database: null, workspace: 'new', lockFirst: true, aside }; return json(response, 200, accountView());
        } catch (error) { const told = saidNo(error); return json(response, told.status, told.body); }
      }
      if (joinCall !== 'open') { try { return json(response, 200, await joins.run(joinCall, input)); } catch (error) { const told = refusal(error); return json(response, told.status, told.body); } }
    }
    const gated = requireAccount && ['/api/auth/create', '/api/auth/login', '/api/auth/cloud'].includes(url.pathname);
    // The server said yes to this sign-in and only the look at the account failed: the desk of the same person takes it along.
    const whole = accountDoor?.whole, typed = String(input.email || '').trim().toLowerCase();
    if (gated && !accountFound && url.pathname === '/api/auth/login' && whole?.user?.email?.toLowerCase() === typed && accounts.byEmail(typed)) accountFound = { session: whole, database: null, workspace: 'here' };
    if (gated && accountFound) input.email = accountFound.session.user?.email || '';
    const known = gated && !accountFound && url.pathname === '/api/auth/login' && accounts.byEmail(typed);
    if (gated && !accountFound && !known) throw new Error('Sign in with Rex Desk first.');
    // Whose sign-in the desk gets is settled here: another one may be found while the password is checked.
    const mine = accountFound;
    const refused = error => { if (!error.code) throw error; return json(response, error.status || 400, { error: error.message, code: error.code, ...(error.left === undefined ? {} : { left: error.left }), ...(error.retryAfter ? { retryAfter: error.retryAfter } : {}) }); };
    // Kept on disk, locked with the workspace, so an update restart does not lose it.
    const linked = () => {
      accountPending?.cancel(); accountPending = null;
      const cleared = error => console.error(`The finished sign-in could not be cleared: ${error.message}`);
      if (!requireAccount) return;
      accountFound = mine;
      if (!accountFound) { void accountDoor.aside().catch(cleared); return; }
      const { session: account } = accountFound; session.account = account; accountFound = null;
      accounts.know(session.id, { name: account.user?.name, way: account.way });
      const link = session.store?.cloud?.account, had = link?.saved;
      if (link && account.token && link.takes(account.user)) {
        try { link.save(account, { url: had?.url, expiresAt: had?.keyExpiresAt }); } catch (error) { session.store.event('', 'account-save-error', { message: error.message }); }
        void session.store.cloud.goOn(mine.database).catch(() => {});
      }
      void accountDoor.opened().catch(cleared);
      surveyCheck();
    };
    if (url.pathname === '/api/auth/create') {
      const { lockFirst = false, aside = false } = mine || {}, here = await activate(accounts.create(input.email, input.passphrase, { aside: aside || input.aside === true })); if (replaced(here)) return;
      if (lockFirst) { here.store.put('meta', 'lock-first', { at: new Date().toISOString() }); lockCalls.knows(here.id); }
      linked(); joinAccount(); return respond();
    }
    if (joinCall) {
      const { got } = joins; if (!got || !mine) return json(response, 409, { error: 'Your sign-in ended. Sign in again.', code: 'signed_out' });
      const { session: account } = mine, { desk: id, deskKey, copyKey, recovery, url: place, authToken, expiresAt, no } = got;
      const here = await activate(accounts.create(account.user?.email, input.passphrase, { id, key: deskKey, first: directory => arriveLocked(directory, { workspace: id, deskKey, url: place, authToken, copyKey, recovery }) })); if (replaced(here)) return;
      const { cloud: copy } = here.store; copy.notePlace({ url: place, authToken, expiresAt, from: place, no, key: copyKey.toString('base64url'), recovery, resend: false }); copy.account.save(account, { url: place, expiresAt });
      joins.drop(); linked(); return respond();
    }
    if (url.pathname === '/api/auth/login') {
      let opened; try { opened = await accounts.signIn(input.email, input.passphrase, { claimId: input.claimId }).catch(slow); } catch (error) { return refused(error); }
      // The password alone opens a desk whose own account sign-in still stands: one ended from another device keeps it closed.
      if (known && !await stillSignedIn(keptToken(accounts.directory(opened.entry), text => openText(opened.vaultKey, text)), accountOptions)) return refused(Object.assign(new Error('Your sign-in ended. Sign in again.'), { status: 401, code: 'signed_out' }));
      if (replaced(await activate(opened))) return; linked(); joinAccount(); return respond();
    }
    if (url.pathname === '/api/auth/passphrase') {
      if (!signedIn(request)) return json(response, 401, { error: 'Not signed in.' });
      await accounts.newPassphrase(session.id, session.store, input.passphrase);
      return json(response, 200, { changed: true });
    }
    if (url.pathname === '/api/auth/turso-start' || url.pathname === '/api/auth/turso-finish') ownDatabaseOnly();
    if (url.pathname === '/api/auth/turso-start') { tursoPending?.cancel(); tursoFound = null; tursoPending = await tursoSignIn(); return json(response, 200, { url: tursoPending.url }); }
    if (url.pathname === '/api/auth/turso-finish') {
      if (!tursoPending) throw new Error('Start the Turso sign-in first.');
      const pending = tursoPending;
      try { tursoFound = await provisionDatabase(await pending.token, { create: false }); return json(response, 200, { found: true }); }
      finally { if (tursoPending === pending) tursoPending = null; }
    }
    if (url.pathname === '/api/auth/account-start') { accountPending?.cancel(); accountFound = null; accountPending = await accountSignIn({ ...accountOptions, provider: String(input.provider || '') }); return json(response, 200, { url: accountPending.url }); }
    if (url.pathname === '/api/auth/account-finish') {
      if (!accountPending) throw new Error('Start the Rex Desk sign-in first.');
      const pending = accountPending;
      // A page whose request was cut asks again: the sign-in is taken in once, and every ask gets the same answer until a desk opens.
      pending.found ||= (async () => {
        const signedIn = { ...await pending.session, way: pending.provider };
        if (accountPending !== pending) { void accountDoor.signOut(signedIn.token); return null; }
        pending.token = signedIn.token; if (requireAccount) await accountDoor.take(signedIn); else void accountDoor.name(signedIn.token);
        let found;
        try { found = await foundAccount(signedIn); }
        finally {
          // Left in the meantime: given back. A desk that opened with it has already taken it out of the door, and keeps it.
          if (accountPending !== pending) { found = null; if (!requireAccount) void accountDoor.signOut(signedIn.token); else if (accountDoor.whole?.token === signedIn.token) await accountDoor.leave(); }
        }
        if (found) accountFound = found; return found;
      })();
      try {
        const found = await settled(pending.found);
        if (found === WAITING || !found) return json(response, 200, { waiting: true });
        return json(response, 200, requireAccount ? { found: Boolean(found.database), ...accountView(found) } : { found: true, email: found.session.user?.email || '' });
      }
      catch (error) { if (!error.reason) throw error; return json(response, 503, { error: error.message, reason: error.reason }); }
    }
    if (url.pathname === '/api/auth/account-forget') {
      // Going back from the browser keeps a half sign-in that was there before, never the one the browser just brought.
      const brought = accountPending?.token; accountPending?.cancel(); accountPending = null; accountFound = null;
      if (!input.keepHalf || (brought && accountDoor.whole?.token === brought)) await accountDoor.leave();
      return json(response, 200, { ok: true });
    }
    if (url.pathname === '/api/auth/cloud' && input.account) { if (!mine?.database) throw new Error('Sign in with Rex Desk first.'); input.url = mine.database.url; input.authToken = mine.database.authToken; }
    if (url.pathname === '/api/auth/cloud' && !input.account) ownDatabaseOnly();
    if (url.pathname === '/api/auth/cloud' && input.turso) { if (!tursoFound) throw new Error('Sign in with Turso first.'); input.url = tursoFound.url; input.authToken = tursoFound.authToken; }
    if (url.pathname === '/api/auth/cloud') {
      const found = await findCloudWorkspace({ url: input.url, authToken: input.authToken, name: cleanEmail(input.email) }, cloudClientFactory);
      let opened;
      try {
        if (accounts.workspaces.some(item => item.id === found.id)) opened = await accounts.signIn(found.name, input.passphrase);
        else opened = accounts.create(found.name, input.passphrase, { id: found.id, sealed: found.sealed, first: bringLater });
      }
      catch (error) { return await slow(error).catch(refused); }
      const here = await activate(opened); if (replaced(here)) return;
      // Kept before connecting, so the restore knows the files are in the account's private folder.
      const stays = input.account && here.store.cloud.stopped;
      if (input.account && !here.store.cloud.enabled) here.store.cloud.account.save(mine.session, stays ? {} : mine.database);
      if (!here.store.cloud.enabled && !stays) {
        await here.store.cloud.connect({ url: input.url, authToken: input.authToken }).catch(error => { if (session?.id === here.id) throw error; }); if (replaced(here)) return;
        here.cloud = { pulled: !here.store.fresh, restored: true };
      }
      if (input.turso) tursoFound = null;
      if (input.account) { session.store.cloud.account.save(mine.session, stays ? {} : mine.database); if (!requireAccount) accountFound = null; }
      linked();
      return respond();
    }
    if (url.pathname === '/api/auth/logout') {
      if (!signedIn(request)) return json(response, 401, { error: 'Not signed in.' });
      await closeSession({ forget: true }); accountFound = null;
      response.setHeader('Set-Cookie', 'rex_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
      return json(response, 200, { signedOut: true });
    }
    return json(response, 404, { error: 'Unknown sign-in action.' });
  }
  // Opening a remembered sign-in pulls the newest backup and can take a while; the server listens first or the desktop app counts it failed. Requests wait for it.
  let opening = Promise.resolve();
  if (!accounts) await openSession(null, null);
  else { bootStage = 'Opening your desk'; opening = accounts.rememberedSession().then(remembered => { openingId = remembered?.entry.id || ''; return remembered && openSession(remembered.entry, remembered.vaultKey, { staySignedIn: true, remembered: true }); }).catch(() => { session = null; }); }
  void opening.finally(() => { bootStage = ''; openingId = ''; });
  function busyAgents(store) {
    if (!store) return [];
    // A chat open in the Claude app is a session waiting, not work; nor is an agent in Rex Desk's private copy (host.outside), which the update leaves running.
    const names = store.list('run').filter(run => ['running', 'waiting', 'starting', 'queued'].includes(run.state) && !run.inApp && !run.host?.outside)
      .map(run => { const id = run.roomAgent || run.specialistId; return (id && id !== 'main' ? store.get('specialist', id)?.name : '') || (run.main || run.role === 'coordinator' ? 'Rex Agent' : run.title) || 'An agent'; });
    return [...new Set(names)];
  }
  async function installNow(language = updateWhenIdle?.language) {
    updateWhenIdle = false;
    await updates.install({ language });
    // This server closes its database and ends, so the installer can replace node.exe (its pre-install step would end it anyway).
    setTimeout(() => void handle.close().finally(() => process.exit(0)), 300);
  }
  // Every request open now, so a server that stops answering can say what it was holding (stall-watch.js).
  const inFlight = new Map();
  let cuts = null;
  const handler = async (request, response) => {
    inFlight.set(request, { response, at: Date.now(), what: requestName(request) });
    response.once('close', () => { const item = inFlight.get(request); inFlight.delete(request); if (cuts && item) cuts.closed(request, response, item.what, item.at); });
    doing(requestName(request));
    const early = (() => { try { const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.localAddress), page = new URL(request.url, 'http://local').pathname; return local && request.method === 'GET' && (page === '/api/boot' || (!page.startsWith('/api/') && page !== '/mcp' && !page.startsWith(BRIDGE_PATH) && !page.startsWith('/artifacts/'))); } catch { return false; } })();
    if (early && new URL(request.url, 'http://local').pathname === '/api/boot') return json(response, 200, { stage: bootStage, ready: !bootStage, account: session ? deskId() : openingId });
    if (!early) await opening;
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob: https://lh3.googleusercontent.com https://avatars.githubusercontent.com; media-src 'self' blob:; connect-src 'self'; frame-src 'self' " + STUDY_SITE + "; object-src 'none'; base-uri 'none'; frame-ancestors 'self'; form-action 'self'");
    try {
      const host = request.headers.host;
      const hostname = host ? new URL(`http://${host}`).hostname : '';
      const localHost = ['127.0.0.1', 'localhost', '[::1]'].includes(hostname);
      const publicMcp = process.env.REX_PUBLIC_MCP_HOST && hostname === process.env.REX_PUBLIC_MCP_HOST && request.url?.split('?')[0] === '/mcp';
      // Requests over Tailscale (also its https address) need the shared key; a phone through the relay arrives marked with the relay secret.
      const relayed = Boolean(session?.desk?.phoneRelay?.isRelayed(request));
      const remoteSocket = relayed || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.localAddress) || (/\.ts\.net$/i.test(hostname) && !publicMcp);
      if (!localHost && !publicMcp && !remoteSocket) return json(response, 403, { error: 'Use the local dashboard address.' });
      const url = new URL(request.url, `http://${host}`);
      const keyedArtifact = /^\/artifacts\/k\/([\w-]{32})\/([a-f0-9-]+)\/([^/]+)$/.exec(url.pathname);
      const keyed = Boolean(session && keyedArtifact && sameSecret(keyedArtifact[1], artifactKey(keyedArtifact[2])));
      if (keyed) url.pathname = `/artifacts/${keyedArtifact[2]}/${keyedArtifact[3]}`;
      // Served with the running build written in, before any sign-in, so the saved app refreshes on update.
      if (url.pathname === '/sw.js' && request.method === 'GET') return serveServiceWorker(request, response);
      if (session?.desk && !waiting() && await handleA2aHttp(session.desk, request, response, url, request => body(request, 1024 * 1024))) return;
      let peerSignedIn = false;
      if (remoteSocket) response.rexRemote = true;
      if (remoteSocket) {
        const desk = session?.desk;
        if (waiting()) return json(response, 503, { error: 'Rex Desk on this computer is still bringing your desk. Try again in a moment.' });
        if (!desk) return json(response, 503, { error: 'Rex Desk on this computer is locked. Sign in on it first.' });
        if (url.pathname === '/mcp') return json(response, 403, { error: 'Agents connect on this computer only.' });
        if (url.pathname === '/login.css') return serveFile(request, response, path.join(root, 'public', 'login.css'));
        if (['/manifest.webmanifest', '/icon-180.png', '/icon-192.png', '/icon-512.png', '/favicon.svg', '/offline.html', ...DOOR_FILES].includes(url.pathname)) return serveFile(request, response, path.join(root, 'public', url.pathname.slice(1)));
        // Relay requests are already checked there: a phone on this computer's list comes in, any other waits for a yes here; a peer file ask gets only this computer's data-folder files.
        if (relayed && url.pathname === '/api/peer/file' && request.method === 'GET' && desk.phoneRelay.fromOwnDesk(request)) {
          // Only a regular file whose real path (links and junctions followed) stays in the data folders and is under the relay limit.
          const key = String(url.searchParams.get('key') || ''), found = servableFile(desk.store, key);
          if (!found || desk.storage.gone(key)) return json(response, 404, { error: 'That file is not on this computer.' });
          return serveFile(request, response, found.file, { cache: 'private, max-age=3600', max: desk.peerFiles.max, verify: fd => openedInside(desk.store, key, fd) });
        }
        // The line stays up for sync, so with the phone switch off phones are refused: a page load gets a page back to the picker, API calls the short error.
        if (relayed && !desk.phoneRelay.phonesOn()) {
          const name = desk.peers?.self?.name || '';
          if (request.method === 'GET' && !url.pathname.startsWith('/api/')) { response.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); return response.end(phoneOffPage(name)); }
          return json(response, 503, { error: `The phone link is off on ${name || 'this computer'}. Pick another computer, or turn it on there in Settings, Devices.`, phoneOff: true });
        }
        if (relayed) {
          if (url.pathname === '/api/phone-door' && request.method === 'GET') return json(response, 200, desk.phoneRelay.door(request));
          if (url.pathname === '/api/phone-door' && request.method === 'POST' && request.headers['x-rex-desk'] === '1') {
            const { action } = await body(request, 1024); if (!['stop', 'again'].includes(action)) throw new Error('Unknown action.');
            return json(response, 200, desk.phoneRelay.door(request, action));
          }
          const entry = desk.phoneRelay.admit(request);
          if (entry.missing) return json(response, 400, { error: 'The relay did not say which phone or account this is.' });
          if (!entry.ok) {
            const user = session.store.cloud?.account?.saved?.user, asksPage = request.method === 'GET' && !url.pathname.startsWith('/api/') && /text\/html/.test(request.headers.accept || '');
            if (asksPage) return doorPage(response, { ...desk.phoneRelay.door(request, 'open'), person: user?.name || user?.email || session.email }, request.headers['accept-language']);
            // An open page that hears "approve" clears itself, so not while nobody can tell whether this phone is in.
            if (entry.held) return json(response, 503, { error: 'Rex Desk is still opening. Nothing was changed. Try again in a moment.' });
            return json(response, 403, { error: 'Say yes to this phone on your computer first.', approve: true });
          }
          if (url.pathname === '/api/phone-yes' && request.method === 'GET') return json(response, 200, desk.phoneRelay.ownYes(request));
          if (url.pathname === '/api/phone-yes' && request.method === 'POST' && request.headers['x-rex-desk'] === '1') {
            const { action } = await body(request, 1024); if (!['ask', 'stop'].includes(action)) throw new Error('Unknown action.');
            return json(response, 200, desk.phoneRelay.ownYes(request, action));
          }
        }
        if (relayed) peerSignedIn = true;
        else {
        if (url.pathname === '/login' && request.method === 'GET' && url.searchParams.get('key')) {
          if (!desk.peers.checkKey(url.searchParams.get('key').trim())) { response.writeHead(303, { Location: '/login?wrong=1' }); return response.end(); }
          response.writeHead(303, { Location: '/', 'Set-Cookie': `rexdesk=${desk.peers.session()}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000` }); return response.end();
        }
        if (url.pathname === '/login' && request.method === 'GET') { const page = readFileSync(path.join(root, 'public', 'login.html'), 'utf8'); response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); return response.end(url.searchParams.has('wrong') ? page.replace('class="wrong"', 'class="wrong show"') : page); }
        if (url.pathname === '/login' && request.method === 'POST') {
          let raw = ''; for await (const chunk of request) { raw += chunk; if (raw.length > 4096) break; }
          const key = new URLSearchParams(raw).get('key') || '';
          if (!desk.peers.checkKey(key.trim())) { response.writeHead(303, { Location: '/login?wrong=1' }); return response.end(); }
          response.writeHead(303, { Location: '/', 'Set-Cookie': `rexdesk=${desk.peers.session()}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000` }); return response.end();
        }
        if (!desk.peers.checkKey(request.headers['x-rex-peer-key']) && !desk.peers.checkSession(request.headers.cookie)) {
          if (request.method === 'GET' && !url.pathname.startsWith('/api/')) { response.writeHead(303, { Location: '/login' }); return response.end(); }
          return json(response, 401, { error: 'Sign in with the key from your Rex Desk first.' });
        }
        peerSignedIn = true;
        }
      }
      if (url.pathname.startsWith('/local-ai/')) {
        if (remoteSocket) return json(response, 403, { error: 'Agents connect on this computer only.' });
        const token = request.headers['x-api-key'] || request.headers.authorization?.replace(/^Bearer /i, '');
        if (!session?.desk?.scope(token)) return json(response, 401, { type: 'error', error: { type: 'authentication_error', message: 'Supply the Rex Desk run token.' } });
        const [, , serverId, ...rest] = url.pathname.split('/');
        await bridge(session.desk.localAi, serverId, `/${rest.join('/')}`, request, response, request.method === 'POST' ? await body(request, 50 * 1024 * 1024) : undefined); return;
      }
      if (url.pathname.startsWith(BRIDGE_PATH)) {
        if (remoteSocket) return json(response, 403, { error: 'Agents connect on this computer only.' });
        const bearer = request.headers.authorization?.replace(/^Bearer /i, '');
        if (!session?.desk?.scope(bearer) && !session?.desk?.readyScope(bearer)) return json(response, 401, { error: 'Supply the Rex Desk run token.' });
        const asked = request.method === 'POST' ? await body(request, 20 * 1024 * 1024) : undefined;
        const scope = session?.desk?.scope(bearer) || (onlyHello(request.method, asked) ? session?.desk?.readyScope(bearer) : null);
        if (!scope?.runId) return json(response, 401, { error: 'Supply the Rex Desk run token.' });
        let name = ''; try { name = decodeURIComponent(url.pathname.slice(BRIDGE_PATH.length)); } catch { /* not a name */ }
        const desk = session.desk, config = desk.bridgeTarget(scope.runId, name);
        if (!config) return json(response, 404, { error: 'This run cannot use that server.' });
        // Its own connection per address, so projects that share a server name never swap connections.
        await handleBridge(work => desk.toolbox.signed(name, config, work, `signed ${name} ${config.url}`), name, request, response, asked, bridgeWatch(desk, scope.runId, name, client => bridgeOff(desk, name, config, client))); return;
      }
      // A step of a run's own tools (src/outside/mark.js).
      if (url.pathname === '/mcp-step') {
        if (remoteSocket || request.method !== 'POST') return json(response, 403, { error: 'Agents connect on this computer only.' });
        const desk = session?.desk, scope = desk?.scope(request.headers.authorization?.replace(/^Bearer /i, ''));
        if (!scope?.runId) return json(response, 401, { error: 'Supply the Rex Desk run token.' });
        const asked = await body(request, 20 * 1024 * 1024);
        const reason = asked.step ? await stepGate(desk, scope.runId, String(asked.folder || ''), String(asked.step), asked.input || {}) : '';
        return json(response, 200, { reason, held: held(desk.store, scope.runId) });
      }
      if (url.pathname === '/mcp') {
        const token = request.headers.authorization?.replace(/^Bearer /i, '');
        if (!session || waiting()) return json(response, 401, { error: 'Rex Desk is locked. Sign in to the dashboard first.' });
        const desk = session.desk, early = desk.scope(token) || desk.readyScope(token);
        if (!early) return json(response, 401, { error: 'Supply the Rex Desk bearer token.' });
        if (!['POST', 'GET', 'DELETE'].includes(request.method)) return json(response, 405, { error: 'Use Streamable HTTP.' });
        const asked = request.method === 'POST' ? await body(request) : undefined, scope = desk.scope(token) || (onlyHello(request.method, asked) ? desk.readyScope(token) : null);
        if (!scope) return json(response, 401, { error: 'Supply the Rex Desk bearer token.' });
        await handleMcp(desk, scope, request, response, asked); return;
      }
      const origin = request.headers.origin;
      if (origin && origin !== `http://${host}` && origin !== `https://${host}`) return json(response, 403, { error: 'Cross-origin dashboard requests are blocked.' });
      if (request.method !== 'GET' && request.headers['x-rex-desk'] !== '1') return json(response, 403, { error: 'Missing dashboard request header.' });
      if (request.method === 'GET' && url.searchParams.has('window') && !url.pathname.startsWith('/api/')) {
        const given = url.searchParams.get('window'); url.searchParams.delete('window');
        response.writeHead(303, { Location: url.pathname + url.search, 'Cache-Control': 'no-store', ...(sameSecret(given, windowKey()) ? { 'Set-Cookie': windowCookie() } : {}) });
        return response.end();
      }
      if (url.pathname === '/api/auth' || url.pathname.startsWith('/api/auth/')) return await handleAuth(request, response, url, peerSignedIn);
      if ((url.pathname.startsWith('/api/') || url.pathname.startsWith('/artifacts/')) && !signedIn(request) && !peerSignedIn && !keyed) {
        // A page or file opened in a window gets a page that says what to do, never raw JSON.
        if (url.pathname.startsWith('/artifacts/') && request.method === 'GET') return signInPage(response);
        return json(response, 401, { error: 'Sign in to Rex Desk.', signIn: true });
      }
      if ((url.pathname.startsWith('/api/') || url.pathname.startsWith('/artifacts/')) && waiting()) return json(response, 401, { error: waiting().line, signIn: true, waiting: waiting() });
      const store = session?.store, desk = session?.desk;
      // Each account's key lives in its own locked workspace, so one account never sees or changes another's backup.
      if (url.pathname === '/api/events' && request.method === 'GET') {
        response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
        response.write('event: connected\ndata: {}\n\n'); clients.add(response);
        const heartbeat = setInterval(() => response.write(': keepalive\n\n'), 25000);
        request.on('close', () => { clients.delete(response); clearInterval(heartbeat); }); return;
      }
      if (url.pathname.startsWith('/api/peer/')) {
        if (!desk.peers.checkKey(request.headers['x-rex-peer-key'])) return json(response, 401, { error: 'Wrong key.' });
        const node = String(request.headers['x-rex-peer-node'] || ''), peerUrl = String(request.headers['x-rex-peer-url'] || '');
        if (node && /^http:\/\/100\.\d+\.\d+\.\d+:\d+$/.test(peerUrl)) desk.peers.remember({ id: node, name: decodeURIComponent(String(request.headers['x-rex-peer-name'] || '')).slice(0, 40), url: peerUrl });
        if (url.pathname === '/api/peer/hello') return json(response, 200, desk.peers.self);
        if (url.pathname === '/api/peer/pull') return json(response, 200, desk.peers.serve({ since: Number(url.searchParams.get('since')) || 0, filesSince: Number(url.searchParams.get('files')) || 0 }));
        return json(response, 404, { error: 'API route not found.' });
      }
      if (url.pathname === '/api/devices/qr' && request.method === 'GET') {
        const address = desk.peers.status(desk.port).self?.addresses?.[0]; if (!address) return json(response, 404, { error: 'Turn on connecting from other devices first.' });
        const svg = await QRCode.toString(`${address.replace(/\/$/, '')}/login?key=${encodeURIComponent(desk.peers.key())}`, { type: 'svg', margin: 2, color: { dark: '#111418', light: '#ffffff' } });
        response.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' }); return response.end(svg);
      }
      if (url.pathname.startsWith('/api/phone-relay')) {
        if (response.rexRemote) return json(response, 403, { error: 'Approve phones on the computer itself.' });
        if (url.pathname === '/api/phone-relay' && request.method === 'GET') return json(response, 200, desk.phoneRelay.view());
        if (url.pathname === '/api/phone-relay' && request.method === 'POST') {
          const input = await body(request);
          if (input.action === 'enable') return json(response, 200, desk.phoneRelay.setEnabled(input.on));
          if (input.action === 'ask-now') return json(response, 200, desk.phoneRelay.askNow());
          if (input.action === 'approve') return json(response, 200, desk.phoneRelay.approve(input.device, input.code));
          if (input.action === 'deny') return json(response, 200, desk.phoneRelay.deny(input.device));
          if (input.action === 'forget') return json(response, 200, desk.phoneRelay.forget(input.device));
          throw new Error('Unknown action.');
        }
      }
      if (url.pathname === '/api/computers' && request.method === 'GET') {
        const token = desk.net.token(); if (!token) return json(response, 200, { computers: [] });
        return json(response, 200, await accountComputers(token, accountOptions).catch(() => ({ computers: [] })));
      }
      if (url.pathname === '/api/peers' && request.method === 'GET') return json(response, 200, desk.peers.status(desk.port));
      if (url.pathname === '/api/peers' && request.method === 'POST') {
        const input = await body(request);
        if (input.action === 'rename') { const status = desk.peers.rename(input.name); desk.phoneRelay?.sayName(); return json(response, 200, status); }
        if (input.action === 'remote') return json(response, 200, desk.peers.setRemote(input.on));
        if (input.action === 'https-check') { await desk.peers.https.check(); return json(response, 200, desk.peers.status(desk.port)); }
        if (input.action === 'https-on') { await desk.peers.https.create(); return json(response, 200, desk.peers.status(desk.port)); }
        if (input.action === 'https-off') { await desk.peers.https.remove(); return json(response, 200, desk.peers.status(desk.port)); }
        if (input.action === 'join') return json(response, 200, desk.peers.join(input.key));
        if (input.action === 'add') return json(response, 200, await desk.peers.add(input.url));
        if (input.action === 'remove') return json(response, 200, desk.peers.remove(input.id));
        throw new Error('Unknown action.');
      }
      if (url.pathname === '/api/about' && request.method === 'GET') return json(response, 200, await aboutRexDesk({ store, rooms: desk.rooms.list(), update: updates.status(), install: process.env.REX_DESK_EXE ? path.dirname(process.env.REX_DESK_EXE) : root, fresh: url.searchParams.has('fresh') }));
      if (url.pathname === '/api/state') { const snapshot = desk.snapshot(); setImmediate(() => desk.chatsShown?.()); return jsonCached(response, request, 200, { ...snapshot, ...(response.rexRemote ? { ...relaySlim(snapshot, desk.peers?.self.name), mcpExpired: (snapshot.mcpExpired || []).map(item => ({ ...item, elsewhere: true })) } : {}), ...(response.rexRemote ? {} : { signing: signing.waiting(), computerAsks: lockCalls.waiting(), ...(lockFirst() ? { lockFirst: true } : {}) }), update: { ...updates.status(), whenIdle: Boolean(updateWhenIdle), busy: busyAgents(store) }, cloudSync: session.cloud || null, flags: featureFlags.values(), account: { id: deskId(), email: session.email, role: role() }, code: codeVersion(), build: encodeURIComponent(buildToken()), surveyStamp, ...(devSkipSetup() && !response.rexRemote ? { devSkipSetup: true } : {}) }); }
      if (['/api/database/turso-start', '/api/database/turso-finish', '/api/database/connect'].includes(url.pathname)) ownDatabaseOnly();
      if (url.pathname === '/api/database/turso-start' && request.method === 'POST') { tursoPending?.cancel(); tursoPending = await tursoSignIn(); return json(response, 200, { url: tursoPending.url }); }
      if (url.pathname === '/api/database/turso-finish' && request.method === 'POST') {
        if (!tursoPending) throw new Error('Start the Turso sign-in first.');
        const pending = tursoPending;
        try { const made = await provisionDatabase(await pending.token); return json(response, 200, { ...await store.cloud.connect({ url: made.url, authToken: made.authToken }), database: made.database }); }
        finally { if (tursoPending === pending) tursoPending = null; }
      }
      if (url.pathname === '/api/database/account-start' && request.method === 'POST') {
        accountPending?.cancel(); accountPending = null;
        if (session.account) return json(response, 200, { url: '' });
        accountPending = await accountSignIn(accountOptions); return json(response, 200, { url: accountPending.url });
      }
      if (url.pathname === '/api/database/account-finish' && request.method === 'POST') {
        if (!accountPending && !session.account) throw new Error('Start the Rex Desk sign-in first.');
        const started = accountPending, pending = started ? started.session : Promise.resolve(session.account);
        let done = true;
        try {
          const waited = await settled(pending);
          if (waited === WAITING) { done = false; return json(response, 200, { waiting: true }); }
          const signedIn = waited, made = await accountDatabase(signedIn.token, accountOptions);
          const status = await store.cloud.connect({ url: made.url, authToken: made.authToken });
          const before = (session.account || store.cloud.account.saved)?.user?.id;
          if (before && before !== signedIn.user?.id) await desk.outside?.leave();
          store.cloud.account.save(signedIn, made); session.account = null;
          surveyCheck();
          return json(response, 200, { ...status, ...store.cloud.status(), created: Boolean(made.created) });
        } catch (error) { if (error.status === 401) session.account = null; throw error; }
        finally { if (done && started && accountPending === started) accountPending = null; }
      }
      if (url.pathname === '/api/net/sign-in' && request.method === 'POST') {
        accountPending?.cancel(); accountPending = await accountSignIn(accountOptions);
        const started = accountPending;
        void started.session.then(signedIn => { const link = store.cloud.account; if (!link.signedIn && link.takes(signedIn.user)) { link.save(signedIn, {}); void store.cloud.goOn().catch(() => {}); } else session.account = signedIn; store.event('', 'net-thread', { signedIn: true }); surveyCheck(); })
          .catch(() => {}).finally(() => { if (accountPending === started) accountPending = null; });
        return json(response, 200, { url: started.url });
      }
      if (url.pathname.startsWith('/api/billing') && (request.method === 'POST' || request.method === 'GET')) {
        const token = session.account?.token || store.cloud.account?.saved?.token;
        const who = session.account?.user || store.cloud.account?.saved?.user || null;
        if (url.pathname === '/api/billing' && request.method === 'GET') {
          if (!token) return json(response, 200, { signedIn: false });
          // Read-only: opening Backup never joins the cloud by itself. Cached a minute so repeated asks cost nothing; the plan watcher clears it on payment.
          if (billingSeen?.token === token && Date.now() - billingSeen.at < 60000 && !url.searchParams.has('fresh')) return json(response, 200, { ...billingSeen.answer, watching: Boolean(billingWatch) });
          const me = await accountMe(token, accountOptions).catch(error => ({ error: error.reason ? 'Rex Desk could not connect. Check the internet and try again.' : error.message }));
          const details = me.space?.paid ? await billingDetails(token, accountOptions).catch(() => null) : null;
          const answer = { signedIn: true, email: who?.email || me.user?.email || '', plan: me.plan || '', space: me.space || null, offer: me.offer || null, card: details?.card || null, invoices: details?.invoices || [], error: me.error || '' };
          if (!me.error) billingSeen = { token, at: Date.now(), answer };
          return json(response, 200, { ...answer, watching: Boolean(billingWatch) });
        }
        if (!token) throw new Error('Sign in with your Rex Desk account first (Settings, Backup and updates).');
        if (url.pathname === '/api/billing/pack' && request.method === 'GET') return json(response, 200, await billingPackQuote(token, accountOptions));
        const input = await body(request); billingSeen = null;
        if (url.pathname === '/api/billing/checkout') { const result = await billingCheckout(token, input.offer === 'year' ? 'year' : 'month', accountOptions); watchPlan(token); return json(response, 200, result); }
        if (url.pathname === '/api/billing/offer') { const result = await billingOffer(token, String(input.lang || 'en'), accountOptions); watchPlan(token, result.at); return json(response, 200, result); }
        if (url.pathname === '/api/billing/offer/close') return json(response, 200, await billingOfferClose(token, accountOptions));
        if (url.pathname === '/api/billing/portal') return json(response, 200, await billingPortal(token, accountOptions));
        if (url.pathname === '/api/billing/pack') { const result = await billingPack(token, input, accountOptions); if (store.cloud.checkSpace) { store.cloud.spaceAt = 0; void store.cloud.checkSpace(); } return json(response, 200, result); }
      }
      if (url.pathname === '/api/study' && request.method === 'POST') {
        const token = session.account?.token || store.cloud.account?.saved?.token;
        // 409, not 401: a 401 here would sign this browser out of the desk; the guide shows its own Sign in instead.
        if (!token) return json(response, 409, { error: 'Sign in with your Rex Desk account first (Settings, Backup and updates).', signedOut: true });
        return json(response, 200, { url: await studyAddress(token, await body(request), accountOptions) });
      }
      if (url.pathname.startsWith('/api/lock/')) {
        const name = url.pathname.slice(10); if (request.method !== 'POST' || !LOCK_CALLS.has(name)) return json(response, 404, { error: 'API route not found.' });
        if (response.rexRemote) return json(response, 403, HERE_ONLY);
        try { return json(response, 200, await lockCalls.run(name, await body(request))); } catch (error) { return accountNo(response, error); }
      }
      if (url.pathname.startsWith('/api/signing/')) {
        const name = url.pathname.slice(13); if (request.method !== 'POST' || !SIGNING_CALLS.has(name)) return json(response, 404, { error: 'API route not found.' });
        if (response.rexRemote && !READING.has(name)) return json(response, 403, HERE_ONLY);
        // Who asks to come in, and the number, is for the window on this computer only.
        try { const answer = await signing.run(name, await body(request)); return json(response, 200, response.rexRemote ? { ...answer, asks: [], readOnly: true } : answer); } catch (error) { return accountNo(response, error); }
      }
      // Sign out everywhere ends every sign-in of the account and its cloud keys; chats and files here are untouched, and the next sign-in gets a fresh backup key.
      if (url.pathname === '/api/account/sign-out-everywhere' && request.method === 'POST') {
        const token = session.account?.token || store.cloud.account?.saved?.token;
        if (!token) return json(response, 400, { error: 'Sign in with your Rex Desk account first.' });
        const signedOutHere = () => { session.account = null; store.cloud.account.clear(); billingSeen = null; desk.phoneRelay?.stop?.(); notify(); };
        await desk.outside?.leave();
        try { await accountRevokeAll(token, accountOptions); }
        catch (error) {
          if (error.code === 'confirm_needed') return accountNo(response, error);
          if (error.status === 401) { signedOutHere(); return json(response, 200, { done: false, outcome: 'ended' }); }
          // Did the sign-ins end before the failure? Then this computer is signed out too, but the rest is not confirmed.
          const stillIn = await accountMe(token, accountOptions).then(() => true, failed => failed.status !== 401);
          if (!stillIn) { signedOutHere(); return json(response, 200, { done: false, outcome: 'partial' }); }
          return json(response, 200, { done: false, outcome: 'unreachable' });
        }
        signedOutHere();
        return json(response, 200, { done: true });
      }
      if (url.pathname === '/api/database/account-signout' && request.method === 'POST') { await desk.outside?.leave(); await store.cloud.account.signOut(); notify(); return json(response, 200, store.cloud.status()); }
      if (url.pathname === '/api/database/disconnect' && request.method === 'POST') { const status = await store.cloud.disconnect(); notify(); return json(response, 200, status); }
      if (url.pathname === '/api/database/connect' && request.method === 'POST') return json(response, 200, await store.cloud.connect(await body(request)));
      if (url.pathname === '/api/database/parts' && request.method === 'PUT') { const parts = store.cloud.setParts(await body(request)); notify(); return json(response, 200, { parts, status: store.cloud.status() }); }
      // A large backup on a busy cloud can take minutes: after a minute the answer is "still going", and the work carries on by itself.
      if (url.pathname === '/api/database/sync' && request.method === 'POST') { const check = store.cloud.retry().then(() => store.cloud.verify()); check.catch(() => {}); const done = await Promise.race([check, new Promise(resolve => { const timer = setTimeout(() => resolve(null), 60000); timer.unref?.(); })]); return json(response, 200, done ? { ...done, status: store.cloud.status() } : { stillGoing: true, status: store.cloud.status() }); }
      if (url.pathname === '/api/repositories/inspect' && request.method === 'POST') return json(response, 200, await inspectRepository((await body(request)).path));
      if (url.pathname === '/api/repositories/pick' && request.method === 'POST') return json(response, 200, await pickRepositoryFolder());
      if (url.pathname === '/api/repositories/discover' && request.method === 'GET') {
        const configured = store.config().repositories.map(item => item.path).filter(Boolean);
        return json(response, 200, { repositories: discoverRepositories([...configured.map(item => path.dirname(item)), path.dirname(root)], configured) });
      }
      if (url.pathname === '/api/report' && request.method === 'GET') return json(response, 200, await weeklyReport(store, { from: url.searchParams.get('from'), to: url.searchParams.get('to'), detail: taskId => desk.sources.taskDetail(taskId, { refresh: true }) }));
      if (url.pathname.startsWith('/api/voice/')) {
        const control = store.config().control || {}, language = url.searchParams.get('language') || control.language || 'en';
        const elevenKey = () => { const saved = store.get('secret', 'elevenlabs'); return saved ? store.decrypt(saved) : ''; };
        const engines = () => ({ local: voice.status().installed, gemini: Boolean(desk.openRouterKey()), elevenlabs: Boolean(elevenKey()) });
        // Recordings stay on this computer unless the person picked an online engine themselves: a saved key alone never sends audio.
        const chosen = () => store.get('voice', 'engine')?.engine || 'local';
        const run = (engine, audio) => engine === 'gemini' ? transcribeGemini(audio, language, desk.openRouterKey(), { fetcher: noted(fetch, desk.usage.notes) }) : engine === 'elevenlabs' ? transcribeElevenLabs(audio, language, elevenKey()) : voice.transcribe(audio, language);
        if (url.pathname === '/api/voice/engines' && request.method === 'GET') return json(response, 200, { engine: chosen(), available: engines(), local: voice.status() });
        if (url.pathname === '/api/voice/engine' && request.method === 'POST') {
          const engine = String((await body(request)).engine || '');
          if (!['local', 'gemini', 'elevenlabs'].includes(engine)) return json(response, 400, { error: 'Choose local, gemini or elevenlabs.' });
          if (!engines()[engine]) return json(response, 400, { error: engine === 'local' ? 'Install the voice model first.' : engine === 'gemini' ? 'Add your OpenRouter key first (Settings → AI).' : 'Add your ElevenLabs key first.' });
          store.put('voice', 'engine', { id: 'engine', engine }); return json(response, 200, { engine });
        }
        // Only a short one-use token goes to the browser, which connects straight to ElevenLabs; the account key stays here.
        if (url.pathname === '/api/voice/stream-token' && request.method === 'POST') {
          const key = elevenKey();
          if (!key) return json(response, 400, { error: 'Add your ElevenLabs key first.' });
          try { return json(response, 200, await mintScribeToken(key)); }
          catch (error) { return json(response, 502, { error: error.message }); }
        }
        if (url.pathname === '/api/voice/key' && request.method === 'POST') {
          const key = String((await body(request)).key || '').trim();
          if (!key) { store.delete('secret', 'elevenlabs'); if (chosen() === 'elevenlabs') store.put('voice', 'engine', { id: 'engine', engine: 'local' }); return json(response, 200, { saved: false }); }
          if (key.length < 20) return json(response, 400, { error: 'That does not look like an ElevenLabs API key.' });
          store.put('secret', 'elevenlabs', store.encrypt(key)); return json(response, 200, { saved: true });
        }
        if (url.pathname === '/api/voice/install' && request.method === 'POST') { void voice.install().then(notify, notify); return json(response, 202, voice.status()); }
        if (url.pathname === '/api/voice/prepare' && request.method === 'POST') return json(response, 200, { ready: chosen() === 'local' ? await voice.prepare(language) : true });
        if (url.pathname === '/api/voice/transcribe' && request.method === 'POST') {
          const audio = await rawBody(request), wanted = url.searchParams.get('engine') || chosen(), ready = engines();
          // "On this computer" not installed yet: say so, never upload.
          if (wanted === 'local' && !ready.local) return json(response, 400, { error: 'The voice model on this computer is not installed. Install it, or choose an online voice, in the Voice dialog.' });
          // A chosen online engine that lost its key falls back to the on-computer model, which never uploads.
          const engine = ready[wanted] ? wanted : 'local', switched = engine !== wanted ? 'The chosen voice engine is not set up, so the on-computer model was used.' : '';
          if (!ready[engine]) return json(response, 400, { error: 'No voice engine is ready. Install the on-computer model, or add an online voice key, in the Voice dialog.' });
          if (engine !== 'local') try { const started = Date.now(); return json(response, 200, { ...await run(engine, audio), ms: Date.now() - started }); } catch (error) { if (!engines().local) throw error; return json(response, 200, { ...await voice.transcribe(audio, language), fallback: `${error.message} Used the voice model on this computer instead.` }); }
          // The on-computer model gets about 20 s; still loading after that gives a plain "still starting" instead of the engine log, never an online fallback.
          try { return json(response, 200, { ...await voice.transcribe(audio, language, { waitMs: LOCAL_VOICE_WAIT_MS }), ...(switched ? { fallback: switched } : {}) }); } catch (error) {
            if (!error.starting) throw error;
            return json(response, 503, { error: 'The voice engine on this computer is still starting. Try again in a moment.', starting: true });
          }
        }
        if (url.pathname === '/api/voice/compare' && request.method === 'POST') {
          const audio = await rawBody(request), ready = Object.entries(engines()).filter(([, on]) => on).map(([engine]) => engine);
          const results = await Promise.all(ready.map(async engine => { const started = Date.now(); try { const result = await run(engine, audio); return { engine, text: result.text, model: result.model || '', ms: Date.now() - started }; } catch (error) { return { engine, error: error.message, ms: Date.now() - started }; } }));
          return json(response, 200, { language, results });
        }
        return json(response, 404, { error: 'Unknown voice request.' });
      }
      if (url.pathname.startsWith('/api/computer') || url.pathname.startsWith('/api/voice')) {
        const control = store.config().control || {};
        if (url.pathname === '/api/computer' && request.method === 'GET') return json(response, 200, { platform: computer.key, catalog: computer.catalog(), control, voice: { ...voice.status(), sizeMB: voice.size() } });
        if (control.enabled === false) return json(response, 403, { error: 'Voice and control is off. Turn it on at the top of Settings → Voice and control.' });
        if (url.pathname === '/api/voice/install' && request.method === 'POST') { void voice.install().then(notify, notify); return json(response, 202, voice.status()); }
        if (url.pathname === '/api/voice/prepare' && request.method === 'POST') return json(response, 200, { ready: await voice.prepare(url.searchParams.get('language') || control.language || 'en') });
        if (url.pathname === '/api/voice/transcribe' && request.method === 'POST') { try { return json(response, 200, await voice.transcribe(await rawBody(request), url.searchParams.get('language') || control.language || 'en', { waitMs: LOCAL_VOICE_WAIT_MS })); } catch (error) { if (!error.starting) throw error; return json(response, 503, { error: error.message, starting: true }); } }
        return json(response, 404, { error: 'Unknown computer request.' });
      }
      if (url.pathname === '/api/query' && request.method === 'POST') return json(response, 200, await desk.query.ask((await body(request)).text));
      if (url.pathname === '/api/repositories/scan' && request.method === 'POST') { await desk.scanRepositories(); return json(response, 200, desk.snapshot().catalog); }
      if (url.pathname === '/api/repositories/catalog' && request.method === 'GET') return json(response, 200, store.list('repository'));
      if (url.pathname === '/api/sidebar' && request.method === 'POST') {
        const input = await body(request), kind = input.kind;
        if (!['agents', 'rooms'].includes(kind)) throw new Error('Say which list: agents or rooms.');
        const ids = list => Array.isArray(list) ? [...new Set(list.map(String).filter(id => /^[A-Za-z0-9_-]{1,80}$/.test(id)))].slice(0, 500) : undefined;
        const saved = store.get('sidebar', 'main') || {}, order = ids(input.order), pins = ids(input.pins);
        const next = { ...saved, [kind]: { ...(saved[kind] || {}), ...(order ? { order } : {}), ...(pins ? { pins } : {}) } };
        store.put('sidebar', 'main', next); notify(); return json(response, 200, next);
      }
      // An agent sits in at most one group (the first naming it); names are cut to 60 characters.
      if (url.pathname === '/api/sidebar/groups' && request.method === 'POST') {
        const input = await body(request);
        if (!Array.isArray(input.groups)) throw new Error('Send the list of groups.');
        const id = value => /^[A-Za-z0-9_-]{1,80}$/.test(String(value || '')) ? String(value) : '';
        const seen = new Set(), taken = new Set(), groups = [];
        for (const group of input.groups.slice(0, 100)) {
          const key = id(group?.id), name = String(group?.name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
          if (!key || !name || seen.has(key)) continue; seen.add(key);
          const agents = (Array.isArray(group.agents) ? group.agents : []).map(id).filter(agent => agent && !taken.has(agent) && taken.add(agent)).slice(0, 500);
          groups.push({ id: key, name, agents });
        }
        const next = { ...(store.get('sidebar', 'main') || {}), groups };
        store.put('sidebar', 'main', next); notify(); return json(response, 200, next);
      }
      if (url.pathname === '/api/folders' && request.method === 'GET') return json(response, 200, folderStatus({ dataRoot, store, memory: memoryFolder() }));
      if (url.pathname === '/api/folders/files' && request.method === 'POST') { await moveMedia(store, (await body(request)).to); return json(response, 200, folderStatus({ dataRoot, store, memory: memoryFolder() })); }
      if (url.pathname === '/api/folders/move' && request.method === 'POST') {
        const input = await body(request);
        if (dataDirectory) throw new Error('This copy of Rex Desk runs with a fixed data folder, so it cannot move it.');
        if ((desk.live?.size || 0) > 0) throw new Error('Agents are working. Wait until they finish, then move the folder.');
        // The AI memory stays in the home folder, shared by every account on this computer.
        if (input.kind === 'memory') throw new Error('The AI memory stays in your home folder, where every account on this computer reads it.');
        planDataMove(dataRoot, input.to);
        if (input.restart) { restartWanted = true; return json(response, 200, { restarting: true }); }
        return json(response, 200, folderStatus({ dataRoot, store, memory: memoryFolder() }));
      }
      if (url.pathname === '/api/folders/pick' && request.method === 'POST') return json(response, 200, await pickRepositoryFolder());
      if (url.pathname === '/api/folders/open' && request.method === 'POST') {
        const status = folderStatus({ dataRoot, store, memory: memoryFolder() }), folder = { data: status.data, memory: status.memory, files: status.files }[(await body(request)).kind];
        if (!folder) throw new Error('Unknown folder.');
        mkdirSync(folder, { recursive: true });
        spawn(process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open', [folder], { detached: true, stdio: 'ignore' }).on('error', error => console.error('open folder:', error.message)).unref();
        return json(response, 200, { opened: folder });
      }
      if (url.pathname === '/api/schedule/run' && request.method === 'POST') return json(response, 200, await desk.runSchedule());
      if (url.pathname === '/api/update/check' && request.method === 'POST') { const status = await updates.check(); notify(); return json(response, 200, status); }
      if (url.pathname === '/api/update/reveal' && request.method === 'POST') return json(response, 200, await updates.reveal());
      if (url.pathname === '/api/update/install' && request.method === 'POST') {
        const input = await body(request), busy = busyAgents(store);
        if (input.cancel) { updateWhenIdle = false; notify(); return json(response, 200, { whenIdle: false }); }
        if (busy.length) {
          // Installing restarts Rex Desk and would cut agents off, so it can wait for them.
          if (input.whenIdle) { updateWhenIdle = { language: String(input.language || '') }; notify(); return json(response, 200, { whenIdle: true, busy }); }
          throw new Error(`${busy.join(', ')} ${busy.length === 1 ? 'is' : 'are'} still working. Update when ${busy.length === 1 ? 'it finishes' : 'they finish'}, or stop ${busy.length === 1 ? 'it' : 'them'} first.`);
        }
        try { await installNow(String(input.language || '')); } catch (error) { notify(); throw error; }
        return json(response, 200, { restarting: true });
      }
      if (url.pathname === '/api/autostart' && request.method === 'GET') return json(response, 200, autostartStatus());
      if (url.pathname === '/api/autostart' && request.method === 'POST') return json(response, 200, await setAutostart(Boolean((await body(request)).enabled), root));
      if (url.pathname === '/api/github' && request.method === 'GET') return json(response, 200, await githubAccounts());
      if (url.pathname === '/api/github/login' && request.method === 'POST') return json(response, 200, await startGithubLogin());
      if (url.pathname === '/api/github/login' && request.method === 'DELETE') return json(response, 200, cancelGithubLogin());
      if (url.pathname === '/api/github/switch' && request.method === 'POST') return json(response, 200, await switchGithubAccount((await body(request)).user));
      if (url.pathname === '/api/repositories/clone' && request.method === 'POST') return json(response, 200, await cloneRepository((await body(request)).repository, process.env.REX_CLONE_DIR || path.dirname(root)));
      if (url.pathname === '/api/repositories/branch-preview' && request.method === 'POST') {
        const input = await body(request);
        return json(response, 200, { branch: issueBranch(input.pattern, { prefix: input.prefix || 'temp/rex' }) });
      }
      if (url.pathname === '/api/survey' && request.method === 'POST') {
        const input = await body(request), clean = value => String(value || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 120);
        const answer = { age: clean(input.age).slice(0, 40), heard: (Array.isArray(input.heard) ? input.heard : []).map(item => clean(item).slice(0, 30)).filter(Boolean).slice(0, 20), other: clean(input.other), ...(Number(input.round) > 0 ? { round: Math.trunc(Number(input.round)) } : {}), at: new Date().toISOString() };
        store.put('survey', 'main', { ...answer, sent: false });
        void sendSurvey();
        return json(response, 200, { saved: true });
      }
      if (url.pathname === '/api/survey/status' && request.method === 'GET') return json(response, 200, await survey.status());
      if (url.pathname === '/api/welcome' && request.method === 'POST') return json(response, 200, desk.welcome.keep(await body(request)));
      if (url.pathname === '/api/welcome/start' && request.method === 'POST') return json(response, 200, await desk.welcome.start(fromRequest(request, await body(request), typedHere(desk, request, response))));
      if (url.pathname === '/api/survey/skip' && request.method === 'POST') { survey.skip((await body(request)).round); return json(response, 200, { saved: true }); }
      if (url.pathname === '/api/config' && request.method === 'PUT') { const before = new Set(store.config().repositories.map(item => path.resolve(item.path).toLowerCase())), saved = store.saveConfig(await body(request)); desk.rememberProjects((saved.repositories || []).map(item => item.path).filter(folder => !before.has(path.resolve(folder).toLowerCase()))); desk.agents.invalidate(); void desk.refreshModels().catch(() => {}); return json(response, 200, saved); }
      if (url.pathname === '/api/local-ai' && request.method === 'GET') return json(response, 200, await desk.localAi.status());
      if (url.pathname === '/api/local-ai/servers' && request.method === 'POST') { const input = await body(request); desk.localAi.addServer(input); return json(response, 200, await desk.localAi.status()); }
      if (url.pathname === '/api/local-ai/servers' && request.method === 'DELETE') { desk.localAi.removeServer(String(url.searchParams.get('id') || '')); return json(response, 200, await desk.localAi.status()); }
      if (url.pathname === '/api/local-ai/servers' && request.method === 'PUT') { const input = await body(request); desk.localAi.updateServer(String(input.id || ''), input); return json(response, 200, await desk.localAi.status()); }
      if (url.pathname === '/api/local-ai/setup' && request.method === 'POST') return json(response, 200, desk.localAi.setup());
      if (url.pathname === '/api/local-ai/pull' && request.method === 'POST') return json(response, 200, desk.localAi.pull((await body(request)).model));
      if (url.pathname === '/api/local-ai/models' && request.method === 'DELETE') { const status = await desk.localAi.remove(String(url.searchParams.get('model') || '')); desk.specialists.normalizeModels(); return json(response, 200, status); }
      if (url.pathname === '/api/local-ai/suggestions' && request.method === 'GET') return json(response, 200, { items: await desk.localAi.suggestions() });
      if (url.pathname === '/api/local-ai/huggingface' && request.method === 'GET') return json(response, 200, { items: await desk.localAi.searchHuggingFace(url.searchParams.get('q')) });
      if (url.pathname === '/api/agents/tools' && request.method === 'GET') {
        const run = desk.toolsRunOf(url.searchParams.get('agent') || 'main'), slash = desk.slashTools(run);
        return json(response, 200, { ...desk.toolsInventory(run).items, commands: slash?.commands || [] });
      }
      if (url.pathname === '/api/market' && request.method === 'GET') return json(response, 200, marketList(desk));
      if (url.pathname === '/api/market/switch' && request.method === 'POST') { const input = await body(request); setToolOff(store, String(input.agent || ''), String(input.key || ''), input.on === false); return json(response, 200, marketList(desk)); }
      if (url.pathname === '/api/market/team' && request.method === 'POST') { const input = await body(request), key = String(input.key || ''), team = String(input.team || ''); if (key.startsWith('hook:')) setHookTeam(desk, key.slice(5), team); else setItemTeam(store, key, team); return json(response, 200, marketList(desk)); }
      if (url.pathname === '/api/agents/login' && request.method === 'POST') { const input = await body(request); return json(response, 200, desk.agents.login(aiProvider(input.provider || 'claude'), String(input.profile || ''), { background: input.background === true })); }
      if (url.pathname === '/api/agents/login' && request.method === 'GET') return json(response, 200, desk.agents.loginJob(aiProvider(url.searchParams.get('provider') || 'claude')));
      // The sign-in code goes to the hidden first-run sign-in (never kept or logged); Cancel stops it.
      if (url.pathname === '/api/agents/login/code' && request.method === 'POST') { const input = await body(request); try { return json(response, 200, desk.agents.sendLoginCode(aiProvider(input.provider || 'claude'), input.code)); } catch (error) { return json(response, 400, { error: error.message }); } }
      if (url.pathname === '/api/agents/login/cancel' && request.method === 'POST') { const input = await body(request); return json(response, 200, desk.agents.cancelLogin(aiProvider(input.provider || 'claude'))); }
      // Checked with OpenRouter first, saved encrypted only when it works; never echoed back.
      if (url.pathname === '/api/agents/openrouter-key' && request.method === 'POST') {
        const key = String((await body(request)).key || '').trim();
        const checked = await desk.agents.checkKey(key);
        if (!checked.ok) return json(response, 400, { error: checked.error });
        store.put('secret', 'openrouter', store.encrypt(key)); desk.agents.invalidate('openrouter');
        void desk.refreshModels({ provider: 'openrouter' }).then(notify, () => {});
        return json(response, 200, { ok: true, label: checked.label, freeTier: checked.freeTier });
      }
      if (url.pathname === '/api/agents/openrouter-key' && request.method === 'DELETE') { store.delete('secret', 'openrouter'); desk.agents.invalidate('openrouter'); return json(response, 200, { ok: true }); }
      if (url.pathname === '/api/agents/signout' && request.method === 'POST') { const input = await body(request); return json(response, 200, await desk.agents.signOut(aiProvider(input.provider || 'claude'), String(input.profile || ''))); }
      if (url.pathname === '/api/agents/remove' && request.method === 'POST') { const input = await body(request); return json(response, 200, desk.removeAccount(aiProvider(input.provider || 'claude'), String(input.profile || ''))); }
      if (url.pathname === '/api/agents/add' && request.method === 'POST') { const input = await body(request), provider = aiProvider(input.provider || 'claude'); const created = desk.agents.addProfile(provider, input.name); return json(response, 200, created.restored ? created : { ...created, ...desk.agents.login(provider, created.profile) }); }
      if (url.pathname === '/api/accounts/auto' && request.method === 'GET') return json(response, 200, { on: !store.get('accounts', 'auto')?.off });
      if (url.pathname === '/api/accounts/auto' && request.method === 'POST') { const on = (await body(request)).on !== false; store.put('accounts', 'auto', { id: 'auto', off: !on }); return json(response, 200, { on }); }
      if (url.pathname === '/api/agents' && request.method === 'GET') { void desk.refreshClaudeUsage().then(notify, () => {}); const overview = await desk.agents.overview({ refresh: url.searchParams.has('refresh'), quick: url.searchParams.has('quick') });
        if (!process.env.NODE_TEST_CONTEXT) void desk.loadMissingModels(Object.keys(overview).filter(provider => overview[provider]?.profiles?.some(item => item.loggedIn))).then(ran => { if (ran) notify(); }, () => {});
        return json(response, 200, overview); }
      if (url.pathname === '/api/models/refresh' && request.method === 'POST') { const input = await body(request), provider = aiProvider(input.provider || 'claude');
        // A test desk never starts the person's real AI programs.
        if (!process.env.NODE_TEST_CONTEXT || Object.hasOwn(desk, 'askModels')) { const asked = input.again ? desk.refreshModels({ provider }).catch(() => []) : desk.loadMissingModels([provider]); notify(); await asked; notify(); }
        return json(response, 200, { error: desk.modelLoads.get(provider)?.error || '' }); }
      if (url.pathname === '/api/cli/update' && request.method === 'POST') { const { provider } = await body(request); if (!CLI_PROVIDERS.includes(provider)) return json(response, 400, { error: 'Choose Claude Code, Codex or Gemini.' }); const job = desk.cliUpdates.check(provider); notify(); void job.then(notify); return json(response, 200, { started: true }); }
      if (url.pathname === '/api/agents/profile' && request.method === 'POST') {
        const input = await body(request);
        input.provider = aiProvider(input.provider || 'claude');
        const config = store.publicConfig();
        store.saveConfig({ ...config, agentProfiles: { ...config.agentProfiles, [input.provider]: input.profile ?? null } });
        // Picked by the person: an old "limited" mark does not keep the automatic switch away from it.
        if (input.profile) desk.agents.clearLimited(input.profile);
        desk.agents.invalidate(input.provider);
        void desk.accountChanged(input.provider).catch(error => store.event('', 'resume-error', { message: error.message }, true));
        return json(response, 200, await desk.agents.overview());
      }
      if (url.pathname === '/api/agents/mcp' && request.method === 'POST') {
        const { provider } = await body(request);
        aiProvider(provider);
        const command = provider === 'gemini' ? { command: agyCommand(), args: [] } : resolveCommand(provider), proxy = path.join(root, 'src', 'stdio.js');
        // Antigravity takes the server command right after its name; the others want -- before it.
        const args = [...command.args, 'mcp', 'add', ...(provider === 'claude' ? ['--scope', 'user'] : []), 'rex_desk', ...(provider === 'gemini' ? [] : ['--']), process.execPath, proxy];
        // An agent started from any profile folder must read tasks, so every profile gets the entry.
        const profiles = discoverProfiles(provider, { configured: desk.agents.selected(provider) });
        const results = [];
        for (const item of profiles) {
          if (desk.agents.mcpInstalled(provider, item.profile)) { results.push({ label: item.label, installed: true, already: true }); continue; }
          try {
            await exec(command.command, args, { env: profileEnvironment(provider, item.profile), windowsHide: true, timeout: 30000 });
            results.push({ label: item.label, installed: desk.agents.mcpInstalled(provider, item.profile) });
          } catch (error) { results.push({ label: item.label, installed: false, error: String(error.stderr || error.message).trim().split('\n').at(-1) }); }
        }
        desk.agents.invalidate(provider);
        return json(response, 200, { installed: desk.agents.mcpInstalled(provider), everywhere: results.every(item => item.installed), profiles: results });
      }
      if (url.pathname === '/api/handoff' && request.method === 'POST') {
        const input = await body(request);
        const run = input.runId ? store.get('run', input.runId) : store.list('run').filter(item => item.taskId === input.taskId && item.role === 'worker').sort((left, right) => String(right.createdAt).localeCompare(String(left.createdAt)))[0];
        const task = store.get('task', input.taskId || run?.taskId);
        if (!task) return json(response, 404, { error: 'Issue not found.' });
        const repository = store.config().repositories.find(item => item.id === run?.repositoryId);
        const messages = run ? store.events(run.id, { visible: true }).filter(event => event.kind === 'message') : [];
        return json(response, 200, { prompt: handoffPrompt({ task, run, repository, messages }) });
      }
      const teamTask = url.pathname.match(/^\/api\/team\/([^/]+)$/);
      if (teamTask && request.method === 'POST') {
        const input = await body(request), task = store.get('team-task', decodeURIComponent(teamTask[1]));
        if (!task || task.foreign) return json(response, 404, { error: 'That task is not on this computer.' });
        const managerRun = task.managerRunId;
        return json(response, 200, input.action === 'cancel' ? await desk.team.cancel(managerRun, { id: task.id }) : await desk.team.answer(managerRun, { id: task.id, text: String(input.text || '') }));
      }
      if (url.pathname === '/api/outside' || url.pathname.startsWith('/api/outside/')) {
        // Who is asking, as this request came in, never as the message says: the window here, or a phone with a yes from this computer.
        const phone = desk.phoneRelay.isRelayed(request) ? desk.phoneRelay.device(request).id : '';
        const by = !response.rexRemote ? { window: true } : phone && desk.phoneRelay.approved(phone) ? { phone } : null;
        if (url.pathname === '/api/outside' && request.method === 'GET') return json(response, 200, { ...outsideView(desk.outside, by), ...(by ? {} : { mayAsk: desk.phoneRelay.cameBefore(request)?.ref }) });
        if (request.method === 'POST') return json(response, 200, await outsideAct(desk.outside, url.pathname.slice('/api/outside/'.length), await body(request), by));
      }
      if (url.pathname === '/api/net' && request.method === 'GET') return json(response, 200, desk.net.overview());
      if (url.pathname === '/api/net/directory' && request.method === 'GET') return json(response, 200, { agents: await desk.net.directory(url.searchParams.get('q') || '') });
      const netAgent = url.pathname.match(/^\/api\/net\/agents\/([^/]+)(?:\/(pair-code|pair|request|links))?$/);
      if (netAgent) {
        const agentId = decodeURIComponent(netAgent[1]), part = netAgent[2] || '', input = request.method === 'POST' ? await body(request) : {};
        if (!part && request.method === 'POST') return json(response, 200, input.on === false ? await desk.net.unpublish(agentId) : await desk.net.publish(agentId, input));
        if (part === 'pair-code' && request.method === 'POST') return json(response, 200, await desk.net.pairCode(agentId));
        if (part === 'pair' && request.method === 'POST') return json(response, 200, await desk.net.pair(agentId, input.code));
        if (part === 'request' && request.method === 'POST') return json(response, 200, await desk.net.request(agentId, input.handle));
        if (part === 'links' && request.method === 'GET') return json(response, 200, { links: await desk.net.links(agentId) });
        if (part === 'links' && request.method === 'POST') return json(response, 200, await desk.net.linkAction(agentId, String(input.link || ''), String(input.action || '')));
      }
      const netThread = url.pathname.match(/^\/api\/net\/threads\/([^/]+)$/);
      if (netThread && request.method === 'GET') return json(response, 200, desk.net.detail(decodeURIComponent(netThread[1])));
      if (netThread && request.method === 'POST') { const input = await body(request); return json(response, 200, await desk.net.act(decodeURIComponent(netThread[1]), String(input.action || ''), input.text, Array.isArray(input.seen) ? input.seen.map(String) : [])); }
      if (url.pathname === '/api/a2a') {
        const input = request.method === 'POST' ? await body(request) : null;
        if (input) setA2a(store, { enabled: input.enabled, newKey: Boolean(input.newKey) });
        let relayError = '';
        if (input || (a2aSettings(store).enabled && !a2aSettings(store).publicCard)) await desk.a2aRelay?.tick().catch(error => { relayError = error.message; });
        const settings = a2aSettings(store), signedIn = Boolean(desk.net.token());
        const addresses = [`http://127.0.0.1:${desk.port}`, ...desk.peers.addresses(desk.port)].map(base => `${base}/.well-known/agent-card.json`);
        return json(response, 200, { enabled: settings.enabled, token: settings.enabled ? settings.token : '', addresses, public: settings.enabled && signedIn ? settings.publicCard || '' : '', signedIn, relayError });
      }
      if (url.pathname === '/api/toolbox' && request.method === 'GET') return json(response, 200, await desk.toolbox.overview());
      if (url.pathname === '/api/toolbox' && request.method === 'POST') {
        const input = await body(request), what = String(input.what || '');
        const result = what === 'install' ? await desk.toolbox.install(input.text) : what === 'add-server' ? await desk.toolbox.addServer(input) : what === 'remove-server' ? await desk.toolbox.removeServer(input.name)
          : what === 'add-skill' ? await desk.toolbox.addSkill(input.source) : what === 'remove-skill' ? desk.toolbox.removeSkill(input.name) : what === 'remove-command' ? desk.toolbox.removeCommand(input.name)
          : what === 'add-skill-file' ? desk.toolbox.addSkillFile(input) : what === 'add-command' ? desk.toolbox.addCommand(input)
          : what === 'add-hook' ? (input.team ? (HOOK_EVENTS_OK.includes(input.event) ? addTeamHook(store, input) : null) : desk.toolbox.addHook(input))
          : what === 'remove-hook' ? (String(input.name || '').startsWith('team:') ? removeTeamHook(store, input.name) : desk.toolbox.removeHook(input.name)) : null;
        if (!result) return json(response, 400, { error: 'Unknown change.' });
        if (input.team) placeInstalled(store, what, result, input.team);
        return json(response, 200, { ...result, ...(await desk.toolbox.overview()) });
      }
      if (url.pathname === '/api/setup-prompt' && request.method === 'POST') {
        const input = await body(request);
        return json(response, 200, { prompt: setupPrompt({ target: input.target, root, dataDirectory: store.directory, mcpUrl: desk.mcpUrl, profiles: { claude: desk.agents.selected('claude') } }) });
      }
      if (url.pathname === '/api/sources/orbit') url.pathname = '/api/connectors/orbit';
      else if (url.pathname.startsWith('/api/orbit/account')) url.pathname = url.pathname.replace('/api/orbit/account', '/api/connectors/orbit/account');
      const mcpAuth = url.pathname.match(/^\/api\/mcp-sign-in(?:\/(start|cancel|sign-out))?$/);
      if (mcpAuth && request.method === 'GET' && !mcpAuth[1]) return json(response, 200, { signIns: signInsFor(desk, response) });
      if (mcpAuth?.[1] && request.method === 'POST') {
        const name = String((await body(request).catch(() => ({}))).name || ''), config = desk.toolbox.servers()[name], address = addressOf(config);
        if (!address) return json(response, 400, { error: 'That server is not connected on this computer.' });
        if (mcpAuth[1] === 'start' && response.rexRemote) return json(response, 409, { error: 'Finish sign-in on the computer running Rex Desk.' });
        try {
          if (mcpAuth[1] === 'start') { const item = catalogItemByUrl(address); const started = await desk.mcpSignIn.start(name, address, item?.connect?.oauth); notify(); return json(response, 200, { url: started.url, signIns: signInsFor(desk, response) }); }
          if (mcpAuth[1] === 'cancel') { desk.mcpSignIn.cancel(address); notify(); return json(response, 200, { signIns: signInsFor(desk, response) }); }
          const outcome = await desk.mcpSignIn.signOut(address);
          notify(); return json(response, 200, { signIns: signInsFor(desk, response), ...outcome });
        } catch (error) { return json(response, 400, { error: error.message }); }
      }
      if (url.pathname === '/api/connectors' && request.method === 'GET') {
        // Each remote server is asked once (kept 10 minutes), so one that wants a sign-in shows its button; a slow one is not waited for.
        let remote = []; try { remote = Object.entries(desk.toolbox.servers()).filter(([, item]) => item.url); } catch { /* no config */ }
        await Promise.race([Promise.all(remote.filter(([name]) => !desk.toolbox.failed.has(name)).map(([name, item]) => desk.toolbox.toolsOf(name, item))), new Promise(resolve => setTimeout(resolve, 6000).unref?.())]);
        const config = store.publicConfig(), account = desk.orbitAccount();
        return json(response, 200, { ...connectorCatalog(), connections: connectionList(config).map(item => ({ ...item, hasKey: Boolean(config.sources.find(source => source.id === item.id)?.hasKey) })),
          accounts: account?.token ? [{ connectorId: 'orbit', since: account.at || '' }] : [], catalog: readyCatalog(), links: catalogConnections({ toolbox: desk.toolbox, store }), signIns: signInsFor(desk, response) });
      }
      const catalogMatch = url.pathname.match(/^\/api\/connectors\/catalog\/([a-z0-9-]+)(\/probe)?$/);
      if (catalogMatch && request.method === 'POST') {
        const item = catalogItem(catalogMatch[1]), input = await body(request).catch(() => ({}));
        const probed = await probeConnector(item, input);
        if (catalogMatch[2]) return json(response, 200, probed);
        if (!probed.ok) return json(response, 400, { error: probed.error || 'It did not connect, so nothing was saved.', probe: probed });
        const saved = await saveConnector(item, input, { toolbox: desk.toolbox, store, probed }); notify();
        return json(response, 200, { saved, probe: probed });
      }
      if (url.pathname === '/api/connectors/catalog/telegram/link' && request.method === 'POST') {
        const input = await body(request).catch(() => ({}));
        try { const result = await desk.telegram.link(input.id || ''); if (result.linked) notify(); return json(response, 200, result); }
        catch (error) { return json(response, 400, { error: error.message }); }
      }
      const agentBot = url.pathname.match(/^\/api\/agents\/([^/]+)\/telegram(?:\/(connect|token|disconnect|code|groups|groups\/remove))?$/);
      if (agentBot) {
        const agentId = decodeURIComponent(agentBot[1]), action = agentBot[2] || '';
        if (!action && request.method === 'GET') return json(response, 200, desk.agentBots.status(agentId));
        if (request.method !== 'POST') return json(response, 405, { error: 'Not allowed.' });
        const input = await body(request).catch(() => ({}));
        try {
          const result = action === 'connect' ? await desk.agentBots.connect(agentId, input.botToken) : action === 'token' ? await desk.agentBots.replaceToken(agentId, input.botToken) : action === 'disconnect' ? desk.agentBots.disconnect(agentId)
            : action === 'code' ? desk.agentBots.newCode(agentId) : action === 'groups' ? desk.agentBots.allowGroup(agentId, input.id, input.title) : desk.agentBots.removeGroup(agentId, input.id);
          notify(); return json(response, 200, result);
        } catch (error) { return json(response, 400, { error: error.message }); }
      }
      const linkMatch = url.pathname.match(/^\/api\/connectors\/links\/([a-z0-9-]+)$/);
      if (linkMatch && request.method === 'DELETE') {
        const kind = store.get('connector', linkMatch[1])?.connectorId, removed = await removeCatalogConnection(linkMatch[1], { toolbox: desk.toolbox, store });
        // A Telegram bot's poll still out on the removed token is cancelled and waited for, so the next reader of that bot starts alone.
        if (kind === 'telegram') await desk.telegram?.interrupt?.();
        notify(); return json(response, 200, removed);
      }
      const connectionMatch = url.pathname.match(/^\/api\/connectors\/([^/]+)(\/sync)?$/);
      if (connectionMatch && !connectorOf(decodeURIComponent(connectionMatch[1]))) {
        const connectionId = decodeURIComponent(connectionMatch[1]), config = store.publicConfig(), source = config.sources.find(item => item.id === connectionId);
        if (!source) return json(response, 404, { error: 'That connection is gone.' });
        if (connectionMatch[2] && request.method === 'POST') return json(response, 200, await desk.sources.sync({ only: connectionId }));
        if (!connectionMatch[2] && request.method === 'PATCH') {
          const input = await body(request), patch = {};
          if (typeof input.enabled === 'boolean') patch.enabled = input.enabled;
          if (typeof input.name === 'string' && input.name.trim()) patch.name = input.name.trim().slice(0, 80);
          if (typeof input.options?.sendReport === 'boolean') patch.sendReport = input.options.sendReport;
          store.saveConnection({ ...source, ...patch }); notify();
          return json(response, 200, { connection: connectionList(store.publicConfig()).find(item => item.id === connectionId) });
        }
        if (!connectionMatch[2] && request.method === 'DELETE') { store.saveConfig({ ...config, sources: config.sources.filter(item => item.id !== connectionId) }); notify(); return json(response, 200, { removed: true }); }
      }
      if (url.pathname === '/api/connectors/orbit/account' && request.method === 'GET') { const account = desk.orbitAccount(); return json(response, 200, { connected: Boolean(account?.token), base: account?.base || ORBIT_URL, since: account?.at || '' }); }
      if (url.pathname === '/api/connectors/orbit/account' && request.method === 'DELETE') { store.delete('secret', 'orbit-account'); return json(response, 200, { connected: false }); }
      if (url.pathname === '/api/connectors/orbit/account/start' && request.method === 'POST') {
        const base = String((await body(request)).base || ORBIT_URL).replace(/\/$/, '');
        if (!/^https:\/\//.test(base)) return json(response, 400, { error: 'Orbit must be an https address.' });
        const login = await orbitDeviceStart(base);
        desk.orbitLogin = { ...login, base, until: Date.now() + login.expiresIn * 1000 };
        return json(response, 200, { userCode: login.userCode, url: login.url, expiresIn: login.expiresIn, interval: login.interval });
      }
      if (url.pathname === '/api/connectors/orbit/account/poll' && request.method === 'POST') {
        const login = desk.orbitLogin; if (!login || login.until < Date.now()) return json(response, 400, { error: 'The sign-in code expired. Start again.' });
        const result = await orbitDevicePoll(login.deviceCode, login.base);
        if (result.pending) return json(response, 200, { connected: false });
        store.put('secret', 'orbit-account', store.encrypt(JSON.stringify({ token: result.token, base: login.base, at: new Date().toISOString() }))); desk.orbitLogin = null;
        return json(response, 200, { connected: true });
      }
      if (url.pathname === '/api/connectors/orbit' && request.method === 'POST') {
        const input = await body(request), name = String(input.name || 'Orbit').trim().slice(0, 80) || 'Orbit', key = String(input.apiKey || '').trim();
        const existing = input.id ? store.config().sources.find(item => item.id === input.id && item.type === 'orbit') : null;
        if (!existing && !/^dgm_\S{8,}$/.test(key)) return json(response, 400, { error: 'Paste an Orbit project key. It starts with dgm_ (Orbit: Goal → Settings → API → Generate Project Key).' });
        const draft = { ...(existing || {}), id: existing?.id, name, type: 'orbit', baseUrl: input.baseUrl || existing?.baseUrl || ORBIT_URL, projectIds: [], userId: '', statusFilter: ['active', 'unfinished', 'all'].includes(input.statusFilter) ? input.statusFilter : existing?.statusFilter || 'active', statuses: [], statusMap: {}, ...(typeof input.sendReport === 'boolean' ? { sendReport: input.sendReport } : {}) };
        if (key) await desk.sources.testConnector(draft, key);
        const source = store.saveConnection({ ...draft, ...(key ? { apiKey: key } : {}) });
        return json(response, 200, { source: store.publicConfig().sources.find(item => item.id === source.id), sync: await desk.sources.syncSource(source).catch(error => { const failed = { sourceId: source.id, name: source.name, error: error.message, at: new Date().toISOString() }; store.put('sync', source.id, failed); return failed; }) });
      }
      const sourceMatch = url.pathname.match(/^\/api\/sources\/([^/]+)$/);
      if (sourceMatch && request.method === 'DELETE') {
        const config = store.publicConfig();
        store.saveConfig({ ...config, sources: config.sources.filter(item => item.id !== decodeURIComponent(sourceMatch[1])) });
        return json(response, 200, { removed: true });
      }
      if (url.pathname === '/api/sources/connect' && request.method === 'POST') {
        const source = store.saveConnection(await body(request));
        return json(response, 200, { source, directory: await desk.sources.directory(source.id) });
      }
      if (url.pathname === '/api/sources/setup-agent' && request.method === 'POST') {
        const input = await body(request), source = store.saveConnection(input.source);
        return json(response, 200, { source, run: await desk.startConnectionAgent({ sourceId: source.id, provider: input.provider }) });
      }
      if (url.pathname === '/api/sync' && request.method === 'POST') { const input = await body(request).catch(() => ({})); return json(response, 200, await desk.sources.sync({ only: String(input.sourceId || '') })); }
      if (url.pathname === '/api/runs' && request.method === 'POST') return json(response, 200, await desk.startTask(await body(request)));
      if (url.pathname === '/api/demo' && request.method === 'POST') return json(response, 200, desk.demo());
      if (url.pathname === '/api/demo' && request.method === 'DELETE') { for (const task of store.list('task')) if (task.demo) store.delete('task', task.id); return json(response, 200, { removed: true }); }
      if (url.pathname === '/api/mcp-config' && request.method === 'POST') {
        return json(response, 200, { url: desk.mcpUrl, token: store.token,
          claude: { mcpServers: { rex_desk: { type: 'http', url: desk.mcpUrl, headers: { Authorization: 'Bearer ${REX_DESK_TOKEN}' } } } } });
      }
      if (url.pathname === '/api/diagnostics') {
        const results = await Promise.all(['claude', 'codex', 'agy', 'git', 'gh'].map(async name => {
          const command = name === 'agy' ? { command: agyCommand(), args: [] } : resolveCommand(name);
          try { const { stdout } = await exec(command.command, [...command.args, '--version'], { windowsHide: true, timeout: 10000 }); return { name, available: true, version: stdout.split('\n')[0] }; }
          catch (error) { return { name, available: false, error: error.message }; }
        })); return json(response, 200, { node: process.version, tools: results });
      }
      const branchMatch = url.pathname.match(/^\/api\/repositories\/([^/]+)\/branches$/);
      if (branchMatch) {
        const repository = store.config().repositories.find(item => item.id === decodeURIComponent(branchMatch[1]));
        if (!repository) return json(response, 404, { error: 'Project not found.' });
        const branches = (await git(repository.path, ['for-each-ref', '--format=%(refname:short)', 'refs/heads', 'refs/remotes/origin'])).split('\n').filter(Boolean);
        return json(response, 200, { branches });
      }
      const terminalMatch = url.pathname.match(/^\/api\/interactions\/([^/]+)\/terminal$/);
      if (terminalMatch && request.method === 'POST') return json(response, 200, desk.openSignInTerminal(terminalMatch[1]));
      const fileMatch = url.pathname.match(/^\/api\/interactions\/([^/]+)\/file$/);
      const sealedMatch = url.pathname.match(/^\/api\/interactions\/([^/]+)\/sealed$/);
      if (sealedMatch && request.method === 'POST') { const copy = desk.peers.askCopy(sealedMatch[1]); if (!copy) return json(response, 404, { error: 'This file is no longer waiting to be filled in.' }); return json(response, 200, desk.peers.sealFileAnswer(copy, sealedMatch[1], (await body(request)).values)); }
      if (fileMatch && request.method === 'GET') return json(response, 200, desk.fileForPerson(fileMatch[1]));
      if (fileMatch && request.method === 'POST') return json(response, 200, desk.saveFileForPerson(fileMatch[1], (await body(request)).content));
      const interactionMatch = url.pathname.match(/^\/api\/interactions\/([^/]+)\/answer$/);
      if (url.pathname === '/api/interactions/ok-all' && request.method === 'POST') {
        // OK all (L745): this computer's questions in one go, so the agent hears once; a question from another computer goes to that computer.
        const { ids = [] } = await body(request), list = Array.isArray(ids) ? ids.map(String).slice(0, 100) : [], ok = { action: 'accept', content: {} };
        if (list.some(entry => store.get('interaction', entry)?.kind === 'outside')) return json(response, 200, { refused: desk.question.words() });
        const local = list.filter(entry => store.get('interaction', entry)); let answered = 0;
        for (const entry of list.filter(other => !store.get('interaction', other))) {
          const copy = desk.peers.askCopy(entry), owner = !copy && desk.peers.interactionOwner(entry);
          if (copy) { await desk.peers.answerAsk(copy, entry, ok); answered += 1; } else if (owner) { await desk.peers.forward(owner, 'POST', `/api/interactions/${encodeURIComponent(entry)}/answer`, ok); answered += 1; }
        }
        if (!local.length && !answered) return json(response, 200, desk.okAll([]));
        return json(response, 200, { answered: answered + (local.length ? desk.okAll(local).answered : 0) });
      }
      if (url.pathname === '/api/ai-usage' && request.method === 'GET') return json(response, 200, await desk.usage.report());
      if (url.pathname === '/api/storage' && request.method === 'GET') return json(response, 200, await desk.storage.summary({ fresh: url.searchParams.get('fresh') === '1', wait: false }));
      // Duplicates are searched only when the person presses Find duplicates: it reads every same-size file.
      if (url.pathname === '/api/storage/duplicates' && request.method === 'POST') return json(response, 200, await desk.storage.summary({ findDuplicates: true }));
      if (url.pathname === '/api/storage/list' && request.method === 'GET') return json(response, 200, await desk.storage.list(url.searchParams.get('place') || '', url.searchParams.get('folder') || ''));
      if (url.pathname === '/api/storage/search' && request.method === 'GET') return json(response, 200, { items: await desk.storage.search(url.searchParams.get('q') || '') });
      if (url.pathname === '/api/storage/file' && request.method === 'GET') return serveFile(request, response, desk.storage.file(url.searchParams.get('place') || '', url.searchParams.get('path') || ''), { sandbox: true });
      if (url.pathname === '/api/storage/reveal' && request.method === 'POST') { const input = await body(request); return json(response, 200, desk.storage.reveal(String(input.place || ''), String(input.path || ''))); }
      if (url.pathname === '/api/storage/delete' && request.method === 'POST') return json(response, 200, desk.storage.remove((await body(request)).items || []));
      if (url.pathname === '/api/storage/history' && request.method === 'PUT') { const result = desk.storage.setHistory((await body(request)).days); notify(); return json(response, 200, result); }
      if (url.pathname === '/api/storage/clean' && request.method === 'POST') { const input = await body(request); return json(response, 200, await desk.storage.clean(String(input.id || ''), Date.now(), { stop: input.stop === true })); }
      if (url.pathname === '/api/pins' && request.method === 'POST') return json(response, 200, desk.pins.add(await body(request), { by: 'you' }));
      const pinMatch = url.pathname.match(/^\/api\/pins\/([^/]+)$/);
      if (pinMatch && request.method === 'DELETE') return json(response, 200, desk.pins.remove(decodeURIComponent(pinMatch[1])));
      if (url.pathname === '/api/local-tasks' && request.method === 'POST') return json(response, 200, await desk.localTasks.create(await body(request), { by: 'you' }));
      const laneMatch = url.pathname.match(/^\/api\/local-tasks\/([^/]+)\/lane$/);
      if (laneMatch && request.method === 'POST') {
        const input = await body(request), id = decodeURIComponent(laneMatch[1]), tasks = desk.localTasks, opts = { by: 'you', note: String(input.note || '') };
        const position = Number(input.position);
        if (input.action === 'now') tasks.placeInLane(id, null, 1, { ...opts, action: 'to now' });
        else if (input.action === 'next') tasks.putNext(id, opts);
        else if (input.action === 'place' && Number.isFinite(position) && position >= 1) tasks.placeInLane(id, null, position, opts);
        else if (input.action === 'move' && input.agent) tasks.moveToAgent(id, tasks.agentId(String(input.agent)), { ...opts, position: Number.isFinite(position) && position >= 1 ? position : null });
        else return json(response, 400, { error: 'Say now, next, place (with a position) or move (with an agent).' });
        return json(response, 200, { task: store.get('task', tasks.get(id).id), lanes: desk.laneOrders() });
      }
      const localMatch = url.pathname.match(/^\/api\/local-tasks\/([^/]+)(\/comments)?$/);
      if (localMatch && !localMatch[2] && request.method === 'PUT') { const input = await body(request); return json(response, 200, desk.localTasks.update(decodeURIComponent(localMatch[1]), input, { by: 'you', force: Boolean(input.force) })); }
      if (localMatch && !localMatch[2] && request.method === 'DELETE') return json(response, 200, desk.localTasks.remove(decodeURIComponent(localMatch[1])));
      if (localMatch && localMatch[2] && request.method === 'POST') return json(response, 200, desk.localTasks.comment(decodeURIComponent(localMatch[1]), (await body(request)).text, { by: 'you' }));
      const taskMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)$/);
      if (taskMatch && request.method === 'GET') return json(response, 200, await desk.sources.taskDetail(decodeURIComponent(taskMatch[1]), { refresh: url.searchParams.has('refresh') }));
      if (taskMatch && request.method === 'POST') { const input = await body(request); return json(response, 200, desk.setDeskStatus(decodeURIComponent(taskMatch[1]), { status: input.deskStatus, note: input.deskNote, by: 'you' })); }
      if (url.pathname === '/api/task-file' && request.method === 'GET') {
        const media = await cachedTaskMedia(store, url.searchParams.get('task') || '', url.searchParams.get('url') || '', { fetcher: imageFetcher });
        return serveFile(request, response, media, { cache: 'private, max-age=604800' });
      }
      if (url.pathname === '/api/task-image' && request.method === 'GET') {
        const image = await cachedTaskImage(store, url.searchParams.get('task') || '', url.searchParams.get('url') || '', { fetcher: imageFetcher });
        return serveFile(request, response, image, { cache: 'private, max-age=604800' });
      }
      if (interactionMatch && request.method === 'POST' && desk.peers.askCopy(interactionMatch[1])) return json(response, 200, desk.peers.answerAsk(desk.peers.askCopy(interactionMatch[1]), interactionMatch[1], await body(request)));
      if (interactionMatch && request.method === 'POST') { if (store.get('interaction', interactionMatch[1])?.kind === 'outside') return json(response, 200, { refused: desk.question.words() }); const owner = !store.get('interaction', interactionMatch[1]) && desk.peers.interactionOwner(interactionMatch[1]); return json(response, 200, owner ? await desk.peers.forward(owner, 'POST', url.pathname, await body(request)) : desk.answer(interactionMatch[1], await body(request))); }
      const unsendMatch = url.pathname.match(/^\/api\/runs\/([^/]+)\/messages\/(\d+)$/);
      if (unsendMatch && request.method === 'DELETE') return json(response, 200, desk.unsend(unsendMatch[1], unsendMatch[2]));
      const runMatch = url.pathname.match(/^\/api\/runs\/([^/]+)(?:\/(messages|links|stop|resume|verify|publish|say|fresh|handoff-hint|app|voice|continue))?$/);
      if (runMatch) {
        const [, runId, action] = runMatch;
        if (request.method === 'POST' && ['say', 'resume'].includes(action)) {
          const agentId = store.get('run', runId)?.specialistId || store.get('chatcopy', runId)?.run?.specialistId || store.list('specialist').find(agent => agent.runId === runId)?.id;
          const agent = agentId ? store.get('specialist', agentId) : null;
          if (agent && (desk.peers.followsHere(agent) || desk.projectRules.movingHere(agent.id))) return json(response, 200, desk.projectRules.sendHere(runId, agent, action, fromRequest(request, await body(request))));
        }
        const runOwner = !store.get('run', runId) && desk.peers.runOwner(runId);
        if (runOwner) return json(response, 200, await desk.peers.forward(runOwner, request.method, `${url.pathname}${url.search}`, request.method === 'POST' ? fromRequest(request, await body(request)) : undefined));
        const copy = desk.peers.chatCopy(runId);
        if (copy) {
          // An agent's chat is in full on every computer (rex_chat); the copy's own short list is only for older versions.
          const shared = action === 'messages' && store.syncedChat(runId) ? chatRows(store, runId, url) : [];
          if (request.method === 'GET' && action === 'links') return json(response, 200, await copiedLinks(store, copy));
          if (request.method === 'GET') return json(response, 200, action === 'messages' ? (shared.some(row => row.kind !== 'page') || url.searchParams.has('before') || url.searchParams.has('to') ? shared : copy.events || []) : { ...copy.run, remote: copy.node, cloudCopy: true });
          if (request.method === 'POST') return json(response, 200, await desk.peers.chatAction(copy, action, fromRequest(request, await body(request))));
        }
        if (request.method === 'GET') {
          if (action === 'messages') return json(response, 200, chatRows(store, runId, url));
          if (action === 'links') return json(response, 200, await allChatLinks(store, runId));
          return json(response, 200, desk.run(runId));
        }
        if (request.method === 'POST') {
          const input = fromRequest(request, await body(request), typedHere(desk, request, response));
          const homeAgent = ['say', 'resume', 'stop', 'app'].includes(action) && store.get('run', runId)?.specialistId ? store.get('specialist', store.get('run', runId).specialistId) : null;
          const follows = action !== 'stop' && desk.peers.followsHere(homeAgent);
          if (follows) await desk.projectRules.move(homeAgent.id).catch(() => {});
          const elsewhere = !follows && homeAgent && desk.peers.isRemote(homeAgent) && (desk.peers.online(homeAgent.node) || homeAgent.pinned || Boolean(homeAgent.projectSlug && !desk.projectRules.folderHere(homeAgent.projectSlug)));
          if (elsewhere) return json(response, 200, await desk.peers.chatAction({ id: runId, node: homeAgent.node, agentId: homeAgent.id }, action, input));
          if (homeAgent && desk.peers.isRemote(homeAgent) && ['say', 'resume'].includes(action)) return json(response, 200, desk.projectRules.sendHere(runId, homeAgent, action, input));
          if (homeAgent && desk.peers.isRemote(homeAgent) && action !== 'stop') await desk.projectRules.move(homeAgent.id).catch(() => {});
          if (action === 'stop') { const stopped = await desk.stop(runId); const agentId = store.get('run', runId)?.specialistId; if (agentId && !desk.shadow.isClone(agentId) && desk.shadow.clonesOf(agentId).length) await desk.shadow.stopAll({ agentId, by: 'you' }); return json(response, 200, stopped); }
          // /clone typed by the person in an agent's chat is their own command: it runs here, never as text for the agent.
          const typed = String(action === 'say' ? input.text || '' : action === 'resume' ? input.prompt || '' : '').trim();
          if (typed && ['say', 'resume'].includes(action)) desk.babysit?.personTyped(runId);
          if (/^\/clone(\s|$)/i.test(typed)) { store.event(runId, 'human-message', { text: typed, via: 'rex', ...saidBy(input) }, true); let said; try { said = (await desk.shadow.command(runId, typed)).said; } catch (error) { said = error.message; } store.event(runId, 'message', { message: said }, true); return json(response, 200, { command: true, said }); }
          if (action === 'app') return json(response, 200, await desk.continueInApp(runId, input.on !== false));
          if (action === 'voice') {
            if (input.on !== false) { const lines = readyLines(); let next = 0; const work = async () => { while (next < lines.length) { const line = lines[next++]; await speakerOf().speak(line, { lang: 'en' }).catch(() => {}); } }; void work(); void work(); void work(); }
            return json(response, 200, desk.voiceMode(runId, input.on !== false));
          }
          if (action === 'fresh') return json(response, 200, await desk.freshStart(runId));
          if (action === 'handoff-hint') return json(response, 200, desk.dismissHandoffHint(runId));
          if (action === 'continue') return json(response, 200, await desk.continueStuck(runId));
          if (action === 'say' || action === 'resume') desk.readyPrograms.wrote(runId);
          if (action === 'say') return json(response, 200, await desk.say(runId, input.text, input));
          if (action === 'resume') return json(response, 200, await desk.resume(runId, input));
          if (action === 'verify') return json(response, 200, await desk.verify(runId));
          if (action === 'publish') return json(response, 200, await desk.publish(runId, { ...input, approved: true }));
        }
      }
      if (url.pathname === '/api/speak' && request.method === 'POST') {
        const input = await body(request); let started = false; const speaker = speakerOf();
        const send = (chunk, voice) => { if (!started) { started = true; response.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no', 'X-Rex-Voice': voice }); } response.write(chunk); };
        try { await speaker.speak(input.text, { lang: input.lang, voice: input.voice, onChunk: send }); }
        catch (error) { if (!started) throw error; }
        response.end(); return;
      }
      if (url.pathname === '/api/speak/engine' && request.method === 'GET') return json(response, 200, await speakerOf().status());
      if (url.pathname === '/api/speak/engine' && request.method === 'POST') { const speaker = speakerOf(); speaker.save(await body(request)); return json(response, 200, await speaker.status()); }
      if (url.pathname === '/api/speak/fish-key' && request.method === 'POST') { const speaker = speakerOf(); const saved = speaker.saveKey((await body(request)).key); return json(response, 200, { saved, ...await speaker.status() }); }
      if (url.pathname === '/api/speak/voices' && request.method === 'GET') return json(response, 200, NEURAL_VOICES);
      if (url.pathname === '/api/open-page' && request.method === 'POST') {
        const target = String((await body(request)).path || '');
        if (!/^\/files(?:[#?].*)?$/.test(target)) return json(response, 400, { error: 'Only Rex Desk pages open this way.' });
        const address = `http://127.0.0.1:${request.socket.localPort}${target}`;
        // Never through cmd.exe: a | or & in the address would run as a command (see open-default.js).
        return json(response, 200, openDefault(address, { url: true }));
      }
      if (url.pathname === '/api/files/roots' && request.method === 'GET') {
        const seen = new Set(), roots = [];
        for (const repo of [...(store.config().repositories || []), ...(store.list('repository') || [])]) {
          if (!repo?.path) continue;
          const full = path.resolve(repo.path), key = full.toLowerCase();
          if (seen.has(key) || !existsSync(full)) continue;
          seen.add(key);
          roots.push({ name: repo.name || path.basename(full) || full, path: full });
        }
        return json(response, 200, { roots });
      }
      if (url.pathname === '/api/files/tree' && request.method === 'GET') {
        const rawDir = String(url.searchParams.get('path') || '').trim();
        if (!rawDir) return json(response, 400, { error: 'Missing path' });
        let target;
        try { target = desk.files.check(rawDir); } catch (e) { return json(response, 403, { error: e.message || 'Blocked path' }); }
        const allowed = [...(store.config().repositories || []), ...(store.list('repository') || [])].map(r => r?.path).filter(Boolean).concat(desk.files.bases('', '')).map(p => path.resolve(p));
        const inAllowed = allowed.some(base => { const rel = path.relative(base, target); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); });
        if (!inAllowed) return json(response, 403, { error: 'Folder is outside configured projects.' });
        if (!existsSync(target) || !statSync(target).isDirectory()) return json(response, 404, { error: 'Folder not found.' });
        const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'target', '__pycache__', '.venv', 'venv', '.next', '.gradle', '.cache', '$RECYCLE.BIN', 'System Volume Information']);
        const HIDE_FILE = /(^|[\\/])(\.credentials\.json|id_(rsa|ed25519|ecdsa)(\.pub)?|[^\\/]+\.(pem|key|p12|pfx))$/i;
        let items = [];
        try { items = readdirSync(target, { withFileTypes: true }); } catch { return json(response, 403, { error: 'Cannot read folder.' }); }
        const entries = [];
        for (const d of items) {
          const isDir = d.isDirectory();
          if (isDir && SKIP_DIRS.has(d.name)) continue;
          const full = path.join(target, d.name);
          if (!isDir && HIDE_FILE.test(full)) continue;
          entries.push({ name: d.name, path: full, dir: isDir });
        }
        entries.sort((a, b) => (a.dir !== b.dir ? (a.dir ? -1 : 1) : a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })));
        return json(response, 200, { path: target, entries: entries.slice(0, 400), truncated: entries.length > 400 });
      }
      if (url.pathname === '/api/term/stream' && request.method === 'GET') {
        if (remoteSocket) return json(response, 403, { error: 'Embedded terminal works only on this computer.' });
        const id = String(url.searchParams.get('id') || '');
        const s = termSessions.get(id);
        if (!s) return json(response, 404, { error: 'Terminal session ended.' });
        bumpTermIdle(s);
        response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
        for (const item of s.history) response.write(`data: ${JSON.stringify(item)}\n\n`);
        response.write(`data: ${JSON.stringify({ type: 'cwd', data: s.cwd })}\n\n`);
        s.clients.add(response);
        const ping = setInterval(() => { try { response.write(': ping\n\n'); } catch { clearInterval(ping); } }, 20000);
        ping.unref?.();
        request.on('close', () => { clearInterval(ping); s.clients.delete(response); });
        return;
      }
      if (url.pathname === '/api/term/start' && request.method === 'POST') {
        if (remoteSocket) return json(response, 403, { error: 'Embedded terminal works only on this computer.' });
        const input = await body(request);
        const configured = [...(store.config().repositories || []), ...(store.list('repository') || [])].map(r => r?.path).filter(Boolean);
        const rawDir = String(input?.path || configured[0] || '').trim();
        if (!rawDir) return json(response, 400, { error: 'No project folder configured.' });
        let target;
        try { target = desk.files.check(rawDir); } catch (e) { return json(response, 403, { error: e.message || 'Blocked path' }); }
        const allowed = configured.concat(desk.files.bases('', '')).map(p => path.resolve(p));
        const inAllowed = allowed.some(base => { const rel = path.relative(base, target); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); });
        if (!inAllowed) return json(response, 403, { error: 'Folder is outside configured projects.' });
        if (!existsSync(target) || !statSync(target).isDirectory()) return json(response, 404, { error: 'Folder not found.' });
        const s = spawnTerm(target);
        return json(response, 200, { id: s.id, cwd: s.cwd, shell: s.shell });
      }
      if (url.pathname === '/api/term/exec' && request.method === 'POST') {
        if (remoteSocket) return json(response, 403, { error: 'Embedded terminal works only on this computer.' });
        const input = await body(request);
        const s = termSessions.get(String(input?.id || ''));
        if (!s) return json(response, 404, { error: 'Terminal session ended.' });
        const cmd = String(input?.cmd || '').replace(/\r?\n/g, '; ');
        bumpTermIdle(s);
        s.busy = true;
        emitTerm(s, 'cmd', { cwd: s.cwd, cmd });
        try {
          if (process.platform === 'win32') {
            s.proc.stdin.write(`${cmd}\n[Console]::Out.WriteLine()\n[Console]::Out.WriteLine('${TERM_MARK}' + (Get-Location).Path)\n`);
          } else {
            s.proc.stdin.write(`${cmd}\nprintf '\\n${TERM_MARK}%s\\n' "$PWD"\n`);
          }
          return json(response, 200, { ok: true });
        } catch (err) {
          s.busy = false;
          return json(response, 500, { error: err.message || 'Failed to write command.' });
        }
      }
      if (url.pathname === '/api/term/stop' && request.method === 'POST') {
        if (remoteSocket) return json(response, 403, { error: 'Embedded terminal works only on this computer.' });
        const input = await body(request);
        const prev = closeTerm(String(input?.id || ''));
        if (input?.restart) {
          const fallback = [...(store.config().repositories || []), ...(store.list('repository') || [])].map(r => r?.path).filter(Boolean)[0] || process.cwd();
          const next = spawnTerm(prev?.cwd && existsSync(prev.cwd) ? prev.cwd : fallback);
          return json(response, 200, { ok: true, id: next.id, cwd: next.cwd, shell: next.shell });
        }
        return json(response, 200, { ok: true });
      }
      if (url.pathname === '/api/files/terminal' && request.method === 'POST') {
        if (remoteSocket) return json(response, 403, { error: 'Opening a terminal works only on this computer.' });
        const input = await body(request);
        const configured = [...(store.config().repositories || []), ...(store.list('repository') || [])].map(r => r?.path).filter(Boolean);
        const rawDir = String(input?.path || configured[0] || '').trim();
        if (!rawDir) return json(response, 400, { error: 'No project folder configured.' });
        let target;
        try { target = desk.files.check(rawDir); } catch (e) { return json(response, 403, { error: e.message || 'Blocked path' }); }
        const allowed = configured.concat(desk.files.bases('', '')).map(p => path.resolve(p));
        const inAllowed = allowed.some(base => { const rel = path.relative(base, target); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); });
        if (!inAllowed) return json(response, 403, { error: 'Folder is outside configured projects.' });
        if (!existsSync(target) || !statSync(target).isDirectory()) return json(response, 404, { error: 'Folder not found.' });
        try {
          if (process.platform === 'win32') {
            const script = "$raw = $env:REX_TERM_DIR; $d = $raw.TrimEnd('\\'); if ($d -match '^[A-Za-z]:$') { $d += '/' }; if (Get-Command wt.exe -ErrorAction SilentlyContinue) { Start-Process -FilePath 'wt.exe' -ArgumentList ('-d \"' + $d.Replace('\"','') + '\"'); Write-Output 'wt.exe' } else { Start-Process -FilePath 'powershell.exe' -WorkingDirectory $raw -ArgumentList '-NoExit','-NoProfile'; Write-Output 'powershell.exe' }";
            const { stdout } = await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script], { windowsHide: true, timeout: 10000, env: { ...process.env, REX_TERM_DIR: target } });
            const app = String(stdout || '').trim() || 'powershell.exe';
            return json(response, 200, { ok: true, path: target, name: path.basename(target) || target, app });
          }
          const cmd = process.platform === 'darwin' ? 'open' : 'x-terminal-emulator';
          const args = process.platform === 'darwin' ? ['-a', 'Terminal', target] : [];
          const child = spawn(cmd, args, { cwd: target, detached: true, windowsHide: false, stdio: 'ignore' });
          child.on('error', () => {});
          child.unref();
          return json(response, 200, { ok: true, path: target, name: path.basename(target) || target, app: cmd });
        } catch (err) {
          return json(response, 500, { error: err.message || 'Could not launch terminal.' });
        }
      }
      if (url.pathname === '/api/files/open' && request.method === 'GET') return json(response, 200, await desk.files.openFetched(url.searchParams.get('path'), url.searchParams.get('run') || '', url.searchParams.get('room') || ''));
      if (url.pathname === '/api/files/raw' && request.method === 'GET') {
        const file = desk.files.check(url.searchParams.get('path') || ''), kind = kindOf(file);
        if (!existsSync(file)) await desk.files.fetchMissing(file);
        const peerKey = existsSync(file) ? '' : dataKey(store, file);
        if (peerKey && await desk.peerFiles.pipe(peerKey, request, response, { download: url.searchParams.has('download'), headers: peerSafety(file) })) return;
        if (peerKey) return json(response, 404, { error: desk.peerFiles.say(peerKey, path.basename(file)) || 'No such file.' });
        if (!existsSync(file) || statSync(file).isDirectory()) return json(response, 404, { error: 'No such file.' });
        // HTML runs in a sandbox with no origin; SVG can carry script, so it gets the strict one; everything else may sit in a frame.
        const ext = path.extname(file).toLowerCase(), textual = !['image', 'video', 'audio', 'pdf'].includes(kind);
        return serveFile(request, response, file, { sandbox: kind === 'html' ? 'scripts' : ext === '.svg' ? true : false, frame: !['html'].includes(kind) && ext !== '.svg', download: url.searchParams.has('download'), type: kind === 'html' ? '' : textual ? 'text/plain; charset=utf-8' : mimeOf(file) || '', cache: rawCache(url, file) });
      }
      if (url.pathname === '/api/files/sheet' && request.method === 'GET') return json(response, 200, await desk.files.sheet(url.searchParams.get('path') || ''));
      if (url.pathname === '/api/files/doc' && request.method === 'GET') { const html = await desk.files.doc(url.searchParams.get('path') || ''); response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:;" }); response.end(html); return; }
      if (url.pathname === '/api/files/save' && request.method === 'POST') { const input = await body(request); try { return json(response, 200, desk.files.save(input.path, input)); } catch (error) { return json(response, error.status || 400, { error: error.message, conflict: error.status === 409 }); } }
      if (url.pathname === '/api/files/format' && request.method === 'POST') { const input = await body(request); return json(response, 200, await desk.files.format(input.path, input.text)); }
      // Download in the desktop app: the file's bytes go into Downloads, and Show in folder points at it there (src/downloads.js).
      // Only the app on this computer: a phone or another computer never writes into this one's Downloads.
      if (url.pathname.startsWith('/api/downloads/') && remoteSocket) return json(response, 403, { error: 'Saving to Downloads works only in the app on this computer.' });
      if (url.pathname === '/api/downloads/save' && request.method === 'POST') return json(response, 200, await saveDownload(request, url.searchParams.get('name'), { size: Number(request.headers['content-length']) || 0 }));
      if (url.pathname === '/api/downloads/show' && request.method === 'POST') { const input = await body(request); return json(response, 200, showDownload(input.path, input.how)); }
      if (url.pathname === '/api/files/reveal' && request.method === 'POST') { const input = await body(request); return json(response, 200, desk.files.reveal(input.path, input.how)); }
      if (url.pathname === '/api/worktrees' && request.method === 'GET') return json(response, 200, await desk.worktrees.list());
      const worktreeChanges = /^\/api\/worktrees\/([\w-]+)\/changes$/.exec(url.pathname);
      if (worktreeChanges && request.method === 'GET') return json(response, 200, await desk.worktrees.changes(worktreeChanges[1]));
      const worktreeTask = /^\/api\/worktrees\/([\w-]+)\/tasks$/.exec(url.pathname);
      if (worktreeTask && request.method === 'POST') { const input = await body(request); return json(response, 200, input.remove ? desk.worktrees.removeTask(worktreeTask[1], String(input.taskId || '')) : desk.worktrees.addTask(worktreeTask[1], String(input.taskId || ''))); }
      if (url.pathname === '/api/monitor' && request.method === 'GET') return json(response, 200, await desk.monitor.snapshot({ fresh: url.searchParams.has('fresh') }));
      if (url.pathname === '/api/monitor/clean' && request.method === 'POST') return json(response, 200, await desk.monitor.clean({ reason: 'you pressed Free memory' }));
      if (url.pathname === '/api/monitor/end' && request.method === 'POST') return json(response, 200, await (async input => desk.monitor.end(input.pid, { outside: input.outside === true }))(await body(request)));
      if (url.pathname === '/api/specialists' && request.method === 'GET') return json(response, 200, desk.specialists.list());
      if (url.pathname === '/api/specialists' && request.method === 'POST') return json(response, 200, desk.specialists.create({ ...(await body(request)), by: 'you' }));
      const lessonMatch = url.pathname.match(/^\/api\/specialists\/([^/]+)\/lessons\/(\d+)$/);
      if (lessonMatch && request.method === 'DELETE') return json(response, 200, desk.specialists.forget(lessonMatch[1], Number(lessonMatch[2])));
      const ruleMatch = url.pathname.match(/^\/api\/project-rules\/([^/]+)$/);
      if (ruleMatch && request.method === 'PUT') {
        const result = desk.projectRules.set(decodeURIComponent(ruleMatch[1]), await body(request));
        // The computers whose version still needs the cloud's copy of the notes. null: not known yet; a slow cloud does not hold up the answer.
        const waits = result.noCloud ? await Promise.race([desk.projectRules.notesOut(), new Promise(resolve => { setTimeout(resolve, 3000, null); })]) : [];
        return json(response, 200, { ...result, waits, cloud: Boolean(store.cloud?.enabled) });
      }
      if (url.pathname === '/api/project-rules' && request.method === 'GET') return json(response, 200, desk.projectRules.list());
      const notesMatch = url.pathname.match(/^\/api\/specialists\/([^/]+)\/notes(?:\/(restore|decide))?$/);
      if (notesMatch) {
        const [, agentId, action] = notesMatch, notes = desk.notes;
        if (request.method === 'GET' && !action) return json(response, 200, { soul: notes.get(agentId, 'soul'), memory: notes.get(agentId, 'memory'), history: { soul: notes.history(agentId, 'soul'), memory: notes.history(agentId, 'memory') }, ...notes.summary(agentId), limit: 8192 });
        const input = await body(request);
        if (request.method === 'PUT' && !action) return json(response, 200, notes.put(agentId, input.kind, input.text, { by: 'you', why: 'Edited by the person' }));
        if (request.method === 'POST' && action === 'restore') return json(response, 200, notes.restore(agentId, input.kind, String(input.historyId || '')));
        if (request.method === 'POST' && action === 'decide') return json(response, 200, notes.decide(agentId, Boolean(input.accept)));
      }
      // Sent over by another computer: it is meant for this one, so it never goes on to a third.
      const sentOver = Boolean(request.headers['x-rex-peer-key']);
      const scheduleMatch = url.pathname.match(/^\/api\/schedules\/([^/]+)$/);
      if (scheduleMatch && request.method === 'DELETE') return json(response, 200, sentOver ? desk.schedules.remove(scheduleMatch[1]) : await desk.schedules.removeFrom(scheduleMatch[1]));
      if (scheduleMatch && request.method === 'PUT') { const input = await body(request); return json(response, 200, sentOver ? desk.schedules.change(scheduleMatch[1], input) : await desk.schedules.changeFrom(scheduleMatch[1], input)); }
      const specialistMatch = url.pathname.match(/^\/api\/specialists\/([^/]+)(?:\/(rename|duplicate|assign|say|loop|move|follow|chat-pick|take-run|schedules|manager|always-on))?$/);
      if (specialistMatch) {
        const [, specialistId, part] = specialistMatch;
        let remoteAgent = store.get('specialist', specialistId);
        if (request.method === 'GET' && part === 'schedules') return json(response, 200, desk.schedules.list(specialistId));
        if (request.method === 'POST' && part === 'schedules') { const input = await body(request); return json(response, 200, sentOver ? desk.schedules.createHere(specialistId, input) : await desk.schedules.createFrom(specialistId, input)); }
        if (request.method === 'GET' && part === 'always-on') return json(response, 200, desk.alwaysOn(specialistId));
        if (request.method === 'POST' && part === 'take-run') return json(response, 200, desk.specialists.moveToChat(String((await body(request)).runId || ''), specialistId));
        if (request.method === 'POST' && part === 'chat-pick') { const input = await body(request); return json(response, 200, desk.chatSplits.pick(specialistId, String(input.node || ''))); }
        // A dashboard route needing the window's sign-in; no agent tool calls it.
        if (request.method === 'POST' && part === 'manager') return json(response, 200, desk.specialists.setManager(specialistId, Boolean((await body(request)).on)));
        if (request.method === 'POST' && part === 'follow') { const input = await body(request); const agent = store.get('specialist', specialistId); if (!agent || agent.kind === 'main') return json(response, 404, { error: 'No such agent.' }); return json(response, 200, store.put('specialist', specialistId, { ...agent, follows: Boolean(input.on) })); }
        const followsHere = desk.peers.followsHere(remoteAgent);
        if (request.method === 'POST' && ['say', 'assign'].includes(part) && followsHere) { await desk.projectRules.move(specialistId).catch(() => {}); remoteAgent = store.get('specialist', specialistId); }
        if (desk.peers.isRemote(remoteAgent) && request.method === 'POST' && ['say', 'assign'].includes(part) && !desk.peers.online(remoteAgent.node) && !remoteAgent.pinned && (!remoteAgent.projectSlug || desk.projectRules.folderHere(remoteAgent.projectSlug))) {
          await desk.projectRules.move(specialistId).catch(() => {}); remoteAgent = store.get('specialist', specialistId);
        }
        if (request.method === 'POST' && part === 'move') return json(response, 200, await desk.projectRules.move(specialistId));
        if (desk.peers.isRemote(remoteAgent) && request.method === 'POST' && ['say', 'assign'].includes(part)) {
          const input = fromRequest(request, await body(request), typedHere(desk, request, response)), task = input.taskId && store.get('task', input.taskId);
          return json(response, 200, await desk.peers.command(remoteAgent, part, task ? { ...input, taskNumber: task.taskNumber || task.externalId } : input));
        }
        if (desk.peers.isRemote(remoteAgent) && request.method === 'POST' && part === 'duplicate') return json(response, 200, await desk.peers.forward(remoteAgent.node, 'POST', url.pathname, await body(request)));
        if (request.method === 'POST' && part === 'assign') { const input = await body(request); return json(response, 200, await desk.assignTask({ specialistId, ...desk.peers.localTask(input) })); }
        if (request.method === 'PUT' && !part) return json(response, 200, desk.specialists.update(specialistId, await body(request)));
        if (request.method === 'POST' && part === 'loop') return json(response, 200, await desk.runLoop(specialistId));
        if (request.method === 'POST' && part === 'rename') return json(response, 200, desk.specialists.rename(specialistId, (await body(request)).name));
        if (request.method === 'POST' && part === 'duplicate') return json(response, 200, desk.specialists.duplicate(specialistId, (await body(request)).name));
        if (request.method === 'POST' && part === 'say') { const input = fromRequest(request, await body(request), typedHere(desk, request, response)), greeting = input.greeting === true; return json(response, 200, desk.readyPrograms.wrote(await desk.specialistTurn(specialistId, { prompt: String(input.text || '').slice(0, 4000), greeting, person: input.person && !greeting, typed: input.typed && !greeting, outside: input.outside === true }))); }
        if (request.method === 'DELETE' && !part) return json(response, 200, desk.specialists.remove(specialistId));
      }
      // Only files under Rex Desk's uploads folder.
      if (url.pathname === '/api/uploads/file' && request.method === 'GET') {
        const folder = folderHere(store, 'uploads');
        if (!folder) {
          const asked = String(url.searchParams.get('path') || ''), parts = /[\\/]uploads[\\/]([^\\/]+)[\\/]([^\\/]+)$/.exec(asked), kept = desk.peers.chatPicture(asked);
          if (parts && desk.storage.gone(`data/uploads/${parts[1]}/${parts[2]}`)) { response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); return response.end('This file was deleted.'); }
          if (!kept) return json(response, 503, { error: NO_DRIVE });
          return sendKept(response, kept.name, kept.data, { ...peerSafety(kept.name), ...(kept.picture && !url.searchParams.has('download') ? {} : asDownload(kept.name)) });
        }
        const uploads = path.resolve(folder); let file = path.resolve(String(url.searchParams.get('path') || ''));
        // A chat restored into another data folder still names the old one: only its last two parts are used and must stay inside uploads (no "..").
        const named = /[\\/]uploads[\\/]([^\\/]+)[\\/]([^\\/]+)$/.exec(String(url.searchParams.get('path') || ''));
        const moved = named && !named.slice(1, 3).some(part => part === '.' || part === '..') && path.resolve(uploads, named[1], named[2]).toLowerCase().startsWith(`${uploads.toLowerCase()}${path.sep}`) ? named : null;
        if (moved && desk.storage.gone(`data/uploads/${moved[1]}/${moved[2]}`)) { response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); return response.end('This file was deleted.'); }
        if (moved && !file.toLowerCase().startsWith(`${uploads.toLowerCase()}${path.sep}`)) { const here = path.join(uploads, moved[1], moved[2]); if (existsSync(here)) file = here; }
        if (!file.toLowerCase().startsWith(`${uploads.toLowerCase()}${path.sep}`) || !existsSync(file)) {
          const picture = desk.peers.chatPicture(String(url.searchParams.get('path') || ''));
          if (picture) { response.writeHead(200, { 'Content-Type': picture.picture ? mime[path.extname(picture.name).toLowerCase()] || 'application/octet-stream' : 'application/octet-stream', ...(picture.picture ? {} : { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(picture.name)}` }), 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff', 'Content-Length': picture.data.length }); return response.end(picture.data); }
          if (moved) { const here = path.join(uploads, moved[1], moved[2]); if (!existsSync(here)) await store.cloud.files?.fetchOne?.(`data/uploads/${moved[1]}/${moved[2]}`).catch(() => false); if (!existsSync(here)) await desk.peerFiles.keep(`data/uploads/${moved[1]}/${moved[2]}`).catch(() => false); if (existsSync(here)) return serveFile(request, response, here, { sandbox: /\.(html?|svg)$/i.test(here), download: url.searchParams.has('download'), cache: 'private, max-age=86400' }); }
          if (moved && await desk.peerFiles.pipe(`data/uploads/${moved[1]}/${moved[2]}`, request, response, { download: url.searchParams.has('download'), headers: peerSafety(moved[2]) })) return;
          if (moved) { response.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...missingHeaders(store, `data/uploads/${moved[1]}/${moved[2]}`) }); return response.end(JSON.stringify({ error: 'That file is not in the chat uploads.' })); }
          return json(response, 404, { error: 'That file is not in the chat uploads.' });
        }
        return serveFile(request, response, file, { sandbox: /\.(html?|svg)$/i.test(file), download: url.searchParams.has('download'), cache: 'private, max-age=86400' });
      }
      if (url.pathname === '/api/uploads' && request.method === 'POST') {
        const name = path.basename(String(url.searchParams.get('name') || 'file')).replace(/[^\p{L}\p{N}._ -]+/gu, '_').slice(0, 120) || 'file', folder = path.join(store.media('uploads'), randomUUID()), target = path.join(folder, name);
        mkdirSync(folder, { recursive: true }); let size = 0; const out = createWriteStream(target);
        try { for await (const chunk of request) { size += chunk.length; if (size > 25 * 1024 * 1024) throw new Error('A file can be at most 25 MB.'); if (!out.write(chunk)) await new Promise(resolve => out.once('drain', resolve)); } await new Promise((resolve, reject) => { out.end(); out.once('finish', resolve); out.once('error', reject); }); }
        catch (error) { out.destroy(); rmSync(folder, { recursive: true, force: true }); throw error; }
        return json(response, 200, { path: target, name, size });
      }
      if (url.pathname === '/api/presence' && request.method === 'POST') {
        const input = await body(request), view = String(input.view ?? desk.presence.view ?? '').slice(0, 200);
        // Only this computer's own window says the person is at the computer: a phone app open in front must not hold notices back.
        if (response.rexRemote) { if (input.focused && input.view) desk.notifier.read({ key: String(input.view).slice(0, 200) }); return json(response, 200, { ok: true }); }
        // A chat the person opens, once per look: its next answer is made ready.
        if (input.focused && view && (view !== desk.presence.view || !desk.presence.focused)) desk.readyPrograms.opened(view);
        desk.presence = { focused: Boolean(input.focused), view, at: Date.now() };
        if (desk.presence.focused && view) desk.notifier.read({ key: view });
        return json(response, 200, { ok: true });
      }
      if (url.pathname === '/api/notices/read' && request.method === 'POST') { const input = await body(request); return json(response, 200, desk.notifier.read({ key: String(input.key || ''), all: input.all === true })); }
      if (url.pathname === '/api/notices/prefs' && request.method === 'POST') return json(response, 200, desk.notifier.setPrefs(await body(request)));
      if (url.pathname === '/api/notices/push-test' && request.method === 'POST') return json(response, 200, await desk.notifier.testPush());
      if (url.pathname === '/api/notices/webpush' && request.method === 'GET') {
        const push = desk.notifier.webPush; if (!push?.token()) return json(response, 200, { signedIn: false, publicKey: '' });
        // A phone that signed in anew sees another mark, and saves its address again under the new sign-in.
        const signin = desk.phoneRelay.signinOf(request), mark = signin && createHash('sha256').update(signin).digest('hex').slice(0, 16);
        try { return json(response, 200, { signedIn: true, publicKey: await push.key(), ...(mark ? { mark } : {}) }); } catch (error) { return json(response, 200, { signedIn: error.code !== 'signed_out', publicKey: '', error: error.message }); }
      }
      if (url.pathname === '/api/notices/webpush/phone' && request.method === 'POST') {
        const input = await body(request);
        try { return json(response, 200, await desk.notifier.webPush.savePhone({ subscription: input.subscription, name: String(input.name || 'Phone').slice(0, 60), signin: desk.phoneRelay.signinOf(request) })); }
        catch (error) { return json(response, 400, { error: error.message }); }
      }
      if (url.pathname === '/api/notices/webpush/phones' && request.method === 'GET') {
        const push = desk.notifier.webPush; if (!push?.token()) return json(response, 200, { signedIn: false, phones: [] });
        try { return json(response, 200, { signedIn: true, phones: await push.phonesList() }); } catch (error) { return json(response, 200, { signedIn: error.code !== 'signed_out', phones: null, error: error.message }); }
      }
      const webPushPhone = url.pathname.match(/^\/api\/notices\/webpush\/phones\/([^/]+)$/);
      if (webPushPhone && request.method === 'DELETE') {
        try { return json(response, 200, await desk.notifier.webPush.removePhone(decodeURIComponent(webPushPhone[1]))); } catch (error) { return json(response, 400, { error: error.message }); }
      }
      if (url.pathname === '/api/notices/webpush/test' && request.method === 'POST') {
        const input = await body(request), result = await desk.notifier.testWebPush(String(input.phone || ''));
        return result.sent ? json(response, 200, result) : json(response, 400, { error: desk.notifier.webPush.status || (result.reason === 'phone_not_found' ? 'This phone is no longer turned on. Turn it on again.' : 'The test did not reach this phone. Try again.') });
      }
      if (url.pathname === '/api/notices/push-qr' && request.method === 'GET') { const { push } = desk.notifier.prefs(); const link = `${push.server}/${push.topic}`; return json(response, 200, { link, svg: await QRCode.toString(link, { type: 'svg', margin: 2, color: { dark: '#111418', light: '#ffffff' } }) }); }
      if (url.pathname === '/api/notices/test' && request.method === 'POST') return json(response, 200, desk.notifier.test());
      if (url.pathname === '/api/notices/mute' && request.method === 'POST') { const input = await body(request); return json(response, 200, desk.notifier.mute(String(input.key || ''), input.on !== false)); }
      if (url.pathname === '/api/telegram/inbox/read' && request.method === 'POST') { const input = await body(request); return json(response, 200, desk.telegram?.markInboxRead(String(input.id || ''), input.read !== false) || { ok: false }); }
      const taskNameMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)\/name$/);
      if (taskNameMatch && request.method === 'POST') return json(response, 200, { name: await desk.englishName(taskNameMatch[1]) });
      if (url.pathname === '/api/main' && request.method === 'POST') return json(response, 200, desk.readyPrograms.wrote(await desk.startMain(fromRequest(request, await body(request), typedHere(desk, request, response)))));
      if (url.pathname === '/api/memory' && request.method === 'GET') return json(response, 200, { directory: desk.memory.directory, projects: desk.memory.list(), scannedAt: desk.memory.state().scannedAt || null });
      if (url.pathname === '/api/memory/vault-copies' && request.method === 'GET') { await desk.vaultCopies.load(); return json(response, 200, desk.vaultCopies.status()); }
      if (url.pathname === '/api/memory/vault-copies' && request.method === 'POST') { const action = String((await body(request)).action || ''); return json(response, 200, action === 'show' ? desk.vaultCopies.show() : desk.vaultCopies.start(action)); }
      if (url.pathname === '/api/memory/page' && request.method === 'GET') return json(response, 200, { page: url.searchParams.get('name') || 'index', text: desk.memory.readDoc(url.searchParams.get('name') || 'index') });
      if (url.pathname === '/api/memory/scan' && request.method === 'POST') { const input = await body(request); return json(response, 200, desk.memory.scan({ roots: Array.isArray(input.roots) && input.roots.length ? input.roots : scanRoots(store, root), folders: store.config().repositories.filter(item => item.plain).map(item => item.path) })); }
      if (url.pathname === '/api/workflow' && request.method === 'GET') return json(response, 200, { text: desk.memory.workflow(url.searchParams.get('project') || '') });
      // Only the person's dashboard reaches this; no agent tool does.
      if (url.pathname === '/api/shadow/clone' && request.method === 'POST') { const input = await body(request); return json(response, 200, await desk.shadow.startMany(String(input.agent || ''), [].concat(input.tasks || []).map(String).slice(0, 10), { by: 'you' })); }
      if (url.pathname === '/api/improve' && request.method === 'GET') return json(response, 200, desk.improve.view(String(url.searchParams.get('agent') || '')));
      if (url.pathname === '/api/babysit/dashboard' && request.method === 'GET') return json(response, 200, desk.babysit.dashboard());
      if (url.pathname === '/api/babysit' && request.method === 'GET') { const sitter = String(url.searchParams.get('sitter') || ''); return json(response, 200, url.searchParams.has('candidates') ? desk.babysit.candidates(sitter) : desk.babysit.view(sitter)); }
      if (url.pathname === '/api/babysit' && request.method === 'POST') {
        const input = await body(request), sitter = String(input.sitter || ''), sitting = desk.babysit;
        if (input.action === 'tip') return json(response, 200, sitting.tipSeen(sitter));
        if (input.action === 'wrong') return json(response, 200, sitting.wrong(sitter, String(input.entry || ''), input.what));
        if (input.action === 'clear') return json(response, 200, sitting.clear(sitter, String(input.entry || '')));
        return json(response, 200, sitting.set(sitter, { on: input.on !== false, agents: Array.isArray(input.agents) ? input.agents : [], projects: Array.isArray(input.projects) ? input.projects : [], runId: String(input.runId || '') }));
      }
      if (url.pathname === '/api/shadow/view' && request.method === 'GET') return json(response, 200, await desk.shadow.view(String(url.searchParams.get('agent') || '')));
      if (url.pathname === '/api/shadow/kill' && request.method === 'POST') { const input = await body(request); return json(response, 200, await desk.shadow.kill(String(input.clone || ''), { by: 'you' })); }
      if (url.pathname === '/api/shadow/stop-all' && request.method === 'POST') { const input = await body(request); return json(response, 200, await desk.shadow.stopAll({ agentId: String(input.agent || ''), by: 'you' })); }
      if (url.pathname === '/api/shadow/handover' && request.method === 'POST') { const input = await body(request); return json(response, 200, await desk.shadow.handOver(String(input.taskId || ''), String(input.to || ''), { by: store.config().name || 'you', newClone: input.newClone === true, step: String(input.step || '') })); }
      if (url.pathname === '/api/playbooks' && request.method === 'GET') return json(response, 200, { playbooks: desk.memory.playbooks() });
      if (url.pathname === '/api/playbook' && request.method === 'GET') return json(response, 200, desk.memory.playbook(url.searchParams.get('project') || '', url.searchParams.get('kind') || 'task'));
      if (url.pathname === '/api/playbook' && request.method === 'PUT') { const input = await body(request); return json(response, 200, desk.memory.setPlaybook(input.project, input.steps, { by: store.config().name || 'you', kind: input.kind || 'task' })); }
      if (url.pathname === '/api/playbook' && request.method === 'DELETE') { const input = await body(request); return json(response, 200, desk.memory.clearPlaybook(input.project || url.searchParams.get('project') || '', input.kind || url.searchParams.get('kind') || 'task')); }
      if (url.pathname === '/api/profile' && request.method === 'GET') return json(response, 200, { ...desk.memory.profile(), name: store.config().name || '', email: session?.email || '', agents: desk.specialists.list().filter(agent => agent.kind !== 'main').map(agent => ({ id: agent.id, name: agent.name, project: agent.projectSlug })) });
      if (url.pathname === '/api/knowledge' && request.method === 'GET') {
        const brainPath = /Where:\s*`([^`]+)`/.exec(desk.memory.secondBrain())?.[1] || '';
        const agents = desk.specialists.list().map(agent => ({ id: agent.id, name: agent.name, purpose: agent.purpose || '', project: agent.kind === 'main' ? '' : agent.projectSlug, lessons: (agent.lessons || []).map(lesson => lesson.text) }));
        return json(response, 200, await knowledgeGraph({ profile: desk.memory.profile(), name: store.config().name || '', agents, brainPath, memory: desk.linkedOn() ? memoryGraph(desk.linked) : null }));
      }
      if (url.pathname === '/api/profile/notes' && request.method === 'POST') { const input = await body(request); const result = desk.memory.personNote(String(input.kind || ''), input.text, { lasting: true, replaces: input.replaces || '' }); notify(); return json(response, 200, result); }
      if (url.pathname === '/api/profile/notes' && request.method === 'DELETE') { const input = await body(request); const result = desk.memory.forgetPersonNote(String(input.kind || ''), input.text); notify(); return json(response, 200, result); }
      if (url.pathname === '/api/profile/photo' && request.method === 'GET') { const photo = desk.memory.photo(); if (!photo) return json(response, 404, { error: 'No profile photo yet.' }); return serveFile(request, response, photo.file); }
      if (url.pathname === '/api/profile/photo' && request.method === 'POST') { const result = desk.memory.setPhotoData((await body(request)).data, 'upload'); notify(); return json(response, 200, result); }
      if (url.pathname === '/api/profile/photo' && request.method === 'DELETE') { const result = desk.memory.removePhoto(); notify(); return json(response, 200, result); }
      if (url.pathname === '/api/memory/user' && request.method === 'PUT') return json(response, 200, desk.memory.setUser((await body(request)).text));
      if (url.pathname === '/api/rooms/from-chat' && request.method === 'POST') { const input = await body(request); return json(response, 200, desk.rooms.fromChat({ agentId: input.agentId, name: input.name, members: input.members || [], history: desk.personalChat(input.agentId, Math.min(Number(input.limit) || 20, 60)) })); }
      const roomTelegram = url.pathname.match(/^\/api\/rooms\/([^/]+)\/telegram$/);
      if (roomTelegram) {
        const [, roomId] = roomTelegram;
        if (request.method === 'GET') return json(response, 200, desk.agentBots.roomSync(roomId));
        if (request.method === 'PUT') return json(response, 200, desk.agentBots.setRoomSync(roomId, await body(request)));
        if (request.method === 'DELETE') return json(response, 200, desk.agentBots.clearRoomSync(roomId));
      }
      const endMatch = url.pathname.match(/^\/api\/rooms\/([^/]+)\/end$/);
      if (endMatch && request.method === 'POST') return json(response, 200, desk.rooms.endMeeting(endMatch[1], 'you', String((await body(request)).summary || '')));
      if (url.pathname === '/api/rooms' && request.method === 'POST') { const input = await body(request); return json(response, 200, desk.rooms.create(input.name, input.members)); }
      const roomInfo = url.pathname.match(/^\/api\/rooms\/([^/]+)\/delete-info$/);
      if (roomInfo && request.method === 'GET') return json(response, 200, desk.rooms.deleteInfo(roomInfo[1]));
      const roomOnly = url.pathname.match(/^\/api\/rooms\/([^/]+)$/);
      if (roomOnly && request.method === 'PUT') return json(response, 200, desk.rooms.rename(roomOnly[1], (await body(request)).name));
      if (roomOnly && request.method === 'DELETE') return json(response, 200, desk.rooms.remove(roomOnly[1]));
      const roomImage = url.pathname.match(/^\/api\/rooms\/([^/]+)\/image$/);
      if (roomImage && request.method === 'GET') {
        const room = desk.rooms.room(roomImage[1]), file = room.image && path.join(store.media('room-images'), path.basename(room.image));
        if (!file || !existsSync(file)) return json(response, 404, { error: 'This room has no picture.' });
        return serveFile(request, response, file, { cache: 'no-cache' });
      }
      if (roomImage && request.method === 'POST') {
        const ext = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' }[String(request.headers['content-type'] || '').split(';')[0]];
        if (!ext) throw new Error('Choose a PNG, JPEG, WebP or GIF picture.');
        const room = desk.rooms.room(roomImage[1]), folder = path.join(store.media('room-images')), chunks = []; let size = 0;
        for await (const chunk of request) { size += chunk.length; if (size > 5 * 1024 * 1024) throw new Error('The picture can be at most 5 MB.'); chunks.push(chunk); }
        mkdirSync(folder, { recursive: true });
        if (room.image && room.image !== room.id + ext) rmSync(path.join(folder, path.basename(room.image)), { force: true });
        writeFileSync(path.join(folder, room.id + ext), Buffer.concat(chunks));
        return json(response, 200, desk.rooms.setImage(room.id, room.id + ext));
      }
      const awayMatch = url.pathname.match(/^\/api\/rooms\/([^/]+)\/away$/);
      if (awayMatch && request.method === 'PUT') return json(response, 200, desk.rooms.setAway(awayMatch[1], await body(request)));
      const roomMatch = url.pathname.match(/^\/api\/rooms\/([^/]+)\/(messages|members)(?:\/([^/]+))?$/);
      if (roomMatch) {
        const [, roomId, part, extra] = roomMatch;
        if (part === 'messages' && request.method === 'GET') return json(response, 200, desk.rooms.messages(roomId, { after: Number(url.searchParams.get('after')) || 0, before: Number(url.searchParams.get('before')) || 0, limit: historyLimit(url, 200) }));
        if (part === 'messages' && request.method === 'POST') { const input = fromRequest(request, await body(request), typedHere(desk, request, response)); return json(response, 200, await desk.rooms.post(roomId, { text: input.text, to: input.to, replyTo: input.replyTo || '', person: input.person, typed: input.typed })); }
        if (part === 'messages' && extra && request.method === 'DELETE') return json(response, 200, desk.rooms.deleteMessage(roomId, extra));
        if (part === 'members' && request.method === 'POST') return json(response, 200, desk.rooms.addMember(roomId, (await body(request)).agentId));
        if (part === 'members' && request.method === 'DELETE') return json(response, 200, desk.rooms.removeMember(roomId, extra));
      }
      const artifactMatch = url.pathname.match(/^\/artifacts\/([a-f0-9-]+)\/([^/]+)$/);
      if (artifactMatch) {
        const [, runId, encodedFile] = artifactMatch, file = decodeURIComponent(encodedFile);
        // A page opens at its keyed address, so a reload inside its sandbox keeps working.
        if (!keyed && request.method === 'GET' && /\.html?$/i.test(file) && !url.searchParams.has('download')) { response.writeHead(303, { Location: `/artifacts/k/${artifactKey(runId)}/${runId}/${encodedFile}${url.search}`, 'Cache-Control': 'no-store' }); return response.end(); }
        if (desk.storage.gone(`data/artifacts/${runId}/${path.basename(file)}`)) {
          if (url.searchParams.has('download')) return json(response, 404, { error: 'This file was deleted from this computer.', reason: 'deleted-here', name: path.basename(file).replace(/^\d{10,}-/, '') });
          response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); return response.end('This file was deleted.');
        }
        if (!folderHere(store, 'artifacts')) {
          const kept = desk.peers.evidenceKept(runId, file), name = path.basename(file);
          return kept ? sendKept(response, name, kept, { ...peerSafety(name, { page: true }), ...(url.searchParams.has('download') ? asDownload(name) : {}) }) : json(response, 503, { error: NO_DRIVE });
        }
        const artifact = store.list('artifact').find(item => item.runId === runId && item.file === file);
        if (!artifact) {
          const picture = desk.peers.evidencePicture(runId, file);
          if (picture) { response.writeHead(200, { 'Content-Type': mime[path.extname(picture.name).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff', 'Content-Length': picture.data.length }); return response.end(picture.data); }
          const carried = path.join(store.media('artifacts'), runId, path.basename(file));
          if (!existsSync(carried)) { try { desk.peers.restoreEvidence(runId, file); } catch { /* not carried with the chat */ } }
          if (!existsSync(carried)) await store.cloud.files?.fetchOne?.(`data/artifacts/${runId}/${path.basename(file)}`).catch(() => false);
          if (!existsSync(carried)) await desk.peerFiles.keep(`data/artifacts/${runId}/${path.basename(file)}`).catch(() => false);
          if (existsSync(carried)) return serveFile(request, response, carried, { sandbox: /\.html?$/i.test(file) ? 'scripts' : false, download: url.searchParams.has('download') });
          // keep() has just asked the other computers; when it heard why the file cannot come, asking again only doubles the wait.
          if (!desk.peerFiles.why(`data/artifacts/${runId}/${path.basename(file)}`) && await desk.peerFiles.pipe(`data/artifacts/${runId}/${path.basename(file)}`, request, response, { download: url.searchParams.has('download'), headers: peerSafety(file, { page: true }) })) return;
          const notHere = () => missingPage(response, store, `data/artifacts/${runId}/${path.basename(file)}`, desk.peerFiles, { download: url.searchParams.has('download') });
          return notHere();
        }
        const location = path.join(store.media('artifacts'), runId, path.basename(file));
        if (!existsSync(location)) desk.peers.restoreEvidence(runId, file);
        if (!existsSync(location)) await store.cloud.files?.fetchOne?.(`data/artifacts/${runId}/${path.basename(file)}`).catch(() => false);
        if (!existsSync(location)) await desk.peerFiles.keep(`data/artifacts/${runId}/${path.basename(file)}`).catch(() => false);
        if (!existsSync(location) && !desk.peerFiles.why(`data/artifacts/${runId}/${path.basename(file)}`) && await desk.peerFiles.pipe(`data/artifacts/${runId}/${path.basename(file)}`, request, response, { download: url.searchParams.has('download'), headers: peerSafety(file, { page: artifact.page }) })) return;
        if (!existsSync(location)) { const notHere = () => missingPage(response, store, `data/artifacts/${runId}/${path.basename(file)}`, desk.peerFiles, { download: url.searchParams.has('download') }); return notHere(); }
        return serveFile(request, response, location, { sandbox: artifact.type === 'text/html' ? (artifact.page ? 'scripts' : true) : false, download: url.searchParams.has('download') });
      }
      if (url.pathname.startsWith('/api/')) return json(response, 404, { error: 'API route not found.' });
      const publicFiles = { '/html.js': 'html.js', '/presence.js': 'presence.js', '/chat.css': 'chat.css', '/glass.css': 'glass.css', '/install-guide.js': 'install-guide.js', '/install-guide.css': 'install-guide.css', '/rex-core.js': 'rex-core.js', '/themes.css': 'themes.css', '/xmas.css': 'xmas.css', '/ai-logos.js': 'ai-logos.js', '/win-bar.js': 'win-bar.js', '/graph-worker.js': 'graph-worker.js', '/playbook.css': 'playbook.css', '/theme.js': 'theme.js', '/google.svg': 'google.svg', '/favicon.svg': 'favicon.svg', '/favicon.ico': 'favicon.ico', '/recorder.js': 'recorder.js', '/pwa.js': 'pwa.js', '/sw.js': 'sw.js', '/offline.html': 'offline.html', '/manifest.webmanifest': 'manifest.webmanifest', '/icon-180.png': 'icon-180.png', '/icon-192.png': 'icon-192.png', '/icon-512.png': 'icon-512.png' };
      // three.js ships from the installed package; the page loads no remote scripts.
      const vendorFiles = { '/vendor/three/three.module.js': 'three/build/three.module.js', '/vendor/three/three.core.js': 'three/build/three.core.js', '/vendor/driver/driver.js.mjs': 'driver.js/dist/driver.js.mjs', '/vendor/driver/driver.css': 'driver.js/dist/driver.css' };
      if (vendorFiles[url.pathname]) return serveFile(request, response, path.join(root, 'node_modules', vendorFiles[url.pathname]), { cache: 'public, max-age=604800' });
      const editorFile = url.pathname.match(/^\/vendor\/codemirror\/((?:lib|mode\/[a-z0-9-]+|addon\/[a-z]+)\/[a-z0-9-]+\.(?:js|css))$/);
      if (editorFile) return serveFile(request, response, path.join(root, 'node_modules', 'codemirror', ...editorFile[1].split('/')), { cache: 'public, max-age=604800' });
      if (/^\/fonts\/[a-z0-9-]+\.woff2$/.test(url.pathname) && existsSync(path.join(root, 'public', url.pathname.slice(1)))) return serveFile(request, response, path.join(root, 'public', url.pathname.slice(1)), { cache: 'public, max-age=604800' });
      // Always checked again, so a fix to a word shows at once.
      if (/^\/i18n\/[a-z]{2,3}\.json$/.test(url.pathname) && existsSync(path.join(root, 'public', url.pathname.slice(1)))) return serveFile(request, response, path.join(root, 'public', url.pathname.slice(1)), { cache: 'no-cache' });
      if (/^\/connectors\/(?:color\/)?[a-z0-9-]+\.(?:svg|png|json)$/.test(url.pathname) && existsSync(path.join(root, 'public', url.pathname.slice(1)))) return serveFile(request, response, path.join(root, 'public', url.pathname.slice(1)), { cache: 'public, max-age=86400' });
      if (/^\/computers\/[a-z]+\.svg$/.test(url.pathname) && existsSync(path.join(root, 'public', url.pathname.slice(1)))) return serveFile(request, response, path.join(root, 'public', url.pathname.slice(1)), { cache: 'public, max-age=86400' });
      // The folder's name changes with its pictures, so they can be kept.
      if (/^\/door\/v\d+\/[a-z]+\/(?:sharp\/)?[a-z0-9]+\.webp$/.test(url.pathname) && existsSync(path.join(root, 'public', url.pathname.slice(1)))) return serveFile(request, response, path.join(root, 'public', url.pathname.slice(1)), { cache: 'public, max-age=31536000, immutable' });
      if (NEW_LOOK_ASSET.test(url.pathname) && existsSync(path.join(root, 'public', url.pathname.slice(1)))) return serveFile(request, response, path.join(root, 'public', url.pathname.slice(1)), { cache: 'public, max-age=31536000, immutable' });
      // The app (ui/, built into public/app) opens at / and at /signin.
      if (['/', '/signin', '/files'].includes(url.pathname)) {
        const index = path.join(root, 'public', 'app', 'index.html');
        if (existsSync(index)) {
          let fresh = false;
          try { fresh = existsSync(newInstallMarker); } catch {}
          if (fresh) { try { unlinkSync(newInstallMarker); } catch {} }
          response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
          return response.end(readFileSync(index, 'utf8').replace('<html lang="en"', `<html lang="en" data-rex-new="${fresh ? 'true' : 'false'}" data-rex-build="${encodeURIComponent(buildToken())}"`));
        }
        response.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); return response.end(NEW_LOOK_MISSING);
      }
      // A script or style added after start is served by name too, so a server waiting to restart does not leave the page on a missing file.
      const file = publicFiles[url.pathname] || (/^\/(?:guides\/)?[a-z0-9-]+\.(?:js|css)$/.test(url.pathname) || /^\/guides\/voice\/[a-z0-9-]+\.m4a$/.test(url.pathname) ? url.pathname.slice(1) : '');
      if (!file || !existsSync(path.join(root, 'public', file))) return json(response, 404, { error: 'Page not found.' });
      // The new-install marker (never browser storage) rides in a data attribute on <html> because the CSP blocks inline script; theme.js reads it once.
      if (file.endsWith('.html')) {
        let fresh = false;
        try { fresh = existsSync(newInstallMarker); } catch {}
        if (fresh) { try { unlinkSync(newInstallMarker); } catch {} }
        const page = readFileSync(path.join(root, 'public', file), 'utf8')
          .replace('<html lang="en"', `<html lang="en" data-rex-new="${fresh ? 'true' : 'false'}"`);
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        return response.end(page);
      }
      return serveFile(request, response, path.join(root, 'public', file));
    } catch (error) { if (!response.headersSent) json(response, 400, { error: error.message }); else response.end(); }
  };
  // The window key file exists before the server answers, so the desktop app can read it as soon as it sees the server up.
  windowKey();
  const server = holdIdleConnections(http.createServer(handler));
  // The old server can hold the port a few seconds after it let go of the data folder (EADDRINUSE ended the new one), so a busy port is retried every 0.5 s for a minute.
  const listen = () => new Promise((resolve, reject) => { const fail = error => { server.off('listening', done); reject(error); }, done = () => { server.off('error', fail); resolve(); }; server.once('error', fail); server.once('listening', done); server.listen(port, '127.0.0.1'); });
  try {
    for (let attempt = 0; ; attempt++) {
      try { await listen(); break; }
      catch (error) {
        if (error?.code !== 'EADDRINUSE' || !port) throw error;
        if (attempt >= 120) throw new Error(`Port ${port} is still used by another program (often an old Rex Desk that did not close). Close it or restart the computer, then open Rex Desk again.`);
        if (attempt === 0) console.log(`Port ${port} is busy, waiting for the old Rex Desk to let go of it.`);
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }
  } catch (error) { await closeSession(); unlinkSync(lockPath); throw error; }
  address = `http://127.0.0.1:${server.address().port}`;
  listenPort = server.address().port;
  // The first web call of the server (the model lists at start) made Node build its HTTP reader first: 0.4 s with nothing
  // answered, right as the window showed its chats. One call to itself builds it now, while the desk is still being read.
  if (!process.env.NODE_TEST_CONTEXT) void fetch(`${address}/api/boot`, { signal: AbortSignal.timeout(10000) }).then(answer => answer.body?.cancel(), () => {});
  if (catchUp) {
    watchAnswers(listenPort);
    cuts = cutLog();
    server.on('clientError', (error, socket) => cuts.clientError(error, socket));
    server.on('close', () => console.error(`${new Date().toISOString()} Rex Desk server stopped listening on port ${listenPort}`));
    // An error on the listening port after start (an accept that failed) was not heard before, so a port that stops taking connections said nothing.
    server.on('error', error => console.error(`${new Date().toISOString()} Rex Desk server port ${listenPort} error: ${error.code || ''} ${error.message}`));
    const held = setInterval(() => server.getConnections((error, connections) => {
      // A live page's event stream stays open by design: only requests waiting for an answer count.
      const waiting = [...inFlight.values()].filter(item => !/event-stream/.test(String(item.response.getHeader('content-type') || '')));
      let first = null; for (const item of waiting) if (!first || item.at < first.at) first = item;
      openRequests(waiting.length, error ? -1 : connections, first?.at || 0, first?.what || '');
    }), 1000);
    held.unref();
  }
  // After the desk opens: asked sooner, a signed-in desk looks signed out and would get the default plan's features for a moment.
  // Tests without a pretend account service never reach the real one.
  if (!process.env.NODE_TEST_CONTEXT || accountFetcher || accountApi) void opening.finally(() => { if (server.listening) featureFlags.start(); });
  if (tellsCounts({ installed: installedServer(root, dataDirectory), asked: pulseEveryMs, pretend: Boolean(accountFetcher || accountApi) })) void opening.finally(() => { if (server.listening) pulse.start(); });
  // Written once this server owns the port, not by the app before it knows the start worked, so a newer app can tell a leftover server.
  if (process.env.REX_DESK_VERSION && !dataDirectory) { try { writeFileSync(path.join(dataRoot, 'server.version'), process.env.REX_DESK_VERSION); } catch {} }
  remoteOpen = () => {
    const desk = session?.desk, wanted = desk?.peers.settings().remote ? tailscaleAddresses() : [], key = wanted.join(',');
    if (key === remoteAt) return; remoteAt = key;
    for (const item of remoteServers.splice(0)) item.close();
    for (const host of wanted) { const item = holdIdleConnections(http.createServer(handler)); item.on('error', error => session?.store.event('', 'remote-listen-error', { message: error.message })); item.listen(listenPort, host); remoteServers.push(item); }
  };
  void opening.then(() => { if (session) startDesk(session.desk, session.store); });
  let lastSync = Date.now(), ticks = 0;
  const timer = setInterval(() => {
    if (!session) { awake.set(false); return; }
    const { store, desk } = session;
    if (updateWhenIdle && updates.state.ready && !busyAgents(store).length && ![...(desk.live?.keys?.() || [])].some(id => !store.get('run', id)?.inApp)) { installNow().catch(error => { updateWhenIdle = false; store.event('', 'update-error', { message: error.message }, true); notify(); }); return; }
    const minutes = store.config().syncMinutes;
    if (minutes && Date.now() - lastSync >= minutes * 60000 && !desk.sources.syncing) {
      lastSync = Date.now(); void desk.sources.sync().catch(error => store.event('', 'sync-error', { message: error.message }));
    }
    void desk.scheduleTick().catch(error => store.event('', 'schedule-error', { message: error.message }, true));
    void desk.rooms.awayTick().catch(error => store.event('', 'away-error', { message: error.message }, true));
    void desk.loopTick().catch(error => store.event('', 'loop-error', { message: error.message }, true));
    void desk.resumeTick().catch(error => store.event('', 'resume-error', { message: error.message }, true));
    void desk.storage.hiddenTick().catch(error => { if (!store.closed) store.event('', 'hidden-clean-error', { message: error.message }, true); });
    void desk.storage.clearTick().catch(error => { if (!store.closed) store.event('', 'hidden-clean-error', { message: error.message }, true); });
    try { desk.storage.historyTick(); } catch (error) { store.event('', 'history-clean-error', { message: error.message }, true); }
    void desk.schedules.tick().catch(error => store.event('', 'schedule-message-error', { message: error.message }, true));
    if (!process.env.NODE_TEST_CONTEXT && Date.now() - (desk.modelsAt || Date.now()) > 24 * 3600000) { desk.modelsAt = Date.now(); void desk.dailyModels().then(notify, () => {}); }
    void desk.cliUpdates.tick().then(ran => { if (ran) notify(); }, () => {});
    if (++ticks % 8 === 0) void desk.findPullRequests();
    if (ticks % 4 === 0) remoteOpen(); // Tailscale may start after Rex Desk
    if (ticks % 4 === 0) void desk.worktrees.scan().catch(() => {});
    if (ticks % 20 === 3) void sendSurvey();
    if (ticks % 240 === 7) void checkPlan(); // a plan granted in the admin dashboard: once an hour is enough
    if (ticks % 20 === 1) void desk.refreshClaudeUsage().then(notify, () => {});
    awake.set(desk.live.size > 0 || Boolean(desk.peers.settings().remote));
    if (ticks % 12 === 0) void desk.monitor.tick().catch(error => store.event('', 'monitor-error', { message: error.message }, true));
  }, 15000);
  timer.unref();
  let lastUpdateKey = '';
  const checkForUpdate = () => updates.check().then(status => { const key = `${status.available?.version || ''}${status.ready}`; if (key !== lastUpdateKey) { lastUpdateKey = key; notify(); } }, () => {});
  const updateTimer = updates.state.supported ? setInterval(() => void checkForUpdate(), 10 * 60000) : null;
  const firstCheck = updates.state.supported ? setTimeout(() => void checkForUpdate(), 30000) : null;
  updateTimer?.unref(); firstCheck?.unref();
  const handle = { server, address, accounts, lockCalls, joins, updates, sendSurvey, checkPlan, get restartWanted() { return restartWanted; }, get store() { return session?.store; }, get desk() { return session?.desk; }, async close() {
    awake.set(false); computer.stop(); voice.stopAll(); featureFlags.stop(); pulse.stop(); clearInterval(timer); for (const item of remoteServers) item.close(); clearInterval(updateTimer); clearTimeout(firstCheck); await closeSession(); for (const client of clients) client.end();
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); unlinkSync(lockPath);
  } };
  return handle;
}

// Created through WMI so it is not in the job of whoever started this server: a plain detached child would die when that job closes. It keeps this server's port.
async function startReplacement(port) {
  // The log goes in the data folder: the installed app has no .local and cmd.exe does not start a command whose log folder is missing.
  const log = path.join(process.env.REX_DATA_DIR || path.join(root, '.local'), 'server-restart.log');
  try { mkdirSync(path.dirname(log), { recursive: true }); } catch {}
  if (process.platform === 'win32') {
    // WMI starts it with the user's plain environment, so the folders and the installed app's details this server was given are passed on.
    const carry = ['REX_DATA_DIR', 'REX_DESK_MEMORY', 'REX_DESK_VERSION', 'REX_DESK_EXE', 'REX_DESK_LINKS', 'REX_CLONE_DIR', 'REX_NO_AUTO_PULL', 'TEMP', 'TMP'].filter(name => process.env[name]).map(name => `set "${name}=${process.env[name]}"&& `).join('');
    const command = `cmd.exe /c "${carry}set REX_RESTART_AFTER=${process.pid}&& set PORT=${port}&& "${process.execPath}" src/server.js >> "${log}" 2>&1"`;
    // ShowWindow 0: without it Windows shows the new server's console, a window that stays as long as Rex Desk runs.
    const script = `$s = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }; $r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = '${command.replaceAll("'", "''")}'; CurrentDirectory = '${root.replaceAll("'", "''")}'; ProcessStartupInformation = $s }; exit $r.ReturnValue`;
    await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 30000 });
    return;
  }
  let out = 'ignore'; try { out = openSync(log, 'a'); } catch {}
  spawn(process.execPath, ['src/server.js'], { cwd: root, detached: true, stdio: ['ignore', out, out], env: { ...process.env, REX_RESTART_AFTER: String(process.pid), PORT: String(port) } }).on('error', error => console.error('restart:', error.message)).unref();
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  if (unsafeNode()) console.error(`Warning: ${nodeAdvice()} Rex Desk starts anyway.`);
  // A failing background job is logged, not fatal: Node would otherwise end the whole server and every agent's chat.
  process.on('unhandledRejection', error => console.error(`Unhandled: ${error?.stack || error}`));
  const life = exitLog({ file: path.join(process.env.REX_DATA_DIR || path.join(root, '.local'), 'server-alive.json'), version: process.env.REX_DESK_VERSION || '' });
  prepareNetwork();
  // A program works in the folder of the one that starts it, unless told another. Windows moves no folder a program works in, so
  // a tool connection that stayed on for a moment kept the installer from replacing this one.
  if (process.platform === 'win32' && process.env.REX_DESK_VERSION) process.chdir(homedir());
  const app = await createApp({ catchUp: true });
  console.log(`Rex Desk: ${app.address}\nMCP: ${app.address}/mcp\n${app.store ? `Keys and history stay in ${app.store.directory}` : 'Locked: sign in from the dashboard.'}`);
  if (new URL(app.address).port === '4317') {
    void removeJevAnywhere({ dataRoot: root }).catch(() => {});
    void repairAutostart(root).catch(() => {});
  }
  let closing = false;
  const shutdown = async () => { if (closing) return; closing = true; life.because('asked to stop'); await app.close(); process.exit(0); };
  process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
  // Auto update: when HEAD moves and no agent works, a fresh server takes over; fast-forward only on a clean branch tracking a remote with no local commits.
  const run = (command, args) => { try { return execFileSync(command, args, { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 120000, stdio: ['ignore', 'pipe', 'ignore'], shell: command === 'npm' }).trim(); } catch { return null; } };
  const pullNewCode = () => {
    if (closing || process.env.REX_NO_AUTO_PULL === '1' || (app.desk?.live?.size || 0) > 0) return;
    if (run('git', ['status', '--porcelain', '--untracked-files=no']) !== '') return;
    if (run('git', ['rev-parse', '--abbrev-ref', '@{u}']) === null || run('git', ['fetch', '--quiet']) === null) return;
    const [ahead, behind] = String(run('git', ['rev-list', '--left-right', '--count', 'HEAD...@{u}']) || '').split(/\s+/).map(Number);
    if (ahead !== 0 || !(behind > 0)) return;
    const before = readCode();
    if (run('git', ['merge', '--ff-only', '--quiet', '@{u}']) === null) return;
    const changed = run('git', ['diff', '--name-only', before, 'HEAD']) || '';
    if (/^package(-lock)?\.json$/m.test(changed)) run('npm', ['install', '--no-audit', '--no-fund']);
  };
  if (startedCode) { const pullTimer = setInterval(pullNewCode, 600000); pullTimer.unref(); setTimeout(pullNewCode, 60000).unref(); }
  setInterval(() => {
    if (closing || !app.restartWanted) return;
    closing = true; life.because('restarting for new code');
    void startReplacement(Number(new URL(app.address).port)).then(() => Promise.race([app.close().catch(() => {}), new Promise(resolve => setTimeout(resolve, 10000))]).finally(() => process.exit(0)), () => { closing = false; });
  }, 1000).unref();
  if (startedCode) setInterval(() => {
    if (closing || readCode() === startedCode || readCode() === '' || (app.desk?.live?.size || 0) > 0) return;
    closing = true;
    // Closing waits at most 10 s: the new server waits up to 60 s for this one to let go. If it could not start, this one keeps running.
    void startReplacement(Number(new URL(app.address).port)).then(() => Promise.race([app.close().catch(() => {}), new Promise(resolve => setTimeout(resolve, 10000))]).finally(() => process.exit(0)), () => { closing = false; });
  }, 20000).unref();
}
