import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useSnapshot } from '../../lib/query';
import { t } from '../../lib/i18n';
import { focusHome } from '../../lib/keyboard';
import { hostOf, openAddress } from '../../lib/open-address';
import { answer, closeTerminal, drawing, hide, isToggle, label, openTerminal, show, stillRuns, stopCommand, useTerminals, wakeTerminals, type About, type Ask, type Term } from '../../lib/terminals';
import { useUi } from '../../lib/ui-store';
import { holdWheel } from '../files/window';
import { Av, RexCore } from '../../classic/av';
import { usePhone } from '../controls';
import { chatFolder } from './folder';
import { dodge, follow, place, startMove, toggleAway, toggleBig, undodge, usePlace } from './place';
import '../../styles/terminal.css';

// The person's own terminals in one window over the chat, a tab each. It wears the frame of the Files window (files/window.tsx).
const say = (text: string, bad = false) => useUi.getState().say(text, bad);
const copyPath = (path: string) => navigator.clipboard.writeText(path).then(() => say(t('Path copied.')), () => say(t('This could not be copied.'), true));

// Hidden, the cursor goes back to the message box, also when a button of the window had it.
const leave = () => { (document.activeElement as HTMLElement | null)?.blur(); hide(); setTimeout(focusHome, 0); };

function Tabs({ terms, active }: { terms: Term[]; active: string }) {
  const list = useRef<HTMLDivElement>(null), closing = useTerminals(state => state.closing);
  // Many tabs: the open one stays in sight.
  useLayoutEffect(() => { list.current?.querySelector('.fw-tab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [active, terms.length]);
  const walk = (event: React.KeyboardEvent) => {
    const by = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0, at = terms.findIndex(item => item.id === active); if (!by || terms.length < 2 || !(event.target as Element).matches('[role=tab]')) return;
    event.preventDefault(); const next = terms[(at + by + terms.length) % terms.length].id;
    useTerminals.setState({ active: next, ask: null }); requestAnimationFrame(() => list.current?.querySelector<HTMLElement>('[aria-selected=true]')?.focus());
  };
  return (
    <div ref={list} className="fw-tabs" role="tablist" aria-label={t('Your terminals')} onKeyDown={walk}>
      {terms.map(item => {
        const on = item.id === active, name = label(item, terms), state = item.running ? 'run' : item.state !== 'ended' ? '' : item.about?.end && item.about.end !== 'bad' ? 'good' : 'bad';
        const says = state === 'run' ? t('Running') : state === 'good' ? t('Done') : state ? item.about ? t('Stopped') : t('Could not start') : undefined;
        return (
          <div key={item.id} className={`fw-tab${on ? ' on' : ''}${closing.includes(item.id) ? ' going' : ''}`} role="presentation">
            <button type="button" role="tab" aria-selected={on} aria-controls="terminal-text" tabIndex={on ? 0 : -1} className="fw-tab-name" title={[name, item.path, item.branch].filter(Boolean).join(' · ')} onClick={() => show(item.id)}>
              <i className={`tw-dot ${state}`} role={state ? 'img' : undefined} aria-label={says} title={says} /><span className="tw-name">{name}</span>
            </button>
            <button type="button" className="fw-tab-x" title={t('Close')} aria-label={t`Close ${name}`} onClick={() => void closeTerminal(item.id)}>&#215;</button>
          </div>
        );
      })}
    </div>
  );
}

// A question takes the place of the bar. Its first button changes nothing: it has the cursor, and Escape means the same.
function Question({ ask, terms }: { ask: NonNullable<Ask>; terms: Term[] }) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => { first.current?.focus({ preventScroll: true }); }, [ask]);
  let text = '', keep = '', go = '', run = () => {}, url = '';
  if (ask.kind === 'paste') {
    const each = drawing().runsEach(ask.id);
    text = each ? t`Paste ${drawing().linesOf(ask.text)} lines? Each line runs.` : t`Paste ${drawing().linesOf(ask.text)} lines?`; keep = t('Don\'t paste'); go = t('Paste');
    // The program that kept the lines together can have ended since: then the question is another one.
    run = () => (drawing().runsEach(ask.id) === each ? drawing().paste(ask.id, ask.text) : answer({ ...ask }));
  } else if (ask.kind === 'link') { text = t`Open ${hostOf(ask.url)} in your browser?`; keep = t('Don\'t open'); go = t('Open'); url = ask.url; run = () => openAddress(ask.url); }
  else {
    const runs = terms.filter(item => item.running && ask.ids.includes(item.id)); if (!runs.length) return null;
    text = stillRuns(runs); keep = runs.length > 1 || runs[0].running === 'tests' ? t('Keep them running') : t('Keep it running'); go = t('Stop and close');
    run = () => void closeTerminal(ask.ids.length === 1 ? ask.ids[0] : undefined, true);
  }
  return (
    <div className="fw-bar asks" role="alertdialog" aria-label={url ? `${text} ${url}` : text} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); answer(null); } }}>
      <b>{text}</b>{url ? <code className="tw-url" title={url}>{url}</code> : null}<span className="spacer" />
      <button ref={first} type="button" className="btn small primary" onClick={() => answer(null)}>{keep}</button>
      <button type="button" className={`btn small${ask.kind === 'close' ? ' tw-stop' : ''}`} onClick={() => { answer(null); run(); }}>{go}</button>
    </div>
  );
}

