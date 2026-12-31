import { useRef, useState } from 'react';
import { api } from '../../lib/api';
import { answerNow, answerWithFeedback } from '../../lib/answer';
import { dropAskDraft, isNumber, optionsOf, useAskForm } from '../../lib/ask-form';
import { changedPart } from '../../lib/desk-line';
import { useHeld } from '../../lib/held';
import { t } from '../../lib/i18n';
import { answerShape, askOutcome, inboxEntries, type Entry } from '../../lib/inbox';
import { dropNotes, loadNotes, rewriteStart, saveNotes } from '../../lib/memory-check';
import { spokenText, type MemoryCheckItem } from '../../lib/chat';
import type { Interaction, Snapshot } from '../../lib/task-types';
import { Composer, leftIn, putBack, seedFiles, type BoxHandle } from '../chat/composer';
import { DecisionCard } from '../chat/decision';
import { answerComputer, answerPhone, digits, phoneLine } from '../../lib/phones';
import { dayTime, inWords, near, signing } from '../../lib/signing';
import { useDesk } from './bits';
import { OutsideQuestion, WaitsThereCard } from './desk-outside';
import { PicturesPaper } from './desk-pictures';
import { CommandPaper, NoteEditor, Sheet, useDeskLine, type SheetProps, type Tile } from './desk-sheet';

type AskProps = { snap: Snapshot; entry: Entry; profile: string };
const markRead = (id: string) => api('/telegram/inbox/read', { method: 'POST', data: { id } });
const runTitle = (snap: Snapshot, runId = '') => { const run = (snap.runs || []).find(item => item.id === runId); const task = run?.taskId ? (snap.tasks || []).find(item => item.id === run.taskId) : null; return task?.titleEn || run?.title || (run as { branch?: string } | undefined)?.branch || t`Run ${String(runId).slice(0, 8)}`; };

// The chat's own message box on the desk (L660): words, pasted or dropped pictures and files go to the agent.
function Write({ box, placeholder, onSend, onRemove, noSend }: { box: Box; placeholder: string; onSend: (text: string, files: string[]) => boolean; onRemove?: (path: string) => void; noSend?: boolean }) {
  const desk = useDeskLine();
  return <Composer embedded onBox={desk.changed} onRemove={onRemove} noSend={noSend} handle={box.handle} chatKey={box.key} commands={[]} placeholder={placeholder} onSend={async (text, files) => (text.trim() || files.length) ? onSend(text, files) : false} />;
}

// The answer in one line, for the line with Undo. words: they came from the message box, which is a no to an approval and never a skip.
function saidIn(item: Interaction, decision: string, content: Record<string, unknown>, files: string[], words = false) {
  const no = decision === 'decline' || words && item.kind === 'approval', { feedback, files: _, ...values } = content;
  const one = (value: unknown): string => value === true ? t('Yes') : value === false ? t('No') : Array.isArray(value) ? value.join(', ') : spokenText(String(value ?? '')).text;
  const parts = [...(no ? [] : Object.values(values).map(one)), one(feedback)].filter(Boolean), told = (parts.length ? parts : words ? files.map(file => file.split(/[\\/]/).pop()) : []).join(', ');
  const head = item.kind === 'approval' ? no ? t('No') : decision === 'always' ? t('Always allow') : t('Yes') : words ? '' : no ? t('Skipped') : item.kind === 'review' ? t('Looks good') : '';
  return [head, told].filter(Boolean).join(': ').replace(/\s+/g, ' ').replace(/[\s.,;:។]+$/, '');
}

// What is in the box, by its name: "your words" is wrong when only a file is there.
const inBox = ({ text, files }: { text: string; files: string[] }) => text ? files.length ? 'both' : 'words' : files.length > 1 ? 'files' : 'file';
const yesWithout = { words: () => t('If you say yes, it starts right away, without your words.'), file: () => t('If you say yes, it starts right away, without your file.'), files: () => t('If you say yes, it starts right away, without your files.'), both: () => t('If you say yes, it starts right away, without your words and files.') };
const sendInstead = { words: () => t('Send the words, do not start yet'), file: () => t('Send the file, do not start yet'), files: () => t('Send the files, do not start yet'), both: () => t('Send the words and files, do not start yet') };
const stillThere = { words: () => t('Nothing was sent: your words are still in the box. Press the arrow to send them, or clear the box first.'), file: () => t('Nothing was sent: your file is still in the box. Press the arrow to send it, or clear the box first.'), files: () => t('Nothing was sent: your files are still in the box. Press the arrow to send them, or clear the box first.'), both: () => t('Nothing was sent: your words and files are still in the box. Press the arrow to send them, or clear the box first.') };

