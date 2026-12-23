// "Is this right?": one Needs you card a day for all agents together, 3 to 5 short questions at most, none on days with nothing
// worth asking. A rule is never questioned for being rarely used; only what is unsure is asked.
import path from 'node:path';
import { logElsewhere } from './db-tidy.js';
import { covers, differing, openDisputes, settle } from './memory-clash.js';
import { nextSize } from './vault-copies.js';

const ANSWER_MAX = 40000;
export const CHECKIN_MAX = 5, CHECKIN_HOUR = 9;
const WEIGHT = { merge: 4, conflict: 4, suggestion: 3, teammate: 2, trial: 1 };
const day = (at = new Date()) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
const pause = ms => new Promise(resolve => { setTimeout(resolve, ms); });
const clip = (text, size) => { const plain = String(text || '').replace(/\s+/g, ' ').trim(); return plain.length > size ? `${plain.slice(0, size - 1)}…` : plain; };

// What the card shows, and the whole text Rewrite starts from when that is cut.
const whole = body => { const text = clip(body, 600); return text === body ? { text } : { text, full: body }; };
// Worth the person's time: two computers disagree about them and the note still says both. Other kinds of check are asked as they are.
const worthAsking = (check, note) => Boolean(note) && (check.choices?.length !== 2 || openDisputes(note, check.choices).length > 0);
// A confirmed note joined by an earlier version was marked as waiting for an OK, though no agent suggested anything.
const suggested = note => note.status === 'asked' && note.layer === 'user' && !(note.by === 'merge' && ['vault', 'person', 'migration'].includes(note.source));
const cardTitle = count => `Is this right? ${count} thing${count === 1 ? '' : 's'} your agents are unsure about`;