function Bar({ item }: { item: Term }) {
  return (
    <div className="fw-bar">
      <button type="button" className="fw-path" title={t('Copy the path')} onClick={() => void copyPath(item.path)}><bdi dir="ltr">{item.path}</bdi></button>
      {item.shell ? <span className="muted small">{item.shell}</span> : null}<span className="spacer" />
      {item.running ? <button type="button" className="btn small" title={t('Stop the command (Ctrl+C)')} onClick={() => { void stopCommand(item.id); drawing().focus(item.id); }}>{t('Stop command')}</button> : null}
      <button type="button" className="btn small" title={t('Copy all the text')} onClick={() => drawing().copyAll(item.id)}>{t('Copy')}</button>
    </div>
  );
}

// Their sign-in begins with a list to pick from.
const LISTS = ['GitHub', 'Vercel'];
// Above a program that was started for something: who asked, and what becomes of it. The agent hears only that it ended.
function Purpose({ item, about }: { item: Term; about: About }) {
  const { data: snap } = useSnapshot(), { kind, what, end } = about, runs = kind === 'run', ask = snap?.interactions?.find(one => one.id === about.ask);
  const who = about.agentId === 'main' ? snap?.mainAgent : snap?.specialists?.find(one => one.id === about.agentId), agent = who?.name || about.agent || '';
  const waits = ask?.state === 'pending', bad = end === 'bad';
  const only = t('Rex Desk tells it only that you finished.'), told = t('Rex Desk told it only that you finished.');
  const [text, more] = about.ask
    ? end === 'told' ? [t`Done. ${agent} goes on.`, told]
      : ask?.answer?.action === 'accept' ? [t`${agent} goes on.`, told]
      : !waits ? [t`${agent} no longer waits for this.`, end ? t('You can close it.') : t('Finish it or close it, as you like.')]
      : end ? [t`Stopped. ${agent} still waits.`, item.trouble ? t(item.trouble) : runs ? t('Press Run on its card to try again.') : t('Press Sign in on its card to try again.')]
      : runs ? [t`${agent} asked you to run this.`, only] : [t`${agent} asked you to sign in here.`, LISTS.includes(what) ? `${t('Arrow keys move, Enter picks.')} ${only}` : only]
    : kind === 'ai-out' ? end ? [t('It has ended.'), t('You can close it.')] : [t`Sign out of ${what}`, t('Type /logout and press Enter.')]
      : bad ? [t`The ${what} sign-in did not finish.`, item.trouble ? t(item.trouble) : t('Read the last lines below, then press Sign in again.')]
      : end ? [t('Done.'), t('You can close it.')]
      : [t`Sign in to ${what}`, about.installs ? t`Rex Desk installs ${what} first. Then your browser opens.` : t('Your browser opens by itself.')];
  return (
    <div className={`tw-ask ${!end ? 'asks' : bad ? waits || !about.ask ? 'bad' : '' : 'good'}`} role="status">
      {about.agentId === 'main' ? <RexCore size="sm" agents={(snap?.specialists || []).filter(one => one.kind !== 'main').length} /> : who ? <Av name={who.name} agent={who} size="sm" /> : null}<div><b>{text}</b><small>{more}</small></div>
      {end ? <button type="button" className="btn small" onClick={() => void closeTerminal(item.id)}>{t('Close')}</button> : null}
    </div>
  );
}

function Screen({ item, name }: { item: Term; name: string }) {
  const host = useRef<HTMLDivElement>(null), begun = useTerminals(state => state.begun.includes(item.id));
  useLayoutEffect(() => drawing().attach(item.id, host.current!), [item.id]);
  // A program in a terminal gets every key, Tab too: the name says how to leave with the keyboard.
  useEffect(() => { drawing().name(item.id, t`Terminal ${name}. Ctrl+\` hides it.`); }, [item.id, name]);
  return <div className="tw-host" id="terminal-text" role="tabpanel" aria-label={name}><div ref={host} />{begun || item.state === 'ended' ? null : <p className="tw-wait" role="status">{t`Starting ${item.shell || name}…`}</p>}</div>;
}

