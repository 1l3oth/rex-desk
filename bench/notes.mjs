// Adds what a desk with thousands of copied notes holds: notes and their earlier versions (about 1 GB).
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync(process.argv[2] + '/desk.sqlite'), put = db.prepare('INSERT OR REPLACE INTO records(kind,id,value) VALUES(?,?,?)');
let seed = 11; const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const filler = n => { let text = ''; while (text.length < n) text += random().toString(36).slice(2) + ' '; return text.slice(0, n); };
for (let part = 0; part < 40; part++) {
  db.exec('BEGIN');
  for (let i = 0; i < 1000; i++) {
    const n = part * 1000 + i, id = `project:x:note-${n}`;
    put.run('memnote', id, JSON.stringify({ id, name: `Note ${n}`, layer: 'project', scope: 'x', source: 'vault', body: filler(5000), version: 'v1', _v: `v${n}` }));
    for (let v = 0; v < 4; v++) put.run('memversion', `${id}|${v}`, JSON.stringify({ id: `${id}|${v}`, noteId: id, by: 'vault-copy', body: filler(5000), replacedAt: new Date(1.79e12 + v).toISOString() }));
  }
  db.exec('COMMIT');
}
db.close(); console.log('notes added');
