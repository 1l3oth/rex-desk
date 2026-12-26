import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { keepFit, mountDoor } from '../../../../public/door/door.js';
import '../../../../public/door/door.css';
import { LanguagePick } from '../../components/language-pick';
import { t } from '../../lib/i18n';
import '../../styles/signin.css';
import { Line, toField } from './parts';
import { RoomContext, useRoom, type Inside, type Open } from './room';
import { lightOf } from './steps';
import { leaveOpen, PICTURES } from './walk-in';

// The frame of every screen on the way in. With styles/signin.css this is the one place to change it.
// <Room> stands once around all of them: the dark room with the door, the wall for the words, the language. <Frame> is one screen on that wall and says how its door stands.
const SHUT: Open = [0, 0];
// Under the door every screen gets this much height, enough for the longest one of the first visit.
const STEADY = 556;
// Safari's engine leaves an opening quote mark alone at the end of a line, so a quoted name stays in one piece, with the short Korean ending behind it.
const whole = (text: ReactNode) => typeof text === 'string' ? text.split(/([“«][^”»]{1,20}[”»][가-힣]{0,3}[.,]?)/).map((part, at) => at % 2 ? <span key={at} className="signin-whole">{part}</span> : part) : text;

export function Room({ children }: { children: ReactNode }) {
  const picture = useRef<HTMLDivElement>(null), wall = useRef<HTMLElement>(null), words = useRef<HTMLDivElement>(null), under = useRef<HTMLDivElement>(null);
  const door = useRef<ReturnType<typeof mountDoor> | null>(null), page = useRef<ReturnType<typeof keepFit> | null>(null), wanted = useRef<{ open: Open; letter: string }>({ open: SHUT, letter: '' });
  const inside = useMemo<Inside>(() => ({
    screen: (open, letter) => { wanted.current = { open, letter }; page.current?.fit(); door.current?.letter(letter); void door.current?.to(...open); },
    typed: digits => { if (wanted.current.open[0] === 0) void door.current?.to(0, Math.max(wanted.current.open[1], lightOf(digits))); },
    walkIn: () => { void door.current?.to(84, 1); leaveOpen(() => ({ angle: door.current?.angle || 0, where: page.current!.where()! })); },
  }), []);
  useLayoutEffect(() => {
    const hung = mountDoor(picture.current!, { base: PICTURES }), fitted = keepFit(hung, { wall: wall.current!, words: words.current!, under: under.current!, steady: STEADY }), { open, letter } = wanted.current;
    door.current = hung; page.current = fitted; hung.letter(letter); void hung.to(...open); hung.warm(84);
    return () => { fitted.stop(); hung.end(); door.current = page.current = null; };
  }, []);
  useEffect(() => {
    const colors = [...document.querySelectorAll<HTMLMetaElement>('meta[name=theme-color]')], before = colors.map(each => each.content);
    document.body.classList.add('signin-body'); const bar = getComputedStyle(document.body).getPropertyValue('--signin-bar'); for (const each of colors) each.content = bar;
    return () => { document.body.classList.remove('signin-body'); colors.forEach((each, at) => { each.content = before[at]; }); };
  }, []);
  return (
    <RoomContext.Provider value={inside}>
      <div className="door-room" ref={picture} />
      <main data-feature="signin" className="signin" id="signin" ref={wall}>
        <div className="door-words" ref={words}>{children}</div>
        <div className="signin-lang" ref={under}><Line name="globe" /><LanguagePick label={t('Language')} /></div>
      </main>
    </RoomContext.Provider>
  );
}

// by: who asks, over the question.
export function Frame({ feature, open = SHUT, letter = '', by, title, text, note, children }: { feature?: string; open?: Open; letter?: string; by?: ReactNode; title?: string; text?: ReactNode; note?: ReactNode; children?: ReactNode }) {
  const { screen } = useRoom(), [angle, light] = open;
  const said = typeof note === 'string' ? note : Boolean(note);
  useLayoutEffect(() => { scrollTo(0, 0); }, [said]); // the title and the message are read first, also after someone scrolled down to a button
  useEffect(() => { if (said && !document.activeElement?.closest('#signin form, #signin .signin-code')) toField(); }, [said]);
  useLayoutEffect(() => { screen([angle, light], letter); }, [screen, angle, light, letter]);
  return (
    <div className="signin-now" data-feature={feature}>
      {by ? <div className="signin-by">{by}</div> : null}
      {title ? <h1 tabIndex={-1}>{whole(title)}</h1> : null}
      {text ? <p className="signin-text">{whole(text)}</p> : null}
      {note ? <p className="signin-note" role="status">{note}</p> : null}
      {children ? <div className="signin-box">{children}</div> : null}
    </div>
  );
}
