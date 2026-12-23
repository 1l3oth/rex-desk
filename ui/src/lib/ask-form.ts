import { useRef, useState } from 'react';

type Field = { type?: string; title?: string; description?: string; enum?: string[]; options?: { label: string; description?: string }[]; multiSelect?: boolean };
type Request = { questions?: unknown[]; requestedSchema?: { properties?: Record<string, Field>; required?: string[] } };
type RawQuestion = { id?: string; question: string; options?: Field['options']; multiSelect?: boolean };
export type Question = { key: string; field: Field; required: boolean };

// What the person picked or typed so far, kept per question until it is sent, so a reload (or another window) shows it again.
// Picks stay a list: a label may hold a comma ("Yes, ship it"), so they are never cut out of one text.
// notes: words typed next to picks ("but not before noon"); they go along with the picks. files: what each question had in its box when it was done.
type Draft = { values: Record<string, string>; picks: Record<string, string[]>; notes: Record<string, string>; files: Record<string, string[]>; step: number };
const draftKey = (id: string) => `rex-desk-ask:${id}`;
function loadDraft(id: string): Draft {
  try { const saved = JSON.parse(localStorage.getItem(draftKey(id)) || 'null'); if (saved && typeof saved === 'object') return { values: saved.values || {}, picks: saved.picks || {}, notes: saved.notes || {}, files: saved.files || {}, step: Number(saved.step) || 0 }; } catch { /* a broken save starts fresh */ }
  return { values: {}, picks: {}, notes: {}, files: {}, step: 0 };
}
const saveDraft = (id: string, draft: Draft) => { try { localStorage.setItem(draftKey(id), JSON.stringify(draft)); } catch { /* storage full: picks still show until a reload */ } };
export const dropAskDraft = (id: string) => { try { localStorage.removeItem(draftKey(id)); } catch { /* nothing kept */ } };

export const optionsOf = (field: Field) => field.type === 'boolean' ? [] : field.options || (field.enum || []).map(label => ({ label, description: '' }));
export const isNumber = (field: Field) => ['number', 'integer'].includes(field.type || '');

// The questions of one ask and the answers so far, shared by the card in a chat and the desk in Needs you.
export function useAskForm(item: { id: string; request?: unknown }) {
  const request = (item.request || {}) as Request, required = request.requestedSchema?.required || [];
  const questions: Question[] = [
    ...Object.entries(request.requestedSchema?.properties || {}).map(([key, field]) => ({ key, field, required: required.includes(key) })),
    ...((request.questions || []) as RawQuestion[]).map(question => ({ key: question.id || question.question, field: { type: 'string', title: question.question, options: question.options, multiSelect: question.multiSelect }, required: true })),
  ];
  const [draft, setDraft] = useState(() => loadDraft(item.id));
  const latest = useRef(draft); // Two changes in one click (pick, then the next question) build on each other.
  const change = (next: (draft: Draft) => Draft) => { latest.current = next(latest.current); saveDraft(item.id, latest.current); setDraft(latest.current); };
  // What the agent gets: one label, or the picked labels joined with ", ".
  const answerIn = (from: Draft, key: string) => (from.picks[key]?.length ? from.picks[key].join(', ') : from.values[key] || from.notes[key] || '');
  const typed = () => {
    const content: Record<string, unknown> = {};
    for (const { key, field } of questions) {
      const value = answerIn(latest.current, key); if (value === '') continue;
      content[key] = field.type === 'boolean' ? value === 'true' : isNumber(field) ? Number(value) : value;
    }
    return content;
  };
  return {
    questions, step: Math.min(draft.step, Math.max(0, questions.length - 1)), picks: draft.picks,
    setStep: (step: number) => change(current => ({ ...current, step })),
    // Typing an own answer replaces the picks; a pick replaces what was typed.
    set: (key: string, value: string) => change(current => ({ ...current, values: { ...current.values, [key]: value }, picks: { ...current.picks, [key]: [] }, notes: { ...current.notes, [key]: '' } })),
    setPicks: (key: string, list: string[]) => change(current => ({ ...current, values: { ...current.values, [key]: '' }, picks: { ...current.picks, [key]: list } })),
    setNote: (key: string, words: string) => change(current => ({ ...current, notes: { ...current.notes, [key]: words } })),
    // As they are now, also for a pick made in this same click.
    picksNow: (key: string) => latest.current.picks[key] || [],
    files: () => [...new Set(Object.values(latest.current.files).flat())],
    filesOf: (key: string) => latest.current.files[key] || [],
    setFiles: (key: string, files: string[]) => change(current => ({ ...current, files: { ...current.files, [key]: files } })),
    // Taken out of its box: no question keeps it.
    takeOut: (path: string) => change(current => ({ ...current, files: Object.fromEntries(Object.entries(current.files).map(([key, files]) => [key, files.filter(file => file !== path)])) })),
    noteOf: (key: string) => draft.notes[key] || '',
    // The words beside picks, for the agent; with more than one question each says which one it is about.
    feedback: () => questions.filter(({ key }) => latest.current.picks[key]?.length && latest.current.notes[key]).map(({ key, field }) => questions.length > 1 ? `${field.title || key}: ${latest.current.notes[key]}` : latest.current.notes[key]).join('\n'),
    answerOf: (key: string) => answerIn(draft, key),
    typed,
    // The first question that has to be answered before this goes out. Agents often leave out that a choice is required: a yes (approval) still never goes without it.
    missing: (approval = false) => questions.findIndex(({ key, field, required }) => (required || approval && !field.multiSelect && (field.type === 'boolean' || Boolean((field.options || field.enum || []).length))) && !answerIn(latest.current, key)),
  };
}
