import type { AnyKind, Block } from '../types';
import { t } from '../../lib/i18n';
import { about } from './about';
import { files } from './files';
import { gallery } from './gallery';
import { made } from './made';
import { messages } from './messages';
import { now } from './now';
import { page } from './page';
import { terminal } from './terminal';

// Every block there is. A new one is a file here and a line in this list; nothing else knows it.
export const BLOCKS: AnyKind[] = [now, messages, gallery, files, terminal, about, made, page];
export const kindOf = (type: string) => BLOCKS.find(kind => kind.type === type);
export const nameOf = (block: Block) => kindOf(block.type)?.name(block) || t('New block');
