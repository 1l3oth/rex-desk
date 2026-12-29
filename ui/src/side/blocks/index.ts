import type { AnyKind } from '../types';
import { about } from './about';
import { files } from './files';
import { messages } from './messages';
import { now } from './now';
import { terminal } from './terminal';

// Every block there is. A new one is a file here and a line in this list; nothing else knows it.
export const BLOCKS: AnyKind[] = [now, messages, files, terminal, about];
export const kindOf = (type: string) => BLOCKS.find(kind => kind.type === type);
