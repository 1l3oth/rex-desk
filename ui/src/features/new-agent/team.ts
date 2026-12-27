import { t } from '../../lib/i18n';
import { WORK } from '../welcome/work';
import type { Kind } from './own-words';

export interface Job { label: string; say: string }
/** Somebody the person can take on. face: the number of its picture in public/avatars.js, which it keeps as an agent. */
export interface Helper { id: string; face: number; name: string; line: string; jobs: Job[] }

// The ready team is the welcome's: the same names, lines and first jobs, each with a face of its own.
const FACES: Record<string, number> = { marketing: 0, creator: 18, business: 28, founder: 27, product: 22, hr: 33, student: 34, designer: 26, architect: 35, developer: 25, me: 47 };
export const TEAM: Helper[] = WORK.map(({ id, agent, jobs }) => ({ id, face: FACES[id] ?? 0, name: agent.name, line: agent.job, jobs }));

const made = (id: string, face: number, name: string, line: string, ...jobs: string[]): Helper => ({ id: `own-${id}`, face, name, line, jobs: jobs.map(label => ({ label, say: t`${label}. Ask me your questions first.` })) });
const SOMEBODY = made('helper', 11, t('My Helper'), t('Does what you just said, step by step'), t('Make a first version'), t('Ask me five short questions'), t('Plan the steps with me'));
// Who fits the words the person typed (own-words.ts).
const FOR: Record<Kind, Helper> = {
  email: made('email', 38, t('Email Helper'), t('Sorts your inbox and drafts the answers'), t('Sort today’s emails'), t('Draft my answers'), t('Tell me what matters each morning')),
  booking: made('booking', 40, t('Booking Helper'), t('Keeps your bookings and your calendar together'), t('Make a simple booking list'), t('Remind people the day before'), t('Show me my week')),
  english: made('english', 46, t('English Coach'), t('Talks with you and fixes your mistakes kindly'), t('Teach me five words a day'), t('Quiz me on small mistakes'), t('Fix an email I wrote')),
  korean: made('korean', 46, t('Korean Coach'), t('Talks with you and fixes your mistakes kindly'), t('Teach me five words a day'), t('Quiz me on small mistakes'), t('Write what I say at work')),
  video: made('video', 42, t('Video Maker'), t('Turns your idea into a short video'), t('Make a 15 second video'), t('Write the script first'), t('Cut one long video into three')),
  money: made('money', 41, t('Invoice Keeper'), t('Knows what is paid, what is open and what is late'), t('List my open invoices'), t('Sort my receipts'), t('Write a kind reminder')),
  trip: made('trip', 14, t('Trip Planner'), t('Plans your days away, one by one'), t('Plan three days for me'), t('Make my packing list'), t('Keep it in my budget')),
  meal: made('meal', 30, t('Meal Planner'), t('Plans your week and writes the list'), t('Plan my dinners'), t('Write my list for the market'), t('Use what is in my kitchen')),
  page: made('page', 24, t('Page Builder'), t('Builds your pages and shows you first'), t('Build a one page website'), t('Show me three looks first'), t('Make my page good on phones')),
  code: made('code', 12, t('App Builder'), t('Builds it step by step and shows you each one'), t('Build a first version'), t('Fix one thing that is broken'), t('Explain the code to me')),
  picture: made('picture', 10, t('Picture Maker'), t('Makes pictures and shows you three at a time'), t('Show me three looks'), t('Make one picture for each post'), t('Sort my photos')),
  notes: made('notes', 29, t('Note Keeper'), t('Turns your notes into tasks with a date'), t('Turn my notes into tasks'), t('Remind me on the right day'), t('Tidy all my notes')),
  study: made('study', 13, t('Study Coach'), t('Explains it simply, then asks you'), t('Explain it in simple words'), t('Quiz me on it'), t('Make a study plan')),
  write: made('write', 13, t('Story Writer'), t('Writes it the way you talk'), t('Write the first page with me'), t('Give me ten ideas'), t('Make my text shorter')),
};
export const helperFor = (kind: Kind | '') => kind ? FOR[kind] : SOMEBODY;
