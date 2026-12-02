// Small helpers the test files share.
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// A new empty folder for one test, inside the run's own temporary folder (test/setup-tmp.js removes it after the run).
export const temporary = label => mkdtempSync(path.join(os.tmpdir(), `rex-desk-${label}-`));
