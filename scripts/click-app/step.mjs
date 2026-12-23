import { says } from './picture.mjs';
import { until } from './wait.mjs';

// A step passes when the window itself says `text`; its picture is always kept. A window can know a text before it has drawn it,
// so the picture is read too. When the reader cannot find the text there, the step says so and a person looks at that picture.
export async function check({ text, act, windowText, shoot, read, seconds = 45, readSeconds = 20 }) {
  await act();
  await until(`the text "${text}"`, async () => (await windowText()).toLowerCase().includes(text.toLowerCase()), seconds);
  let kept = false;
  try { await until(`"${text}" to be in the picture`, async () => { await shoot(); kept = true; return says(await read(), text); }, readSeconds); return {}; }
  catch (error) { if (!kept) throw error; return { look: 'picture not read' }; }
}
