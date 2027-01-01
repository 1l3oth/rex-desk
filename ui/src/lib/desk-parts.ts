// The window on this computer gets only what changed in the desk (src/desk-answer.js). What did not change stays the very same
// object, so nothing that shows it has to look at it again.
type Desk = Record<string, unknown>;
type News = { set?: Desk; rows?: Record<string, Record<string, unknown>> };

export function joinDesk(held: Desk, { set = {}, rows = {} }: News): Desk {
  const desk = { ...held, ...set };
  for (const [name, news] of Object.entries(rows)) desk[name] = (held[name] as unknown[]).map((row, index) => (String(index) in news ? news[index] : row));
  return desk;
}
