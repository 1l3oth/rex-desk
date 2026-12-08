import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const temporary = label => mkdtempSync(path.join(os.tmpdir(), `rex-desk-${label}-`));