type Box = { key: string; handle: React.RefObject<BoxHandle | null>; read: () => { text: string; files: string[] } | null; stop: (no?: () => void) => void };
function useSend(item: Interaction, next = '', key = `ask:${item.id}`) {
  const desk = useDeskLine(), { refresh } = useDesk(), tell = desk.warn, handle = useRef<BoxHandle>(null);
  const box: Box = {
    key, handle,
    read: () => { const inside = handle.current?.read() || { text: '', files: [], uploading: false }; if (!inside.uploading) return inside; tell(t('Wait for the upload to finish.')); return null; },
    // no: an approval can send what is in the box as a no, right from the warning, and never an empty one.
    stop: no => {
      const full = () => { const inside = box.read(); return inside && (inside.text || inside.files.length) ? inside : null; }, inside = full(); if (!inside) return;
      const kind = inBox(inside);
      if (no) tell(yesWithout[kind](), { label: sendInstead[kind](), go: () => { if (full()) no(); } }, true); else tell(stillThere[kind](), undefined, true);
    },
  };
  const sent = async (call: Promise<boolean>) => { const ok = await call; if (ok) { dropAskDraft(item.id); dropNotes(item.id); void refresh(); } return ok; };
  // What is still in the box goes along with the answer. Not with a yes: that starts at once and many agents never get to hear
  // the words ("only on staging"), so it stops and says so.
  // more: files of all its questions. own: those of the one in front, which are in its box again when the answer is refused.
  const give = (decision: string, content: Record<string, unknown>, from?: HTMLElement | null, more: string[] = [], own: string[] = [], said = '') => {
    if (desk.busy()) return false;
    const inside = box.read(); if (!inside) return false;
    if ((inside.text || inside.files.length) && decision !== 'decline' && item.kind !== 'question') { box.stop(item.kind === 'approval' ? () => give('decline', content, null, more, own) : undefined); return false; }
    const files = [...new Set([...more, ...inside.files])], back = [...new Set([...own, ...inside.files])], feedback = [content.feedback, inside.text].filter(Boolean).join('\n');
    const whole = { ...content, ...(feedback ? { feedback } : {}), ...(files.length ? { files } : {}) };
    const taken = desk.answer({ from, next, said: said || saidIn(item, decision, whole, files), now: files.length > 0, restore: back.length || inside.text ? () => putBack(key, spokenText(inside.text).text, back) : undefined, send: () => sent(answerNow(item, decision, whole, { shown: true })) });
    if (taken) handle.current?.clear();
    return taken;
  };
  // An answer that carries files goes out at once, with no Undo. A refused or undone one has its words and files in the box again.
  return {
    box, give,
    say: (text: string, files: string[], values: Record<string, unknown> = {}, more: string[] = []) => desk.answer({ next, said: saidIn(item, '', { ...values, feedback: text }, [...more, ...files], true), now: files.length + more.length > 0, restore: () => putBack(key, spokenText(text).text, files), send: () => sent(answerWithFeedback(item, text, [...new Set([...more, ...files])], values, { shown: true })) }),
  };
}
const Skip = ({ onSkip }: { onSkip: (from: HTMLElement) => void }) => <button type="button" className="yd-quiet" title={t('Tell the agent you will not answer this')} onClick={event => onSkip(event.currentTarget)}>{t('Skip')}</button>;