function Window() {
  const { terms, active, shown, ask, turn } = useTerminals(), { big, away } = usePlace(), whole = usePhone();
  const node = useRef<HTMLElement>(null), item = terms.find(one => one.id === active) || terms[0], seen = useRef(0);
  useLayoutEffect(() => { if (!shown) return; place(); return follow(); }, [shown]);
  useLayoutEffect(place, [big, whole]);
  useEffect(() => {
    const section = node.current!;
    // A press on a button of its frame is for that button: moving the window back first would take the button away from under the pointer.
    const back = (event: PointerEvent) => { if (!(event.target as Element).closest('.fw-head button, .fw-bar button')) undodge(); };
    section.addEventListener('pointerdown', back, true); section.addEventListener('pointerdown', startMove); section.addEventListener('wheel', holdWheel, { passive: false });
    // A click on its frame leaves the cursor in the terminal; the app would put it into the message box.
    const stays = (event: MouseEvent) => { const { active: id, ask: asks } = useTerminals.getState(); if (!asks && !(event.target as Element).closest('button, .tw-host') && getSelection()?.isCollapsed !== false) drawing().focus(id); };
    section.addEventListener('click', stays);
    // The person's own click or typing in the chat moves it, never the cursor alone: the app puts that into the message box by itself.
    const used = (event: Event) => { if ((event.target as Element | null)?.closest?.('#composer')) dodge(); };
    document.addEventListener('pointerdown', used); document.addEventListener('input', used);
    return () => { section.removeEventListener('pointerdown', back, true); section.removeEventListener('pointerdown', startMove); section.removeEventListener('wheel', holdWheel); section.removeEventListener('click', stays); document.removeEventListener('pointerdown', used); document.removeEventListener('input', used); setTimeout(focusHome, 0); };
  }, []);
  // The cursor goes into the terminal the person opened or picked, and into the next one when theirs has closed; a question keeps it.
  useEffect(() => {
    const own = turn !== seen.current; seen.current = turn;
    if (item && shown && !ask && (own || (turn && document.activeElement === document.body))) drawing().focus(item.id);
  }, [turn, active]); // eslint-disable-line react-hooks/exhaustive-deps
  const name = label(item, terms);
  return (
    <section ref={node} data-feature="terminal-window" className={`fw tw${whole ? ' whole' : big ? ' big' : ''}${shown ? '' : ' hidden'}`} aria-label={t('Terminal')}
      onDoubleClick={event => { const at = event.target as Element; if (!whole && at.closest('.fw-head') && !at.closest('button')) toggleBig(); }}>
      <div className="fw-head">
        {whole ? <button type="button" className="tw-back" onClick={leave}>{t('Back to chat')}</button> : null}
        <Tabs terms={terms} active={item.id} />
        {whole ? null : <div className="fw-wins">
          <button type="button" className={`fw-ic fw-away${away ? ' on' : ''}`} aria-pressed={away} title={t('Move out of the way while I type in the chat (on or off)')} aria-label={t('Move out of the way while I type')} onClick={() => say(toggleAway() ? t('The window moves out of the way while you type.') : t('The window stays where it is while you type.'))}>
            <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M2 5h9M8 2l3 3-3 3M14 11H5M8 8l-3 3 3 3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
          <button type="button" className="fw-ic" title={t('Bigger or smaller')} aria-label={t('Bigger or smaller')} onClick={toggleBig}>{big ? '⧉' : '▢'}</button>
          <button type="button" className="fw-ic" title={t('Hide (your terminals go on)')} aria-label={t('Hide the terminal window')} onClick={leave}>&#8211;</button>
          <button type="button" className="fw-ic" title={t('Close all terminals')} aria-label={t('Close all terminals')} onClick={() => void closeTerminal()}>&#215;</button>
        </div>}
      </div>
      {ask ? <Question ask={ask} terms={terms} /> : <Bar item={item} />}
      {item.about ? <Purpose item={item} about={item.about} /> : item.state === 'ended' ? <div className="tw-ask bad" role="status"><div><b>{t('This terminal could not start.')}</b><small>{item.trouble ? t(item.trouble) : t`It ended with code ${item.code ?? 0}.`}</small></div><button type="button" className="btn small" onClick={() => void closeTerminal(item.id)}>{t('Close')}</button></div> : null}
      <div className="fw-body">{shown ? <Screen key={item.id} item={item} name={name} /> : null}</div>
      {['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].map(edge => <div key={edge} className={`fw-rs fw-rs-${edge}`} data-edge={edge} aria-hidden="true" />)}
    </section>
  );
}

/** Once, in the main window of the desktop app. */
export function TerminalWindow({ path }: { path: string }) {
  const any = useTerminals(state => state.terms.length > 0), { data: snap } = useSnapshot(), here = useRef('home');
  here.current = chatFolder(snap, path).folder;
  useEffect(() => {
    wakeTerminals();
    const key = (event: KeyboardEvent) => {
      if (!isToggle(event) || event.repeat) return;
      event.preventDefault(); const { terms, shown } = useTerminals.getState();
      if (!terms.length) void openTerminal(here.current); else if (!shown) show(); else leave();
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);
  // On the page body, not in the app frame: the frame is zoomed by the text size, and the window is placed in screen pixels.
  return any ? createPortal(<Window />, document.body) : null;
}

/** The way back to a hidden window, beside the hidden files (desk-note.tsx). */
export function TerminalButton() {
  const { terms, shown } = useTerminals();
  if (shown || !terms.length) return null;
  const runs = terms.some(item => item.running);
  return <button type="button" className="fw-pill tw-pill" title={t('Show your terminals')} onClick={() => show()}>{runs ? <i className="tw-dot run" role="img" aria-label={t('Running')} /> : null}<span className="fw-pill-w">{t('Terminal')}</span> <span className="fw-pill-n">{terms.length}</span></button>;
}
