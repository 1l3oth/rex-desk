import { now } from './store.js';

export class ChatSplits {
  constructor(desk) { this.desk = desk; this.store = desk.store; }
  get self() { return this.desk.peers.self.id; }
  // What has to be read to know if this agent's chat went two ways: '' for nothing.
  toRead(agent) {
    if (!agent || agent.kind === 'main' || agent.id === 'main' || !agent.runId || !agent.node || agent.noCloud) return '';
    const answered = this.store.get('chatsplit', agent.id);
    if (answered?.open && answered.sides?.some(item => item.node === this.self)) return '';
    return agent.node === this.self ? answered?.open ? 'whole' : '' : 'unshared';
  }
  side(rows, node) {
    const said = rows.filter(row => ['human-message', 'agent-text'].includes(row.kind));
    const last = said.at(-1), value = last && this.store.db.prepare('SELECT value FROM events WHERE sequence=?').get(last.sequence)?.value;
    let text = ''; try { text = String(JSON.parse(value || '{}').text || '').replace(/\s+/g, ' ').slice(0, 160); } catch { text = ''; }
    return { node, name: this.desk.peers.deviceName(node), messages: said.length, lastAt: last?.created_at || '', lastText: text };
  }
  detect() { return this.looking ||= this.look().finally(() => { this.looking = null; }); }
  // Every minute, for each agent: read by the worker, on a big database this took up to 28 s.
  async look() {
    const opened = [];
    if (!this.store.cloud?.ready) return opened;
    for (const { id } of this.store.list('specialist')) {
      const before = this.store.get('specialist', id), what = this.toRead(before); if (!what) continue;
      const rows = await this.store.chats.own(before.runId, this.self, what === 'whole');
      if (this.store.closed) return opened;
      if (!rows) continue; // The reader gave no answer; the next minute asks again.
      // The chat can be picked, moved or start again while it is read.
      const agent = this.store.get('specialist', id); if (this.toRead(agent) !== what || agent.runId !== before.runId) continue;
      const answered = this.store.get('chatsplit', id), split = answered?.open ? answered : null;
      if (what === 'whole') { this.store.put('chatsplit', id, { ...split, sides: [...split.sides, this.side(rows, this.self)] }); continue; }
      const mine = rows.filter(row => !answered || answered.open || row.created_at > (answered.pickedAt || answered.at || ''));
      if (!mine.some(row => row.kind === 'human-message')) continue;
      this.store.put('chatsplit', id, { id, agentId: id, runId: agent.runId, open: true, sides: [...(split?.sides || []), this.side(mine, this.self)], at: split?.at || now() });
      opened.push(id);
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
