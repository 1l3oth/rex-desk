import { closeSync, fsyncSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const OPEN_MS = 14 * 86400000, NOT_BEGUN = Number.MAX_SAFE_INTEGER, MAX_PHONES = 100;
const HOW = ['out', 'came', 'yes'];

// On the disk in full before it takes the place of the file: a power cut leaves the old one or the new one, never half of one.
function replace(file, text) {
  const fd = openSync(`${file}.tmp`, 'w', 0o600); try { writeFileSync(fd, text); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(`${file}.tmp`, file);
}

// Where phones were in use, every phone still comes in for 14 days: somebody away from home with only a phone cannot say yes there.
function firstList(store) {
  const before = store.fresh ? null : store.get('phone-relay', 'main');
  return {
    until: before?.enabled && !before.askCode ? NOT_BEGUN : 0,
    phones: (before?.devices || []).filter(item => item.key && item.account).map(({ key, ref, name, account, at }) => ({ key, ref, name, account, at, how: 'came' })), ending: [],
  };
}

// The phones this computer knows: how is yes (pressed here), came (let in during the 14 days, or allowed with a code before, on any computer)
// or out (told no, or signed out). ending: the sign-ins of phones that are out, until the account's server ended them.
// A file of this computer, not a record: records come back on the other computers, where this yes must not count.
export class PhoneList {
  constructor(store) {
    this.store = store; this.file = store.directory ? path.join(store.directory, 'phones.json') : ''; this.copy = this.file && `${this.file}.copy`; this.first = firstList(store); this.read();
  }
  // The end of the 14 days is also kept in the desk's database, under this computer's own id: a list that is lost or changed never starts them again.
  lastDay() { const kept = this.store.get('phone-door', this.store.nodeId); return kept ? Number(kept.until) || 0 : null; }
  keepLastDay(until) { try { this.store.put('phone-door', this.store.nodeId, { until }); } catch { /* a full disk: the list has it */ } }
  read() {
    if (this.list) return this.list;
    let text = '';
    // Held by another program: nobody is on the list until it can be read, and nothing is written over it.
    if (this.file) try { text = readFileSync(this.file, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') return { until: 0, phones: [], ending: [] }; }
    const lastDay = this.lastDay(), saved = this.parse(text) || this.second();
    if (saved) this.list = { ...saved, until: Math.min(saved.until, lastDay ?? saved.until) };
    else {
      this.list = lastDay === null && !text ? this.first : { until: lastDay ?? 0, phones: [], ending: [] };
      try { this.write(this.list); } catch { /* kept in memory, written with the next change */ }
    }
    if (lastDay === null) this.keepLastDay(this.list.until);
    return this.list;
  }
  parse(text) {
    try {
      const saved = JSON.parse(text);
      return { until: Number(saved.until) || 0, phones: saved.phones.filter(item => item?.key && item.account && HOW.includes(item.how)), ending: (saved.ending || []).filter(item => item?.signin && item.account) };
    } catch { return null; }
  }
  second() { try { return this.parse(readFileSync(this.copy, 'utf8')); } catch { return null; } }
  write(list) {
    if (!this.file) return;
    const text = JSON.stringify(list); replace(this.file, text);
    // An older second copy could let a phone back in that was signed out since: rather none.
    try { replace(this.copy, text); } catch { try { rmSync(this.copy, { force: true }); } catch { /* in use: the next write replaces it */ } }
  }
  // A yes counts once it is written. Everything else counts at once, so a phone that was signed out is out also on a full disk.
  save(change, { yes = false } = {}) {
    const next = { ...this.read(), ...change };
    if (this.file && !this.list) throw new Error('The list of phones is in use by another program.');
    if ('until' in change) this.keepLastDay(next.until);
    if (yes) this.write(next);
    this.list = next; if (!yes) this.write(next);
  }
  // Another program holds the file, so nobody can tell yet which phones are in.
  get held() { this.read(); return !this.list; }
  get until() { return Math.min(this.read().until, Date.now() + OPEN_MS); }
  open() { return Date.now() < this.until; }
  // The 14 days begin when the line to our server is up: with a clock that is years off it does not come up.
  begin() { if (this.read().until > Date.now() + OPEN_MS) this.keep({ until: Date.now() + OPEN_MS }); }
  phones() { return this.read().phones; }
  find(key, account) { return this.phones().find(item => item.key === key && item.account === account); }
  ending() { return this.read().ending; }
  // Which sign-in a phone came with. One that is out takes the first it shows: that one has to end.
  note(phone, { signin }) {
    phone.signin = signin; const ending = this.ending();
    this.keep(phone.how === 'out' ? { ending: [...ending, { signin, account: phone.account }] } : {});
  }
  ended({ signin, account }) {
    for (const phone of this.phones()) if (phone.how === 'out' && phone.signin === signin && phone.account === account) phone.ended = true;
    this.keep({ ending: this.ending().filter(item => item.signin !== signin) });
  }
  // Counts at once, and is written now or with the next change.
  keep(change) { try { this.save(change); } catch { /* the list in memory has it */ } }
  put(phone, more = {}) {
    const phones = [...this.phones().filter(item => item.ref !== phone.ref && !(item.key === phone.key && item.account === phone.account)), phone];
    for (const how of HOW) while (phones.length > MAX_PHONES && phones.some(item => item.how === how)) phones.splice(phones.findIndex(item => item.how === how), 1);
    // A no adds its sign-in to those that must end, next to earlier ones; only a yes to the same sign-in takes it back.
    const { how, signin, account } = phone, others = how === 'came' ? this.ending() : this.ending().filter(item => item.signin !== signin);
    this.save({ phones, ending: how === 'out' && signin ? [...others, { signin, account }] : others, ...more }, { yes: how === 'yes' });
  }
}
