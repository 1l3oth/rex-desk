import { appendFileSync } from 'node:fs';

/** A test reporter for test/twice.mjs: writes every test that ended, as one line of JSON, into the file REXDESK_TEST_NOTES names. */
export default async function* notes(source) {
  for await (const { type, data } of source) {
    if (!['test:pass', 'test:fail'].includes(type)) continue;
    const note = {
      ok: type === 'test:pass', name: data.name, file: data.file || '', line: data.line || 1,
      skipped: data.skip !== undefined, known: data.todo !== undefined, suite: data.details?.type === 'suite',
    };
    // Written at once: a run that is ended by force still leaves its notes.
    appendFileSync(process.env.REXDESK_TEST_NOTES, `${JSON.stringify(note)}\n`);
  }
  yield '';
}
