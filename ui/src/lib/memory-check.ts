// What the Rewrite box starts from. What is saved replaces the whole note, so it is always the whole note as it is now: for a
// note joined from two computers that is the joined text, never one side of it.
export const rewriteStart = (item: { full?: string; text?: string }) => item.full || item.text || '';

// A Memory check holds a few notes; what was answered so far stays here until the last one, when all go out together.
export type NoteAnswers = Record<string, string>;
const key = (id: string) => `rex-desk-memcheck:v2:${id}`;
export const loadNotes = (id: string): NoteAnswers => { try { return JSON.parse(localStorage.getItem(key(id)) || '{}') || {}; } catch { return {}; } };
export const saveNotes = (id: string, answers: NoteAnswers) => { try { localStorage.setItem(key(id), JSON.stringify(answers)); } catch { /* storage full: answers still count until a reload */ } };
export const dropNotes = (id: string) => { try { localStorage.removeItem(key(id)); } catch { /* nothing kept */ } };
