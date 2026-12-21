// "Is this right?": one Needs you card a day for all agents together, 3 to 5 short questions at most, none on days with nothing
// worth asking. A rule is never questioned for being rarely used; only what is unsure is asked.
const CHECKIN_MAX = 5;
export const CHECKIN_HOUR = 9;
const WEIGHT = { merge: 4, conflict: 4, suggestion: 3, teammate: 2, trial: 1 };
const day = (at = new Date()) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
const clip = (text, size) => { const plain = String(text || '').replace(/\s+/g, ' ').trim(); return plain.length > size ? `${plain.slice(0, size - 1)}…` : plain; };

export class MemoryCheckIn {
  constructor(desk) { this.desk = desk; this.store = desk.store; this.linked = desk.linked; }
  // Every open question, ranked: clashes and contradictions first, then suggestions about the person, teammate notes, trial lessons.
  // A trial lesson's eval score (how much it moved task scores) breaks ties, so the ones that matter most come first.
  candidates() {
    const out = [], asked = new Set();
    for (const check of this.store.list('memcheck').filter(item => item.state === 'open')) {
      const note = this.linked.get(check.noteId); if (!note) continue;
      out.push({ key: `check:${check.id}`, check: check.id, noteId: note.id, kind: check.kind || 'merge', question: check.question, text: note.body, at: check.at, ...(Array.isArray(check.choices) && check.choices.length === 2 ? { choices: check.choices } : {}) }); asked.add(note.id);
    }
    for (const note of this.linked.notes()) {
      if (asked.has(note.id) || ['confirmed', 'archived'].includes(note.status)) continue;
      const who = this.who(note);
      if (note.status === 'asked') out.push({ key: `note:${note.id}`, noteId: note.id, kind: 'suggestion', question: `${who} suggests this note about you. Is it right?`, text: note.body, at: note.updatedAt });
      else if (note.status === 'trial') out.push({ key: `note:${note.id}`, noteId: note.id, kind: note.source === 'teammate' ? 'teammate' : 'trial', question: `${who} is trying this lesson${note.source === 'teammate' ? ', from a teammate\'s review' : ''}. Is it right?`, text: note.body, at: note.updatedAt, score: Math.abs(Number(note.evalScore) || 0) });
    }
    return out.sort((left, right) => WEIGHT[right.kind] - WEIGHT[left.kind] || (right.score || 0) - (left.score || 0) || String(right.at).localeCompare(String(left.at)));
  }
  who(note) {
    if (note.layer !== 'agent') return note.by && note.by !== 'Rex Desk' ? note.by : 'An agent';
    return note.scope === 'main' ? 'Rex Agent' : this.store.get('specialist', note.scope)?.name || note.by || 'An agent';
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
      properties[field] = { type: 'string', title: `${item.question}\n"${clip(item.text, 280)}"`, maxLength: 4000, options: [{ label: 'Yes', description: 'It is right; stop asking.' }, { label: 'No', description: 'It is wrong; agents learn the opposite.' }] };
      const note = this.linked.get(item.noteId);
      items.push({ field, key: item.key, noteId: item.noteId, kind: item.kind, question: item.question, text: clip(item.text, 600), name: note?.name || '', who: note ? this.who(note) : '', ...(item.check ? { check: item.check } : {}), ...(item.choices ? { choices: item.choices.map(choice => String(choice || '').slice(0, 4000)) } : {}) });
    });
    const asked = this.desk.beginAsk(runId, { kind: 'question', method: 'desk', title: `Is this right? ${picked.length} thing${picked.length === 1 ? '' : 's'} your agents are unsure about`, message: 'One card a day for all agents. Pick Yes or No, or type what it should say instead. Anything left is asked again another day.', request: { requestedSchema: { type: 'object', properties, required: [] } }, memoryCheck: { items } }, { parked: true });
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
      const close = () => { if (item.check) { const check = this.store.get('memcheck', item.check); if (check) this.store.put('memcheck', check.id, { ...check, state: 'answered', answer: choice, answeredAt: new Date().toISOString() }); } };
      if (choice === 'Yes') { this.linked.setStatus(note.id, 'confirmed', { by: 'person' }); close(); done.push({ note: note.name, answer: 'confirmed' }); continue; }
      if (choice === 'No') {
        this.linked.setStatus(note.id, 'archived', { by: 'person' });
        if (['lesson', 'rule', 'note', 'howto'].includes(note.kind)) {
          const scope = note.layer === 'user' ? '' : note.scope;
          try { this.linked.save({ layer: note.layer, scope, name: `Not so: ${note.name}`.slice(0, 120), body: `The person said this is wrong, so do not follow it: ${note.body}`.slice(0, 4000), kind: 'lesson', source: 'person', status: 'confirmed' }, { by: 'person', why: 'No in the daily check-in' }); } catch { /* the archived note is enough */ }
        }
        close(); done.push({ note: note.name, answer: 'archived' }); continue;
      }
      const text = String(choice).trim();
      if (!text) continue;
      this.linked.save({ ...note, body: text, summary: '', status: 'confirmed', source: note.source === 'vault' ? note.source : 'person' }, { by: 'person', why: 'Fixed in the daily check-in' }); close(); done.push({ note: note.name, answer: 'fixed' });
    }
    return done;
  }
}
