// The one read on its own, nothing else running: the visible messages of a chat that has none.
import { DatabaseSync } from 'node:sqlite';
import { performance } from 'node:perf_hooks';
const db = new DatabaseSync(`${process.argv[2]}/desk.sqlite`); db.exec('PRAGMA cache_size=-65536');
const at = performance.now(), rows = db.prepare('SELECT * FROM events WHERE run_id=? AND sequence>? AND visible=1 ORDER BY sequence DESC LIMIT ?').all('chat-2', 0, 100).length;
console.log('PROBE', JSON.stringify({ ms: Math.round(performance.now() - at), rows, hidden: db.prepare("SELECT count(*) AS n FROM events WHERE run_id='chat-2'").get().n }));