function Approval({ item, name, ...sheet }: SheetProps & { item: Interaction; name: string }) {
  const { box, give, say } = useSend(item), request = item.request || {}, command = request.command || request.input || '';
  const tiles: Tile[] = [
    { key: 'yes', yes: true, label: t('Yes, go ahead'), note: t`${name} starts right away`, press: tile => give('accept', {}, tile) },
    { key: 'no', label: t('No, not now'), note: t('Nothing is done'), press: tile => give('decline', {}, tile) },
    ...(request.allowAlways ? [{ key: 'always', label: t('Always allow'), note: t('It never asks for this again'), press: (tile: HTMLElement) => give('always', {}, tile) }] : []),
  ];
  // A held A2A message (L759): the agent never saw it, so words for it would have nowhere to go.
  return <Sheet {...sheet} paper={command ? <CommandPaper command={command} /> : null} tiles={tiles} write={item.method === 'a2a' ? null : <Write box={box} placeholder={t('Or say no, and why')} onSend={say} />} />;
}

function TextAsk({ item, ...sheet }: SheetProps & { item: Interaction }) {
  const { box, give, say } = useSend(item), [[name, property]] = Object.entries(item.request?.requestedSchema?.properties || {});
  const tiles = optionsOf(property).map(option => ({ key: option.label, label: option.label, note: option.description, press: (tile: HTMLElement) => give('accept', { [name]: option.label }, tile) }));
  return <Sheet {...sheet} tiles={tiles} big={!tiles.length} write={<Write box={box} placeholder={tiles.length ? t('Or say it your way') : t('Write your answer…')} onSend={say} />} skip={<Skip onSkip={from => give('decline', {}, from)} />} />;
}