export class MemoryCheckIn {
  constructor(desk, { wait = 25 } = {}) { this.desk = desk; this.store = desk.store; this.linked = desk.linked; this.wait = wait; this.job = null; }
  // Every open question, ranked: clashes and contradictions first, then suggestions about the person, teammate notes, trial lessons.
  // A trial lesson's eval score (how much it moved task scores) breaks ties, so the ones that matter most come first.
  candidates() {
    const out = [], asked = new Set();
    for (const check of this.store.list('memcheck').filter(item => item.state === 'open')) {
      const note = this.linked.get(check.noteId); if (asked.has(check.noteId) || !worthAsking(check, note)) continue;
      out.push({ key: `check:${check.id}`, check: check.id, noteId: note.id, kind: check.kind || 'merge', question: check.question, text: note.body, at: check.at, ...(Array.isArray(check.choices) && check.choices.length === 2 ? { choices: check.choices, nodes: check.nodes } : {}) }); asked.add(note.id);
    }
    for (const note of this.linked.notes()) {
      if (asked.has(note.id) || ['confirmed', 'archived'].includes(note.status)) continue;
      const who = this.who(note);
      if (suggested(note)) out.push({ key: `note:${note.id}`, noteId: note.id, kind: 'suggestion', question: `${who} suggests this note about you. Is it right?`, text: note.body, at: note.updatedAt });
      else if (note.status === 'trial') out.push({ key: `note:${note.id}`, noteId: note.id, kind: note.source === 'teammate' ? 'teammate' : 'trial', question: `${who} is trying this lesson${note.source === 'teammate' ? ', from a teammate\'s review' : ''}. Is it right?`, text: note.body, at: note.updatedAt, score: Math.abs(Number(note.evalScore) || 0) });
    }
    return out.sort((left, right) => WEIGHT[right.kind] - WEIGHT[left.kind] || (right.score || 0) - (left.score || 0) || String(right.at).localeCompare(String(left.at)));
  }
  who(note) {
    if (note.layer !== 'agent') return note.by && note.by !== 'Rex Desk' ? note.by : 'An agent';
    return note.scope === 'main' ? 'Rex Agent' : this.store.get('specialist', note.scope)?.name || note.by || 'An agent';
  }
  // The computer behind each side, by name. Left out when it says nothing: an older question, or both from one computer.
  savedOn(nodes) {
    if (nodes?.length !== 2 || !nodes.every(Boolean) || nodes[0] === nodes[1]) return {};
    const { peers } = this.desk, known = node => node === peers.self.id || peers.byNode(node)?.name || peers.cloudSeen?.get(node)?.name;
    return { from: nodes.map(node => (known(node) ? peers.deviceName(node) : '')) };
  }
  // Puts up today's card when there is something worth asking and no card is already waiting. Returns its id, or '' when none.
  daily({ at = new Date() } = {}) {
    const today = day(at), mark = this.store.get('meta', 'memory-checkin') || {};
    if (mark.day === today) return '';
    if (this.store.list('interaction').some(item => item.memoryCheck && item.state === 'pending')) return '';
    const picked = this.candidates().slice(0, CHECKIN_MAX); if (!picked.length) return '';
    const runId = this.homeRun(); if (!runId) return '';
    const properties = {}, items = [];
    picked.forEach((item, index) => {
      const field = `q${index + 1}`;
      properties[field] = { type: 'string', title: `${item.question}\n"${clip(item.text, 280)}"`, maxLength: ANSWER_MAX, options: [{ label: 'Yes', description: 'It is right; stop asking.' }, { label: 'No', description: 'It is wrong; agents learn the opposite.' }] };
      const note = this.linked.get(item.noteId);
      items.push({ field, key: item.key, noteId: item.noteId, kind: item.kind, question: item.question, ...whole(item.text), name: note?.name || '', who: note ? this.who(note) : '', ...(item.check ? { check: item.check } : {}), ...(item.choices ? { choices: item.choices.map(choice => String(choice || '')), differ: differing(note, item.choices), ...this.savedOn(item.nodes) } : {}) });
    });
    const asked = this.desk.beginAsk(runId, { kind: 'question', method: 'desk', title: cardTitle(picked.length), message: 'One card a day for all agents. Pick Yes or No, or type what it should say instead. Anything left is asked again another day.', request: { requestedSchema: { type: 'object', properties, required: [] } }, memoryCheck: { items } }, { parked: true });
    this.store.put('meta', 'memory-checkin', { id: 'memory-checkin', day: today, at: at.toISOString(), interaction: asked.id, count: picked.length });
    return asked.id;
  }
  homeRun() {
    const main = this.store.get('specialist', 'main')?.runId;
    if (main && this.store.get('run', main)) return main;
    return this.store.list('run').filter(run => run.role === 'coordinator' && run.main && !run.roomAgent).sort((left, right) => String(right.createdAt).localeCompare(String(left.createdAt)))[0]?.id || '';
  }
  // Yes confirms and stops asking; typed text replaces the note; No archives the note and keeps the opposite as a lesson.
  answered(interaction, answer) {
    const content = answer.action === 'accept' ? answer.content || {} : {}, done = [];
    for (const item of interaction.memoryCheck?.items || []) {
      const choice = content[item.field], note = this.linked.get(item.noteId);
      if (!choice || !note) continue;
      const check = item.check && this.store.get('memcheck', item.check), sides = check?.choices || item.choices || [], disagreed = openDisputes(note, sides);
      // An earlier version asked about one disagreement more than once: the answer closes those too, but not another one on the same note.
      const same = check ? this.store.list('memcheck').filter(other => other.id === check.id || (disagreed.length && other.state === 'open' && other.noteId === note.id && other.choices?.length === 2 && covers(disagreed, openDisputes(note, other.choices)))) : [];
      const close = () => { for (const one of same) this.store.put('memcheck', one.id, { ...one, state: 'answered', answer: choice, answeredAt: new Date().toISOString() }); };
      if (choice === 'Yes') { this.linked.setStatus(note.id, 'confirmed', { by: 'person' }); close(); done.push({ note: note.name, answer: 'confirmed' }); continue; }
      if (choice === 'No') {
        this.linked.setStatus(note.id, 'archived', { by: 'person' });
        if (['lesson', 'rule', 'note', 'howto'].includes(note.kind)) {
          const scope = note.layer === 'user' ? '' : note.scope;
          try { this.linked.save({ layer: note.layer, scope, name: `Not so: ${note.name}`.slice(0, 120), body: `The person said this is wrong, so do not follow it: ${note.body}`.slice(0, 4000), kind: 'lesson', source: 'person', status: 'confirmed' }, { by: 'person', why: 'No in the daily check-in' }); } catch { /* the archived note is enough */ }
        }
        close(); done.push({ note: note.name, answer: 'archived' }); continue;
      }
      // An answer from an earlier version's card holds only a side's first 4,000 characters. When both sides start the same, nobody can tell which was meant: asked again.
      const meant = sides.length === 2 ? [0, 1].filter(side => [item.choices?.[side], sides[side], String(sides[side]).slice(0, 4000)].includes(choice)) : [];
      if (meant.length > 1) continue;
      const text = (meant.length ? settle(note, sides, meant[0]) : String(choice)).trim();
      if (!text) continue;
      this.linked.save({ ...note, body: text, summary: '', status: 'confirmed', source: note.source === 'vault' ? note.source : 'person' }, { by: 'person', why: 'Fixed in the daily check-in', long: true }); close(); done.push({ note: note.name, answer: 'fixed' });
    }
    return done;
  }
  // Earlier versions asked about every join. Once, those questions are closed, and a waiting card loses them. No note is changed.
  tidy() {
    if (this.store.get('meta', 'memory-checks-tidied')) return null;
    return this.job ??= (async () => {
      this.tidyCard();
      const work = () => this.closeNeedless();
      const closed = await (this.store.mover ? work() : logElsewhere(this.store.db, path.join(this.store.directory, 'desk.sqlite'), work));
      if (closed !== null) this.store.put('meta', 'memory-checks-tidied', { id: 'memory-checks-tidied', at: new Date().toISOString(), closed });
      return closed;
    })().finally(() => { this.job = null; });
  }
  tidyCard() {
    for (const card of this.store.list('interaction').filter(item => item.memoryCheck && item.state === 'pending')) {
      const seen = new Set(), items = [];
      for (const item of card.memoryCheck.items || []) {
        const note = this.linked.get(item.noteId), check = item.check && this.store.get('memcheck', item.check);
        if (item.check ? !check || seen.has(item.noteId) || !worthAsking(check, note) : !note || (item.kind === 'suggestion' && !suggested(note))) continue;
        seen.add(item.noteId); items.push({ ...item, ...(check?.choices ? { choices: check.choices, differ: differing(note, check.choices) } : {}), ...whole(note.body) });
      }
      if (JSON.stringify(items) === JSON.stringify(card.memoryCheck.items)) continue;
      const asked = card.request?.requestedSchema || {}, properties = Object.fromEntries(items.map(item => [item.field, { ...asked.properties?.[item.field], maxLength: ANSWER_MAX }]));
      this.store.put('interaction', card.id, items.length ? { ...card, title: cardTitle(items.length), memoryCheck: { ...card.memoryCheck, items }, request: { ...card.request, requestedSchema: { ...asked, properties } } } : { ...card, state: 'expired' });
    }
  }
  // Small reads and writes sized by how long the last one took, so the app keeps answering on a slow disk. Null when the desk closed first.
  async closeNeedless() {
    let closed = 0, size = 5;
    for await (const rows of this.desk.vaultCopies.pages('memcheck')) for (let at = 0; at < rows.length;) {
      if (this.desk.closed) return null;
      const began = performance.now(), part = rows.slice(at, at + size); at += part.length;
      // Read again: it may have been answered since the page was read. One whose note has not reached this computer yet, or made by this version (its joined note may still be on the way), is left alone.
      const needless = part.filter(row => JSON.parse(row.value).state === 'open').map(row => this.store.get('memcheck', row.id)).filter(check => check?.state === 'open' && !check.sure && this.store.get('memnote', check.noteId) && !worthAsking(check, this.linked.get(check.noteId)));
      if (needless.length) this.store.putMany(needless.map(check => ({ kind: 'memcheck', id: check.id, value: { ...check, state: 'closed', closedAt: new Date().toISOString() } })));
      closed += needless.length; size = Math.min(20, nextSize(size, performance.now() - began)); await pause(this.wait);
    }
    return this.desk.closed ? null : closed;
  }
}
