// Usage: node scripts/click-app/click-app.mjs --app <installed program> --out <folder for the result>
import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { EMAIL, MAIL_CODE, startStandIns } from './stand-ins.mjs';
import { record, shoot } from './recorder.mjs';
import { check } from './step.mjs';
import { until } from './wait.mjs';

const { values: given } = parseArgs({ options: { app: { type: 'string' }, out: { type: 'string' }, video: { type: 'boolean' } } });
const system = { win32: 'windows', linux: 'linux', darwin: 'macos' }[process.platform];
const out = path.resolve(given.out), work = path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'click-app');
for (const folder of [out, work]) mkdirSync(folder, { recursive: true });
const note = path.join(work, 'demo-note.txt').replaceAll('\\', '/'), INSIDE = 'This file was opened by the click test.', ANSWER = 'Hello from the stand-in AI.';
writeFileSync(note, `${INSIDE}\n`);

const steps = [], calls = [];
const standIns = await startStandIns({ reply: input => JSON.stringify(input.messages?.at(-1)).includes('please write a note') ? `${ANSWER} I wrote it down in\n\n\`${note}\`` : 'I am on your first job.', seen: (who, route) => calls.push(`${who} ${route}`) });
const recording = record(path.join(work, 'frames'));
let ui;
const see = text => until(`the text "${text}"`, async () => (await ui.text()).toLowerCase().includes(text.toLowerCase()));
async function step(name, text, act) {
  const started = Date.now(), picture = path.join(out, `${String(steps.length + 1).padStart(2, '0')}-${name.toLowerCase().replace(/[^a-z]+/g, '-')}.png`);
  try {
    const { look } = await check({ text, act, windowText: () => ui.text(), shoot: async () => { await ui.front(); shoot(picture); }, read: () => ui.read(picture) });
    steps.push({ name, passed: true, ...(look ? { look } : {}), seconds: Math.round((Date.now() - started) / 1000) }); console.log(`passed  ${name}${look ? ` (${look}: look at it)` : ''}`);
  } catch (error) {
    try { shoot(picture); } catch (problem) { console.log(`no picture: ${problem.message}`); }
    steps.push({ name, passed: false, why: error.message }); console.log(`FAILED  ${name}: ${error.message}`); throw error;
  }
}
let failed = '';
try {
  await step('Open the installed app', 'Sign in to Rex Desk', async () => { ui = await (await import(system === 'linux' ? './linux.mjs' : './native.mjs')).open({ app: given.app, work, env: { ...process.env, REX_DESK_API: standIns.accountUrl } }); });
  await step('Sign in with a demo account', 'What should I call you?', async () => { await ui.type('Email', EMAIL); await ui.click('Continue'); await ui.type('6-digit code', MAIL_CODE, { goesOn: true }); });
  // The account row is at the very bottom of the window, so a window that is cut off fails here.
  await step('Finish the first visit', 'Demo Person', async () => {
    await ui.type('Your name', 'Demo Person'); await ui.click('Continue'); await ui.type('Password for this computer', 'demo-password-1'); await ui.click('Continue');
    await see('Your desk is ready'); await ui.click('Come in');
    // The welcome: a kind of work, a first job, and the free AI on this computer, which here is the stand-in. Then the tour.
    await ui.click('Marketing'); await ui.click('Plan a month of content'); await ui.click('I have none yet'); await ui.click('Skip');
    await until('the welcome to close', async () => !(await ui.text()).includes('This is me'));
  });
  await step('Open the chat and send a message', ANSWER, async () => { await ui.type('Message', 'Hello, please write a note'); await ui.click('Send'); });
  await step('Open a file', INSIDE, async () => { await ui.clickInText(note); });
  await step('Change a setting', 'Agents call you by this name.', async () => {
    await ui.click('Close all files'); await ui.click('Your account and settings'); await ui.click('Settings'); await ui.type('Your name', 'Demo Two');
    await ui.click('Voice and control'); await until('the other tab', async () => !(await ui.text()).includes('Agents call you by this name.')); await ui.click('General'); await until('the new name to be kept', () => ui.holds('Your name', 'Demo Two'), 15);
  });
} catch (error) { failed = error.message; }
recording.stop();
if (failed || given.video) { try { recording.video(path.join(out, 'video.webm')); } catch (error) { console.log(`no video: ${error.message}`); } if (ui) { try { writeFileSync(path.join(out, 'screen.txt'), await ui.text()); } catch {} } }
writeFileSync(path.join(out, 'result.json'), JSON.stringify({ system, passed: !failed, clicked: true, steps, calls: [...new Set(calls)] }, null, 2));
await ui?.close().catch(() => {}); standIns.close();
process.exit(failed ? 1 : 0);