// Several questions in one ask: one at a time, each with its own tiles. All answers go out together after the last.
// An approval with fields is said yes to only with its own Yes button. Words in the box mean "not this way", as in the chat,
// except where the approval asks for words itself ("Which version?"): there they are the answer that Yes takes along, so that box has no arrow and Next is always there.
function Steps({ item, ...sheet }: SheetProps & { item: Interaction }) {
  const form = useAskForm(item), { questions, step } = form, { box, give, say: reply } = useSend(item, '', questions.length > 1 ? `ask:${item.id}:${questions[step].key}` : undefined), desk = useDeskLine(), say = desk.warn, came = useRef<{ box: DOMRect; at: number } | null>(null);
  const show = (to: number) => { if (questions[to]) seedFiles(questions.length > 1 ? `ask:${item.id}:${questions[to].key}` : `ask:${item.id}`, form.filesOf(questions[to].key)); };
  useState(() => show(step));
  const question = questions[step], last = step >= questions.length - 1, approval = item.kind === 'approval';
  if (!question) return <Sheet {...sheet} tiles={[{ key: 'yes', yes: true, label: item.kind === 'approval' ? t('Yes, go ahead') : t('Got it'), press: tile => give('accept', {}, tile) }]} skip={<Skip onSkip={from => give('decline', {}, from)} />} />;
  const { key, field } = question, picked = form.picks[key] || [];
  const move = (to: number, from: HTMLElement | null = null) => { if (desk.busy()) return; came.current = from && { box: from.getBoundingClientRect(), at: Date.now() }; desk.pause(); show(to); form.setStep(to); };
  // A quick second tap on the spot that brought this step up never says yes. Next has another place than Yes; a tile can lie anywhere.
  const again = (button: HTMLElement) => { const was = came.current, box = button.getBoundingClientRect(); return Boolean(was && Date.now() - was.at < 1500 && was.box.left < box.right && was.box.right > box.left && was.box.top < box.bottom && was.box.bottom > box.top); };
  // Each question keeps its files until the whole answer has arrived, so a refused one can still be changed or skipped with them.
  // Words and files left in the box of another question (typed there, then Back) go along too.
  const leave = (from: HTMLElement | null) => {
    if (desk.busy()) return;
    const inside = box.read(); if (!inside) return;
    const others = questions.filter(other => other.key !== key).map(other => ({ title: other.field.title || other.key, ...leftIn(`ask:${item.id}:${other.key}`) }));
    const feedback = others.filter(other => other.text).map(other => `${other.title}: ${other.text}`).join('\n');
    form.setFiles(key, inside.files); give('decline', feedback ? { feedback } : {}, from, [...form.files(), ...others.flatMap(other => other.files)]);
  };
  const finish = (decision: string, from?: HTMLElement | null) => {
    const missing = form.missing(approval); if (missing >= 0) { show(missing); form.setStep(missing); say(approval ? t('Answer this one first.') : t('Answer this one first, or press Skip.')); return; }
    const feedback = form.feedback(); give(decision, { ...form.typed(), ...(feedback ? { feedback } : {}) }, from, form.files(), form.filesOf(key));
  };
  const number = isNumber(field), asksWords = field.type !== 'boolean' && !optionsOf(field).length;
  const badNumber = (words: string) => { if (!number || !words || Number.isFinite(Number(words))) return false; say(t('Type a number here.')); return true; };
  // Words beside a pick add to it; alone they are the answer. false: they do not fit here, and the person was told.
  const fill = (text: string, added: string[]) => {
    if (approval && !asksWords && (text || added.length)) { box.stop(() => leave(null)); return false; }
    const words = number || approval ? spokenText(text).text.trim() : text.trim();
    if (badNumber(words)) return false;
    if (words) { if (form.picksNow(key).length) form.setNote(key, words); else form.set(key, words); }
    form.setFiles(key, added); return true;
  };
  const go = (decision: string, from: HTMLElement | null) => { if (last) finish(decision, from); else move(step + 1, from); };
  const on = (from: HTMLElement, decision = 'accept') => {
    if (desk.busy()) return;
    const inside = box.read(); if (!inside) return;
    if (approval && asksWords && !last && question.required && !inside.text && !form.answerOf(key)) { say(t('Answer this one first.')); return; }
    if (!fill(inside.text, inside.files)) return;
    box.handle.current?.clear(); go(decision, from);
  };
  const picks = (tile: HTMLElement) => { if (!(approval && last)) on(tile); };
  const choose = (value: string, tile: HTMLElement) => { form.setPicks(key, [value]); picks(tile); };
  const tiles: Tile[] = field.type === 'boolean'
    ? [{ key: 'true', label: t('Yes'), on: form.answerOf(key) === 'true', pick: true, press: tile => { form.set(key, 'true'); picks(tile); } }, { key: 'false', label: t('No'), on: form.answerOf(key) === 'false', pick: true, press: tile => { form.set(key, 'false'); picks(tile); } }]
    : optionsOf(field).map(option => ({ key: option.label, label: option.label, note: option.description, pick: true, on: picked.includes(option.label), press: tile => field.multiSelect ? form.setPicks(key, picked.includes(option.label) ? picked.filter(label => label !== option.label) : [...picked, option.label]) : choose(option.label, tile) }));
  const write = (text: string, added: string[]) => {
    if (desk.busy()) return false;
    if (approval && !asksWords) { form.setFiles(key, added); return reply(text, added, form.typed(), form.files()); }
    if (approval && last) { if (!badNumber(spokenText(text).text.trim())) say(t('Press Yes, go ahead to send this with your yes.')); return false; }
    if (!fill(text, added)) return false;
    go('accept', null); return true;
  };
  // An approval keeps its own question in big letters on every step ("Publish the setup guide?"); what it needs to know is the label of the answer.
  const title = questions.length === 1 && !field.title ? sheet.text : field.title || key, about = title === sheet.text ? '' : sheet.text;
  const ready = field.multiSelect || !question.required || form.answerOf(key), typed = spokenText(form.noteOf(key) || (picked.length ? '' : form.answerOf(key))).text;
  const back = step ? <button type="button" className="yd-quiet yd-back" onClick={() => move(step - 1)}>{t('Back')}</button> : null;
  const always = approval && last && item.request?.allowAlways ? <button type="button" className="yd-quiet" title={t('It never asks for this again')} onClick={event => { if (!again(event.currentTarget)) on(event.currentTarget, 'always'); }}>{t('Always allow')}</button> : null;
  const main = ready || approval && (last || asksWords) ? <button type="button" className="btn primary" onClick={event => { if (!(approval && last && again(event.currentTarget))) on(event.currentTarget); }}>{!last ? t('Next') : approval ? t('Yes, go ahead') : t('Send')}</button> : null;
  // After other steps, Yes stands at the start of the row and Back where Next was: a second tap on Next says yes to nothing.
  const apart = Boolean(approval && last && step);
  return (
    <Sheet key={key} {...sheet} text={approval ? sheet.text : title} more={approval ? null : about || null} label={approval && about ? title : ''} step={questions.length > 1 ? t`${step + 1} of ${questions.length}` : ''} tiles={tiles} big={!tiles.length}
      write={field.type === 'boolean' && !approval ? null : <Write box={box} placeholder={typed || (approval && !asksWords ? t('Or say no, and why') : tiles.length ? t('Or say it your way') : t('Write your answer…'))} onSend={write} onRemove={form.takeOut} noSend={approval && asksWords} />}
      lead={apart ? <>{main}{always}</> : null} row={apart ? null : <>{back}{always}</>}
      skip={approval ? <button type="button" className="yd-quiet" onClick={event => leave(event.currentTarget)}>{t('No, not now')}</button> : <Skip onSkip={leave} />}
      send={apart ? back : main} />
  );
}

