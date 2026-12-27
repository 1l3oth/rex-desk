import { useEffect, useRef, type ComponentProps } from 'react';
import { t } from '../../lib/i18n';
import { AiStep, useAi } from '../welcome/ai-step';
import '../welcome/questions.css';

/** No AI can work here yet: the sign-in of the welcome, inside the window. What was pressed goes on by itself after it. */
export default function SignIn({ name, src, away, sheet, done, back }: { name: string; src: string; away: boolean; sheet: ComponentProps<'header'>; done: () => void; back: () => void }) {
  const ai = useAi(true, done), leave = useRef(ai.leave);
  // However the person leaves it, a sign-in that waits in the browser ends with it.
  useEffect(() => () => { void leave.current().catch(() => {}); }, []);
  return (
    <div className="na-sign">
      <header {...sheet}>
        <img className={`na-face${away ? ' na-away' : ''}`} src={src} width={72} height={72} alt="" draggable={false} />
        <h2 id="na-title">{t('First, connect your AI')}</h2>
        <p>{t`${name} starts as soon as it is ready.`}</p>
      </header>
      <AiStep ai={ai} />
      <button type="button" className="na-quiet" onClick={back}>{t('Back')}</button>
    </div>
  );
}
