import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Inside the run's temporary folder; test/setup-tmp.js removes it after the run.
export const temporary = label => mkdtempSync(path.join(os.tmpdir(), `rex-desk-${label}-`));