// One shared piece with its own answer (L745). The next piece from the same agent comes up after it; OK all shows what it covers first.
function Review({ snap, item, ...sheet }: SheetProps & { snap: Snapshot; item: Interaction }) {
  const { entry } = sheet, desk = useDeskLine(), { refresh } = useDesk(), [sure, setSure] = useState(false);
  const held = useHeld(state => state.hidden), pieces = inboxEntries(snap).filter(other => other.item?.kind === 'review' && other.who.name === entry.who.name && !held.includes(other.id));
  const at = pieces.findIndex(other => other.id === item.id), next = [...pieces.slice(at + 1), ...pieces.slice(0, Math.max(at, 0))][0]?.id || '';
  const { box, give, say } = useSend(item, next), { say: tell } = useDesk(), pictures = item.request?.pictures || [];
  const okAll = (from: HTMLElement) => desk.answer({ from, now: true, about: t`Say yes to all ${pieces.length} from ${entry.who.name}?`, said: t('Yes'), send: async () => { try { await api('/interactions/ok-all', { method: 'POST', data: { ids: pieces.map(other => other.id) } }); await refresh(); return true; } catch (error) { tell((error as Error).message, true); return false; } } });
  const askAll = () => { const inside = box.read(); if (!inside) return; if (inside.text || inside.files.length) box.stop(); else setSure(true); };
  if (sure) return (
    <Sheet key="all" {...sheet} text={t`Say yes to all ${pieces.length} from ${entry.who.name}?`} paper={<ul className="yd-paper yd-list">{pieces.map(other => <li key={other.id}>{other.text.replace(/^Is this OK\?\s*/, '')}</li>)}</ul>}
      tiles={[{ key: 'all', yes: true, label: t`Yes, all ${pieces.length}`, press: okAll }, { key: 'back', label: t('No, one by one'), press: () => setSure(false) }]} />
  );
  return (
    <Sheet {...sheet} paper={pictures.length ? <PicturesPaper pictures={pictures} /> : null}
      tiles={[{ key: 'yes', yes: true, label: t('Looks good'), note: t`${entry.who.name} carries on`, press: tile => give('accept', {}, tile) },
        { key: 'change', label: t('Change it'), note: t('Say what in a few words'), press: tile => tile.closest('.yd-on')?.querySelector('textarea')?.focus() }]}
      write={<Write box={box} placeholder={t('Say what to change')} onSend={say} />}
      row={pieces.length > 1 ? <button type="button" className="yd-quiet" onClick={askAll}>{t`OK all ${pieces.length}`}</button> : null} />
  );
}

