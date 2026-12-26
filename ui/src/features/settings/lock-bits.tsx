import type { ReactNode } from 'react';
import { put } from './ctx';
import { Row } from './inner';
import { HELP_MAIL } from '../../../../public/help-mail.js';

const LINES = {
  computer: <><rect x="3" y="4.5" width="18" height="11.5" rx="1.8" /><path d="M8.5 20h7M12 16v4" /></>,
  key: <><circle cx="8" cy="15.5" r="4" /><path d="M11 12.5 19.5 4M16 7.5l2.5 2.5M13.5 10l1.800 1.800" /></>,
};
const Mark = ({ name }: { name: keyof typeof LINES }) => <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{LINES[name]}</svg>;
export const KeyRow = ({ title, text, children }: { title: string; text: ReactNode; children?: ReactNode }) => <Row mark={<Mark name="key" />} title={title} text={text}>{children}</Row>;
export const MachineRow = ({ name, text, children }: { name: string; text: ReactNode; children?: ReactNode }) => <Row mark={<Mark name="computer" />} title={name} text={text}>{children}</Row>;

/** Stands around the words of a sentence that are a link: t`Sign it out in ${LINK}Devices${LINK} first.` */
export const LINK = '\u0000';
export function Linked({ text, to }: { text: string; to: { section?: string; name?: string; busy?: boolean; onClick?: () => void } }) {
  const [before, link, after] = text.split(LINK);
  return <>{before}<button type="button" className="linkish lk-link" data-st-go={to.section} data-do={to.name} aria-disabled={to.busy || undefined} onClick={to.onClick}>{link}</button>{after}</>;
}
/** A sentence in which our address can be pressed. */
export function WithMail({ text }: { text: string }) {
  const [before, after] = text.split(HELP_MAIL); if (after === undefined) return text;
  return <>{before}<a className="linkish lk-link lk-mail" href={`mailto:${HELP_MAIL}`}>{HELP_MAIL}</a>{after}</>;
}
export const leave = () => put({ page: '', again: false, from: 'lock' });
