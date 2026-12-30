import { readFileSync, renameSync, writeFileSync } from 'node:fs';

// The features the account server allows this desk, kept in a file so a start offline uses the last answer. Nothing waits on it.
export class FeatureFlags {
  constructor({ file, fetchFlags, tokenOf = () => '', everyMs = 15 * 60000, checkMs = 15000 }) {
    Object.assign(this, { file, fetchFlags, tokenOf, everyMs, checkMs });
    this.saved = { flags: {}, plan: null, at: '' };
    try { const read = JSON.parse(readFileSync(file, 'utf8')); if (read && typeof read.flags === 'object') this.saved = read; } catch { /* first start, or a broken file: no flags yet */ }
    this.listeners = new Set(); this.triedAt = 0; this.lastToken = null; this.heardFor = null; this.running = null;
  }
  values() { return { ...this.saved.flags }; }
  // A feature the server never named stays on, so a new install offline hides nothing.
  on(key) { return this.saved.flags[key] !== false; }
  // Named as on by the server itself, since this start and for the account that is signed in now. The file does not count.
  confirmed(key) { return this.heardFor === (this.tokenOf() || '') && this.saved.flags[key] === true; }
  onChange(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  refresh() {
    return this.running ||= (async () => {
      this.triedAt = Date.now(); this.lastToken = this.tokenOf() || '';
      try {
        const answer = await this.fetchFlags(this.lastToken);
        if (!answer || typeof answer.flags !== 'object') return;
        const flags = Object.fromEntries(Object.entries(answer.flags).map(([key, value]) => [key, Boolean(value)]));
        const changed = JSON.stringify(flags) !== JSON.stringify(this.saved.flags);
        this.saved = { flags, plan: answer.plan || null, at: answer.at || new Date().toISOString() }; this.heardFor = this.lastToken;
        writeFileSync(`${this.file}.tmp`, JSON.stringify(this.saved), { mode: 0o600 }); renameSync(`${this.file}.tmp`, this.file);
        if (changed) for (const listener of this.listeners) try { listener(this.values()); } catch { /* a listener's own problem */ }
      } catch { /* offline or the server refused: keep the last answer */ }
    })().finally(() => { this.running = null; });
  }
  // Asks again after a sign-in or sign-out, and every everyMs.
  start() {
    void this.refresh();
    this.timer = setInterval(() => { if ((this.tokenOf() || '') !== this.lastToken || Date.now() - this.triedAt >= this.everyMs) void this.refresh(); }, this.checkMs);
    this.timer.unref?.();
    return this;
  }
  // A window was opened or loaded again. At most once a minute, and only while it asks at all.
  look(leastMs = 60000) { if (this.timer && Date.now() - this.triedAt >= leastMs) void this.refresh(); }
  stop() { clearInterval(this.timer); this.timer = null; }
}