const LINES = 3;
// Only the lines that differ, with the differing words marked; "Show all" when a side has more than three.
function Side({ lines, other, open }: { lines: string[]; other: string[]; open: boolean }) {
  return <>{(open ? lines : lines.slice(0, LINES)).map((line, index) => { const [before, changed, after] = changedPart(line, other[index] || ''), middle = changed.trim(), start = before + changed.slice(0, changed.indexOf(middle)), end = changed.slice(changed.indexOf(middle) + middle.length) + after; return <span key={index} className="yd-line">{other[index] && middle && (start || end) ? <>{start}<mark>{middle}</mark>{end}</> : line}</span>; })}{!open && lines.length > LINES ? <span className="yd-line">…</span> : null}</>;
}
const nonEmpty = (text: string) => text.split('\n').map(line => line.trim()).filter(Boolean);
function noteWords(note: MemoryCheckItem) {
  const who = note.who || t('An agent');
  if (note.kind === 'merge') return { ask: t('Which one is right?'), why: t('Your two computers saved different answers.') };
  if (note.kind === 'conflict') return { ask: t('Which one is right?'), why: t('Two notes disagree') };
  if (note.kind === 'suggestion') return { ask: t('Is this right about you?'), why: t`${who} noted it.` };
  if (note.kind === 'teammate') return { ask: t('Is this right?'), why: t("From a teammate's review") };
  return { ask: t('Is this right?'), why: t`${who} is trying this` };
}

// The daily Memory check: a few notes, one at a time. Nothing is sent before the last one is answered.
function MemoryAsk({ item, notes, ...sheet }: SheetProps & { item: Interaction; notes: MemoryCheckItem[] }) {
  const { give } = useSend(item), desk = useDeskLine(), [answers, setAnswers] = useState(() => loadNotes(item.id)), [editing, setEditing] = useState(false), [open, setOpen] = useState(false);
  const done = notes.filter(note => note.field in answers), note = notes.find(other => !(other.field in answers)) || notes[notes.length - 1];
  const keep = (next: Record<string, string>) => { saveNotes(item.id, next); setAnswers(next); setEditing(false); setOpen(false); };
  // A skipped note keeps an empty answer here and is left out of what is sent, so it is asked another day.
  const answer = (value: string, from: HTMLElement) => {
    if (desk.busy()) return;
    const next = { ...answers, [note.field]: value };
    if (notes.some(other => !(other.field in next))) { desk.pause(); keep(next); return; }
    // The last one is not saved here, so Undo brings back that note with the ones before it still answered.
    const said = notes.filter(other => next[other.field]).map(other => ({ Yes: other.choices?.length === 2 ? t('Both are right') : t('Yes'), No: t('No') } as Record<string, string>)[next[other.field]] || next[other.field]).join(', ').replace(/\s+/g, ' ');
    give('accept', Object.fromEntries(Object.entries(next).filter(([, words]) => words)), from, [], [], said || t('Skipped'));
  };
  const from = (side: number) => { const names = note.from; if (!names?.some(Boolean)) return undefined; return names[side] ? t`Saved on ${names[side]}` : t('Saved on your other computer'); };
  const { ask, why } = noteWords(note), pair = note.choices?.length === 2 ? note.choices : null;
  const step = notes.length > 1 ? t`${Math.min(done.length + 1, notes.length)} of ${notes.length}` : '';
  if (editing) return <Sheet key={`${note.field}:edit`} {...sheet} text={t('What should it say?')} more={t('This is the whole note. What you save replaces it.')} step={step}><NoteEditor start={rewriteStart(note)} onSave={answer} onCancel={() => setEditing(false)} /></Sheet>;
  const sides = pair ? note.differ || pair.map(nonEmpty) : [], more = sides.some(lines => lines.length > LINES);
  const tiles: Tile[] = pair ? [
    ...pair.map((side, index) => ({ key: `side${index}`, label: <Side lines={sides[index]} other={sides[1 - index]} open={open} />, note: from(index), press: (tile: HTMLElement) => answer(side, tile) })),
    { key: 'both', label: t('Both are right'), note: t('Keep the two of them'), press: tile => answer('Yes', tile) },
  ] : [
    { key: 'yes', yes: true, label: t('Yes, keep it'), note: t('Your agents follow it'), press: tile => answer('Yes', tile) },
    { key: 'no', label: t('No, drop it'), note: t('They learn it is not so'), press: tile => answer('No', tile) },
  ];
  // Same place as the message box, but it opens the whole note: what is saved replaces all of it, so it is never typed blind.
  return (
    <Sheet key={note.field} {...sheet} text={ask} step={step} more={pair && note.name ? <>{why}<span className="yd-name">{t('Note')}: <b>{note.name}</b></span></> : why} paper={pair ? null : <div className="yd-paper yd-note">{rewriteStart(note)}</div>} tiles={tiles}
      row={<>{done.length && done.length < notes.length ? <button type="button" className="yd-quiet" onClick={() => { const next = { ...answers }; delete next[done[done.length - 1].field]; keep(next); }}>{t('Back')}</button> : null}
        {more ? <button type="button" className="yd-quiet" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t('Show less') : t('Show all')}</button> : null}</>}
      write={<button type="button" className="yd-writes" onClick={() => setEditing(true)}>{t('Or say it your way')}</button>}
      skip={<button type="button" className="yd-quiet" title={t('It is asked another day')} onClick={event => answer('', event.currentTarget)}>{t('Skip')}</button>} />
  );
}

