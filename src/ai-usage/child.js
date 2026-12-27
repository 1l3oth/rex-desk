import { Counter, damaged } from './count.js';
import { logFiles } from './files.js';
import { PriceBook } from './prices.js';

// Counts in a process of its own at low priority, so a chat never waits for it. It ends when it is done, or when Rex Desk ends.
const HAND_ON_MS = 180000;
// Pauses four times as long as the disk was reading: one that is busy with something else is left alone. Collected, because a timer of a few milliseconds takes far longer.
let owed = 0;
const rest = async ms => { owed += ms * 4; if (owed < 200) return; const pause = Math.min(10000, owed); owed = 0; await new Promise(done => setTimeout(done, pause)); };
let answered = () => {};
const hand = message => new Promise(done => { answered = done; process.send(message); });

process.on('disconnect', () => process.exit(0));
process.on('message', message => {
  if (message.taken) { answered(message.taken); return; }
  void count(message).catch(error => { process.exitCode = 1; if (damaged(error)) process.send({ damaged: true }, () => process.exit(1)); else process.exit(1); });
});
async function count({ file, roots, notes, prices, who }) {
  const counter = new Counter(file, { book: new PriceBook(prices), who, notes, rest });
  const began = Date.now(), files = await logFiles(roots), size = files.reduce((sum, item) => sum + item.size, 0); let at = Date.now();
  const handOn = async last => {
    if (!last && Date.now() - at < HAND_ON_MS) return;
    for (let days = counter.changed(); days.length; days = counter.changed()) {
      const taken = await hand({ days, last, left: last ? 0 : Math.max(0, size - counter.bytes()) }); taken.forEach(day => counter.sent(day));
      if (!last || !taken.length) break;
    }
    at = Date.now();
  };
  const { problems } = await counter.pass(files, () => handOn(false), began);
  await handOn(true); counter.close();
  process.send({ done: { files: files.length, bytes: size, problems } }, () => process.exit(0));
}
