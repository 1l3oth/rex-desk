import { now } from './store.js';
import { messagesFrom, placeIn } from './shown-rows.js';

export class ChatSplits {
  constructor(desk) { this.desk = desk; this.store = desk.store; }
  get self() { return this.desk.peers.self.id; }
  // Checked every minute: the event_unsent_kind index holds kind and time, so this never reads message text (on a big
  // database that read took up to 17 s each minute). side() reads the text of the last message only.
  ownUnshared(agent) {
    const index = this.store.hasIndex?.('event_unsent_kind') ? 'INDEXED BY event_unsent_kind' : '';
    return this.store.db.prepare(`SELECT sequence, kind, created_at FROM events ${index} WHERE run_id=? AND pushed IS NULL AND visible=1 AND uid LIKE ? || '.%' ORDER BY sequence`)
      .all(agent.runId, this.self);
  }
  side(rows, node) {
    const said = rows.filter(row => ['human-message', 'agent-text'].includes(row.kind));
    const last = said.at(-1), value = last && last.value === undefined ? this.store.db.prepare('SELECT value FROM events WHERE sequence=?').get(last.sequence)?.value : last?.value;
    let text = ''; try { text = String(JSON.parse(value || '{}').text || '').replace(/\s+/g, ' ').slice(0, 160); } catch { text = ''; }
    return { node, name: this.desk.peers.deviceName(node), messages: said.length, lastAt: last?.created_at || '', lastText: text };
  }
  detect() {
    const opened = [];
    if (!this.store.cloud?.ready) return opened;
    for (const agent of this.store.list('specialist')) {
      if (agent.kind === 'main' || agent.id === 'main' || !agent.runId || !agent.node || agent.noCloud) continue;
      const answered = this.store.get('chatsplit', agent.id);
      const split = answered?.open ? answered : null;
      if (answered && !split && agent.node === this.self) continue;
      if (agent.node === this.self) {
        if (split?.open && !split.sides?.some(item => item.node === this.self)) {
          const ready = this.store.shown.ready(agent.runId), rows = this.store.db.prepare(`SELECT e.kind, e.value, e.created_at FROM ${messagesFrom(ready)} AND e.uid LIKE ? || '.%' ORDER BY ${placeIn(ready)}`).all(agent.runId, this.self);
          this.store.put('chatsplit', agent.id, { ...split, sides: [...split.sides, this.side(rows, this.self)] });
        }
        continue;
      }
      const mine = this.ownUnshared(agent).filter(row => !answered || answered.open || row.created_at > (answered.pickedAt || answered.at || ''));
      if (!mine.some(row => row.kind === 'human-message')) continue;
      if (split?.sides?.some(item => item.node === this.self)) continue;
      const sides = [...(split?.sides || []), this.side(mine, this.self)];
      this.store.put('chatsplit', agent.id, { id: agent.id, agentId: agent.id, runId: agent.runId, open: true, sides, at: split?.at || now() });
      opened.push(agent.id);
    }
    return opened;
  }
  pick(agentId, node) {
    const split = this.store.get('chatsplit', agentId), agent = this.store.get('specialist', agentId);
    if (!split?.open || !agent) throw new Error('This agent has only one chat.');
    if (!split.sides.some(item => item.node === node)) throw new Error('Pick one of the chats shown.');
    this.store.put('chatsplit', agentId, { ...split, open: false, kept: node, pickedAt: now() });
    if (agent.node !== node) this.store.put('specialist', agentId, { ...agent, node, movedAt: now(), movedFrom: agent.node });
    this.settle(agentId);
    return this.store.get('chatsplit', agentId);
  }
  settle(agentId) {
    const split = this.store.get('chatsplit', agentId), agent = this.store.get('specialist', agentId);
    if (!split || split.open || !agent || (split.settled || []).includes(this.self)) return false;
    const runId = split.runId || agent.runId, archive = `${runId}~${this.self.slice(0, 8)}`;
    this.store.transaction(() => {
      const keepMine = split.kept === this.self;
      const rows = this.store.db.prepare('SELECT * FROM events WHERE run_id=?').all(runId)
        .filter(row => keepMine ? !String(row.uid || '').startsWith(`${this.self}.`) : String(row.uid || '').startsWith(`${this.self}.`));
      const copy = this.store.db.prepare('INSERT OR IGNORE INTO events(run_id,kind,visible,value,created_at,uid) VALUES(?,?,?,?,?,?)');
      const remove = this.store.db.prepare('DELETE FROM events WHERE sequence=?');
      for (const row of rows) { copy.run(archive, row.kind, row.visible, row.value, row.created_at, `${row.uid}~archived`); remove.run(row.sequence); }
      for (const row of rows) if (row.uid) this.store.cloud?.removeChatEvent?.(row.uid, runId);
    });
    this.store.put('chatsplit', agentId, { ...this.store.get('chatsplit', agentId), settled: [...(split.settled || []), this.self] });
    this.store.emit('change', { kind: 'event', runId });
    return true;
  }
  settleAll() { for (const split of this.store.list('chatsplit')) if (!split.open) this.settle(split.agentId || split.id); }
  open() { return this.store.list('chatsplit').filter(split => split.open); }
}
