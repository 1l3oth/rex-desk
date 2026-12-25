import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const OPEN_MS = 14 * 86400000, MAX_PHONES = 100;
const HOW = ['out', 'came', 'yes'];

// Where phones were in use, every phone still comes in for 14 days: somebody away from home with only a phone cannot say yes there.
function firstList(store) {
  const before = store.fresh ? null : store.get('phone-relay', 'main');
  return {
    until: before?.enabled && !before.askCode ? Date.now() + OPEN_MS : 0,
    phones: (before?.devices || []).filter(item => item.key && item.account).map(({ key, ref, name, account, at }) => ({ key, ref, name, account, at, how: 'yes' })),
  };
}

// The phones this computer knows: how is yes (pressed here), came (let in during the 14 days) or out (told no, or signed out).
// A file of this computer, not a record: records come back on the other computers, where this yes must not count.
export class PhoneList {
  constructor(store) { this.file = store.directory ? path.join(store.directory, 'phones.json') : ''; this.first = firstList(store); this.read(); }
  read() {
    if (this.list) return this.list;
    let text = '';
    // Held by another program: nobody is on the list until it can be read, and nothing is written over it.
    if (this.file) try { text = readFileSync(this.file, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') return { until: 0, phones: [] }; }
    if (!text) { this.list = this.first; try { this.write(this.list); } catch { /* kept in memory, written with the next change */ } return this.list; }
    try {
      const saved = JSON.parse(text);
      this.list = { until: Number(saved.until) || 0, phones: saved.phones.filter(item => item?.key && item.account && HOW.includes(item.how)) };
    } catch { this.list = { until: 0, phones: [] }; }
    return this.list;
  }
  write(list) { if (!this.file) return; writeFileSync(`${this.file}.tmp`, JSON.stringify(list), { mode: 0o600 }); renameSync(`${this.file}.tmp`, this.file); }
  // A yes counts once it is written. Everything else counts at once, so a phone that was signed out is out also on a full disk.
  save(change, { yes = false } = {}) {
    const next = { ...this.read(), ...change };
    if (this.file && !this.list) throw new Error('The list of phones is in use by another program.');
    if (yes) this.write(next);
    this.list = next; if (!yes) this.write(next);
  }
  get until() { return this.read().until; }
  open() { return Date.now() < this.until; }
  phones() { return this.read().phones; }
  find(key, account) { return this.phones().find(item => item.key === key && item.account === account); }
  // Which sign-in it came with, and whether that one was ended: counts at once, and is written now or with the next change.
  note(phone, more) { Object.assign(phone, more); try { this.write(this.read()); } catch { /* the list in memory has it */ } }
  put(phone, more = {}) {
    const phones = [...this.phones().filter(item => item.ref !== phone.ref && !(item.key === phone.key && item.account === phone.account)), phone];
    for (const how of HOW) while (phones.length > MAX_PHONES && phones.some(item => item.how === how)) phones.splice(phones.findIndex(item => item.how === how), 1);
    this.save({ phones, ...more }, { yes: phone.how === 'yes' });
  }
}
