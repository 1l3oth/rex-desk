// What the Rewrite box starts from. What is saved replaces the whole note, so it is always the whole note as it is now: for a
// note joined from two computers that is the joined text, never one side of it.
export const rewriteStart = (item: { full?: string; text?: string }) => item.full || item.text || '';