// Whoever stands in front, whatever they ask.
export function FrontAsk({ snap, entry, profile, onDone }: AskProps & { onDone?: () => void }) {
  const desk = useDeskLine(), { open, refresh, say } = useDesk(), [busy, setBusy] = useState(false);
  const sheet = { entry, profile, text: entry.text };
  const call = (method: string, path: string, data?: unknown) => async () => { try { await api(path, { method, data }); await refresh(); return true; } catch (error) { say((error as Error).message, true); return false; } };
  if (entry.phone) {
    const { phone } = entry, send = (yes: boolean) => async () => { try { await answerPhone(phone, yes); await refresh(); return true; } catch (error) { say((error as Error).message, true); void refresh(); return false; } };
    return <Sheet {...sheet} text={t('Let this phone in?')} more={<><p className="yd-code">{digits(phone.code)}</p>{t('Is it in your hand and shows this same number?')}<br />{phoneLine(phone)}{phone.known ? <><br />{t('Then it can also answer other AIs for you.')}</> : null}</>}
      tiles={[{ key: 'yes', hand: true, label: t('Let it in'), note: t('It shows the same number'), press: from => desk.answer({ from, said: t('Let it in'), now: true, send: send(true) }) },
        { key: 'no', label: t('Not my phone'), note: t('It is signed out'), press: from => desk.answer({ from, said: t('Not my phone'), now: true, send: send(false) }) }]} />;
  }
  if (entry.signin) {
    const { id, number, name, place } = entry.signin;
    const send = (yes: boolean) => async () => { try { await signing('answer', { id, yes, number }); await refresh(); return true; } catch (error) { say(inWords(error, { not_found: t('That question is over. Look at the number on the other device again.') }), true); await signing('look').catch(() => {}); void refresh(); return false; } };
    return <Sheet {...sheet} more={<><p className="yd-code">{number}</p>{t('Is it in front of you and shows this same number?')}<br />{phoneLine({ name, place, createdAt: entry.at })}</>}
      tiles={[{ key: 'yes', hand: true, label: t('Let it in'), note: t('It shows the same number'), press: from => desk.answer({ from, said: t('Let it in'), now: true, send: send(true) }) },
        { key: 'no', label: t('No'), note: t('It stays out'), press: from => desk.answer({ from, said: t('No'), now: true, send: send(false) }) }]} />;
  }
  if (entry.lost) {
    const { id, name, place, until } = entry.lost, send = (what: string) => async () => { try { await signing(what, { id }); await refresh(); return true; } catch (error) { say(inWords(error), true); return false; } };
    return <Sheet {...sheet} more={<>{[name, near(place)].filter(Boolean).join(', ')}<br />{t`They come in on ${dayTime(until)}, unless you stop it.`}</>}
      tiles={[{ key: 'stop', yes: true, label: t('Stop this'), note: t('They are signed out'), press: from => desk.answer({ from, said: t('Stop this'), now: true, send: send('stopWait') }) },
        { key: 'mine', label: t('That is me'), note: t('It goes on'), press: from => desk.answer({ from, said: t('That is me'), now: true, send: send('mine') }) }]} />;
  }
  if (entry.computer) {
    const { computer } = entry, send = (yes: boolean) => async () => { try { await answerComputer(computer, yes); await refresh(); return true; } catch (error) { say((error as Error).message, true); void refresh(); return false; } };
    return <Sheet {...sheet} text={t('Let this computer in?')} more={<><p className="yd-code">{digits(computer.number)}</p>{t('Is it in front of you and shows this same number?')}<br />{phoneLine({ ...computer, createdAt: computer.at })}</>}
      tiles={[{ key: 'yes', hand: true, label: t('Let it in'), note: t('It shows the same number'), press: from => desk.answer({ from, said: t('Let it in'), now: true, send: send(true) }) },
        { key: 'no', label: t('Not my computer'), note: t('It is signed out'), press: from => desk.answer({ from, said: t('Not my computer'), now: true, send: send(false) }) }]} />;
  }
  if (entry.tg) {
    const tg = entry.tg, read = () => markRead(tg.id).then(() => refresh()).then(() => true);
    return <Sheet {...sheet} tiles={[
      { key: 'open', yes: true, label: t('Open chat'), press: () => { void markRead(tg.id).catch(() => {}); if (tg.roomId) open('room', tg.roomId); else if (tg.agentId === 'main') open('main'); else open('run', tg.runId || ''); } },
      { key: 'read', label: t('Got it'), note: t('No answer needed'), press: from => desk.answer({ from, send: read }) }]} />;
  }
  if (entry.mcp) {
    const mcp = entry.mcp, name = mcp.label || mcp.name;
    const how = mcp.elsewhere ? `${t`Agents cannot use ${name} until you sign in again.`} ${t('Finish sign-in on the computer running Rex Desk.')}` : t`Agents cannot use ${name} until you sign in again. Rex Desk opens your browser and does the rest. Do this on the computer that runs Rex Desk.`;
    const again = async () => { if (busy) return; setBusy(true); try { const { url } = await api<{ url: string }>('/mcp-sign-in/start', { method: 'POST', data: { name: mcp.name } }); window.open(url, '_blank', 'noopener'); } catch (error) { say((error as Error).message, true); } finally { setBusy(false); } };
    return <Sheet {...sheet} more={how} tiles={mcp.elsewhere ? [] : [{ key: 'again', yes: true, label: t('Sign in again'), note: t('The sign-in page opens next'), press: () => void again() }]} />;
  }
  if (entry.outside) return <OutsideQuestion entry={entry} ask={entry.outside} profile={entry.outside.runId ? profile : ''} />;
  if (entry.there) return <WaitsThereCard entry={entry} there={entry.there} />;
  if (entry.net) {
    const { net } = entry;
    return <Sheet {...sheet} more={net.kind === 'talk' && net.text && net.reason !== 'agent-asked' ? <q>{net.text}</q> : null} tiles={[{ key: 'open', yes: true, label: t('Open'), note: t('You answer it on Outside AIs'), press: () => open('net', net.kind === 'talk' ? net.id : '') }]} />;
  }
  if (entry.wake) {
    const path = `/rooms/x/wakes/${entry.wake.id}`;
    return <Sheet {...sheet} tiles={[{ key: 'wake', yes: true, label: t('Wake it up'), note: t('It reads this and answers'), press: from => desk.answer({ from, said: t('Wake it up'), send: call('POST', path, {}) }) }, { key: 'no', label: t('Dismiss'), note: t('Nothing is done'), press: from => desk.answer({ from, send: call('DELETE', path) }) }]} />;
  }
  const item = entry.item!, shape = answerShape(item), notes = item.memoryCheck?.items || [];
  if (item.state && item.state !== 'pending') return <Sheet {...sheet} more={<p className="yd-outcome">{askOutcome(item)}</p>} tiles={onDone ? [{ key: 'done', label: t('Back to the line'), press: onDone }] : []} />;
  if (notes.length) return <MemoryAsk {...sheet} item={item} notes={notes} />;
  if (item.kind === 'file' || item.kind === 'terminal') return <Sheet {...sheet}><div className="yd-card"><DecisionCard item={item as never} runTitle={runTitle(snap, item.runId)} onDone={() => void refresh()} /></div></Sheet>;
  if (shape === 'review') return <Review {...sheet} snap={snap} item={item} />;
  if (shape === 'approval') return <Approval {...sheet} item={item} name={entry.who.name} />;
  if (shape === 'text') return <TextAsk {...sheet} item={item} />;
  return <Steps {...sheet} item={item} />;
}
