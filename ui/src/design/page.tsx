import './design.css';
import type { ReactNode } from 'react';
import { Stage } from '../classic/stage';
import { Blocks } from './ground';

type PageProps = {
  /** One or two words, the same as in the list at the left. */ title: string; /** The one main button, at the right of the title. */ action?: ReactNode;
  /** The id of this page in docs/FEATURE-MAP.md. */ feature?: string; children: ReactNode;
};
/** A page of the app, as wide as the window. Put Block into it, side by side with `half`; Blocks is there already. */
export function Page({ title, action, feature, children }: PageProps) {
  return <Stage title={title} actions={action} top><div data-feature={feature} className="page ds-page"><Blocks>{children}</Blocks></div></Stage>;
}
