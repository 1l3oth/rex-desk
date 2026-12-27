import { t } from '../../lib/i18n';

// The kinds of work a new person picks from, and for each what Rex Agent can do first, a fitting first agent, and a job that repeats.
// They follow the use case page of rexdesk.app: most people here are not developers. The rows are the small example drawn beside the question;
// a table row may end with its tone.
export type Kind = 'posts' | 'table' | 'bars' | 'doc' | 'page' | 'looks' | 'quiz' | 'code' | 'video';
export type Row = string | (string | number)[];
export interface Job { label: string; say: string; kind: Kind; title: string; rows: Row[] }
export interface Habit { when: string; what: string; plan: { repeat: 'daily' | 'weekly'; days?: number[]; time: string } }
export interface Work { id: string; name: string; icon: string; agent: { name: string; job: string }; habit: Habit; jobs: Job[] }

export const WORK: Work[] = [
  {
    id: 'marketing', name: t('Marketing'), icon: 'M4 10v4h3l7 4V6l-7 4H4zM17.5 9a4 4 0 0 1 0 6',
    agent: { name: t('Content Writer'), job: t('Drafts posts and emails in your brand voice') }, habit: { when: t('Every Monday at 9:00'), what: t('Five new posts'), plan: { repeat: 'weekly', days: [1], time: '09:00' } },
    jobs: [
      { label: t('Write five posts for next week'), say: t('Write five short posts for next week. Ask me your questions first.'), kind: 'posts', title: t('5 posts for next week'), rows: [[t('Mon'), t('Three things nobody tells you about learning to draw')], [t('Tue'), t('A two minute exercise for your lunch break')], [t('Wed'), t('Week one and week six, side by side')]] },
      { label: t('Plan a month of content'), say: t('Plan a month of content with me: dates, topics and who writes what.'), kind: 'table', title: t('January, 12 pieces'), rows: [[t('Launch story'), t('6 Jan'), t('Draft')], [t('How it is made'), t('9 Jan'), t('Idea')], [t('Your questions'), t('13 Jan'), t('Idea')], [t('Behind the scenes'), t('16 Jan'), t('Ready'), 'good']] },
      { label: t('Write my weekly report'), say: t('Read my numbers and write a one page weekly report.'), kind: 'bars', title: t('This week on one page'), rows: [[t('Visits'), 82, '+18%'], [t('Sign-ups'), 54, '+9%'], [t('Replies'), 37, '-3%']] },
    ],
  },
  {
    id: 'creator', name: t('Content creator'), icon: 'M4 6.5h11v11H4zM15 11l5-3v8l-5-3z',
    agent: { name: t('Writing Partner'), job: t('Drafts scripts, captions and posts in your voice') }, habit: { when: t('Every Monday at 9:00'), what: t('Ten new ideas'), plan: { repeat: 'weekly', days: [1], time: '09:00' } },
    jobs: [
      { label: t('Turn one video into five posts'), say: t('Turn my last video into five short posts, in my own words.'), kind: 'posts', title: t('5 posts from one video'), rows: [['0:12', t('I was wrong about mornings')], ['1:40', t('The one habit that stayed')], ['4:05', t('What I would tell myself at twenty')]] },
      { label: t('Write an outline for my next script'), say: t('Write an outline for my next script: opening, middle, ending.'), kind: 'doc', title: t('Script outline'), rows: [t('Opening: the question'), t('Middle: three short stories'), t('Ending: one thing to try today')] },
      { label: t('Make a 15 second video'), say: t('Make a 15 second video about my channel. Show me each scene first.'), kind: 'video', title: t('15 second video'), rows: [t('Hello'), t('The idea'), t('See you')] },
    ],
  },
  {
    id: 'business', name: t('Business owner'), icon: 'M4 9.5 5.5 5h13L20 9.5M5 9.5V19h14V9.5M10 19v-5h4v5',
    agent: { name: t('Tool Builder'), job: t('Builds the small tools your business runs on') }, habit: { when: t('Every morning at 8:00'), what: t('Today’s bookings'), plan: { repeat: 'daily', time: '08:00' } },
    jobs: [
      { label: t('Make a simple booking list'), say: t('Make me a simple booking list. Ask me how the work goes first.'), kind: 'table', title: t('Bookings today'), rows: [[t('Room 2, Mia'), '09:30', t('Here'), 'good'], [t('Room 1, Sam'), '11:00', t('Booked')], [t('Room 3, Lin'), '14:15', t('Booked')]] },
      { label: t('Keep track of my invoices'), say: t('Make a list of my invoices: who pays what, and since when.'), kind: 'table', title: t('Open invoices'), rows: [[t('No. 104'), '320.00', t('Late'), 'warn'], [t('No. 107'), '85.00', t('Sent')], [t('No. 108'), '1,240.00', t('Paid'), 'good']] },
      { label: t('Build a website for my business'), say: t('Build a one page website for my business. Show me before it goes online.'), kind: 'page', title: t('Your website'), rows: [t('Open every day'), t('Book a table')] },
    ],
  },
  {
    id: 'founder', name: t('Solo founder'), icon: 'M12 3c3.5 2 5 5 5 8.5L14.5 15h-5L7 11.5C7 8 8.5 5 12 3zM9.5 18.5 12 21l2.5-2.5M12 8.5v.01',
    agent: { name: t('Builder'), job: t('Builds one task at a time and shows proof') }, habit: { when: t('Every evening at 18:00'), what: t('A short report'), plan: { repeat: 'daily', time: '18:00' } },
    jobs: [
      { label: t('Build the first page of my idea'), say: t('Build the first page of my idea. Ask me who it is for first.'), kind: 'page', title: t('Your first page'), rows: [t('Sleep better in a week'), t('Join the list')] },
      { label: t('Find my five smallest next steps'), say: t('Read what I have and find my five smallest next steps.'), kind: 'doc', title: t('5 next steps'), rows: [t('Pick the name'), t('One page that explains it'), t('Ask three people')] },
      { label: t('Write me a report every evening'), say: t('Write me a short report every evening: done, waiting, blocked.'), kind: 'bars', title: t('Tonight'), rows: [[t('Done'), 72, t('4 tasks')], [t('Waiting'), 28, t('1 for you')], [t('Blocked'), 10, t('none')]] },
    ],
  },
  {
    id: 'product', name: t('Product manager'), icon: 'M5 5h14v10H9l-4 4zM9 9h6M9 12h3',
    agent: { name: t('Product Writer'), job: t('Sorts feedback and drafts specs and tasks') }, habit: { when: t('Every Friday at 15:00'), what: t('New feedback, sorted'), plan: { repeat: 'weekly', days: [5], time: '15:00' } },
    jobs: [
      { label: t('Sort my user feedback'), say: t('Sort this feedback by problem and keep the original words.'), kind: 'bars', title: t('48 comments, 3 problems'), rows: [[t('Hard to find export'), 78, '21'], [t('Slow on phones'), 52, '14'], [t('Wants dark mode'), 34, '9']] },
      { label: t('Draft a short spec'), say: t('Draft a short spec with me. Mark every guess.'), kind: 'doc', title: t('Spec: export'), rows: [t('Goal in one sentence'), t('What it will not do'), t('2 open questions for you')] },
      { label: t('Make a prototype I can click'), say: t('Make a small prototype I can click through.'), kind: 'page', title: t('Prototype, 3 screens'), rows: [t('Export your data'), t('Continue')] },
    ],
  },
  {
    id: 'hr', name: t('HR and people'), icon: 'M9 11a3.2 3.2 0 1 0 0-6.4A3.2 3.2 0 0 0 9 11zM3.5 19a5.5 5.5 0 0 1 11 0M16 7.5h4.5M16 11h4.5M17.5 14.5h3',
    agent: { name: t('People Tool Builder'), job: t('Builds your small HR tools with made-up records') }, habit: { when: t('Every Monday at 9:00'), what: t('Who is away this week'), plan: { repeat: 'weekly', days: [1], time: '09:00' } },
    jobs: [
      { label: t('Make a leave tracker'), say: t('Make a small leave tracker. Use made-up people for now.'), kind: 'table', title: t('Leave this month'), rows: [[t('Ana'), t('3 days'), t('Asked'), 'warn'], [t('Ben'), t('1 day'), t('OK'), 'good'], [t('Kim'), t('5 days'), t('OK'), 'good']] },
      { label: t('Write a first week checklist'), say: t('Write a checklist for a new person’s first week.'), kind: 'doc', title: t('First week'), rows: [t('Laptop and accounts'), t('Lunch with the team'), t('First small task')] },
      { label: t('Draft a policy in plain words'), say: t('Draft our remote work policy in plain words.'), kind: 'doc', title: t('Remote work policy'), rows: [t('When and where'), t('Who to tell'), t('1 point for a lawyer')] },
    ],
  },
  {
    id: 'student', name: t('Student'), icon: 'M3 9.5 12 5l9 4.5-9 4.5zM7 12v4.5c3 2 7 2 10 0V12',
    agent: { name: t('Study Partner'), job: t('Quizzes you and notes what you get wrong') }, habit: { when: t('Every evening at 19:00'), what: t('Ten quiz questions'), plan: { repeat: 'daily', time: '19:00' } },
    jobs: [
      { label: t('Quiz me for my exam'), say: t('Quiz me for my exam, one question at a time.'), kind: 'quiz', title: t('Question 3 of 10'), rows: [t('What do plants take in from the air?'), t('Oxygen'), t('Carbon dioxide'), t('Nitrogen')] },
      { label: t('Make a study plan'), say: t('Make a study plan until my exam. Ask me for my free hours.'), kind: 'table', title: t('Until the exam'), rows: [[t('Chapter 1 and 2'), t('Mon'), t('Done'), 'good'], [t('Practice quiz'), t('Wed'), t('Next')], [t('Chapter 3'), t('Thu'), t('Next')]] },
      { label: t('Tidy my notes'), say: t('Tidy my notes: one outline for each topic.'), kind: 'doc', title: t('6 topics, tidy'), rows: [t('The cell'), t('Energy'), t('2 gaps to fill')] },
    ],
  },
  {
    id: 'designer', name: t('Designer'), icon: 'M4 20l1-4L16.5 4.5l3 3L8 19zM14 7l3 3',
    agent: { name: t('Design Agent'), job: t('Builds screens from your mocks and shows each change') }, habit: { when: t('Every Friday at 15:00'), what: t('A check of my screens'), plan: { repeat: 'weekly', days: [5], time: '15:00' } },
    jobs: [
      { label: t('Turn my mock into a real page'), say: t('Turn my mock into a real page and show it next to mine.'), kind: 'page', title: t('Your mock, as a page'), rows: [t('A calmer calendar'), t('Try it')] },
      { label: t('Show me three looks for one screen'), say: t('Show me three different looks for the same screen.'), kind: 'looks', title: t('3 looks'), rows: [t('Calm'), t('Bold'), t('Warm')] },
      { label: t('Check my screens against my design'), say: t('Check every screen against my design and list what is off.'), kind: 'doc', title: t('4 things are off'), rows: [t('Title is 2 px too small'), t('Button sits too low'), t('Two different blues')] },
    ],
  },
  {
    id: 'architect', name: t('Architect'), icon: 'M4 20V9l8-5 8 5v11M4 20h16M9 20v-6h6v6',
    agent: { name: t('Studio Office'), job: t('Turns meeting notes into tasks and keeps the register') }, habit: { when: t('Every Monday at 9:00'), what: t('My open tasks'), plan: { repeat: 'weekly', days: [1], time: '09:00' } },
    jobs: [
      { label: t('Track my projects, fees and hours'), say: t('Make a small tracker for projects, stages, fees and hours.'), kind: 'table', title: t('Projects'), rows: [[t('Lake house'), t('Stage 3'), t('On time'), 'good'], [t('School roof'), t('Stage 1'), t('On time'), 'good'], [t('Studio 5'), t('Stage 4'), t('Late'), 'warn']] },
      { label: t('Turn meeting notes into tasks'), say: t('Turn my meeting notes into tasks with a name and a date.'), kind: 'doc', title: t('5 tasks from your notes'), rows: [t('Send plan B to Lena, Tue'), t('Call the engineer, Wed'), t('1 point was unclear')] },
      { label: t('Build a website for my studio'), say: t('Build a one page website for my studio from my photos.'), kind: 'page', title: t('Studio website'), rows: [t('Houses made of light'), t('See the work')] },
    ],
  },
  {
    id: 'developer', name: t('Developer'), icon: 'M8.5 7.5 4 12l4.5 4.5M15.5 7.5 20 12l-4.5 4.5M13.5 5l-3 14',
    agent: { name: t('App Agent'), job: t('Finds the cause of a bug, then fixes it with a test') }, habit: { when: t('Every morning at 9:00'), what: t('A check of my project'), plan: { repeat: 'daily', time: '09:00' } },
    jobs: [
      { label: t('Connect my project and fix a bug'), say: t('Connect my code project and find and fix a bug with me.'), kind: 'code', title: t('Search crash, fixed'), rows: [['-', t('const rows = find(text)')], ['+', t('const rows = find(escape(text))')], ['', t('1 new test, all green')]] },
      { label: t('Explain this project to me'), say: t('Give me a one page map of this project.'), kind: 'doc', title: t('The project on one page'), rows: [t('Starts in main.js'), t('Saves in store.js'), t('3 files to read first')] },
      { label: t('Write tests for one part'), say: t('Write tests for one part and show me that they can fail.'), kind: 'code', title: t('12 tests, all green'), rows: [['+', t('test(\'keeps an edit when offline\')')], ['+', t('test(\'sends it once, not twice\')')], ['', t('each one failed without the fix')]] },
    ],
  },
  {
    id: 'me', name: t('Just for me'), icon: 'M12 20s-7-4.3-7-9.5A3.8 3.8 0 0 1 12 8a3.8 3.8 0 0 1 7 2.5C19 15.7 12 20 12 20z',
    agent: { name: t('My Helper'), job: t('Keeps your plans and small tools in order') }, habit: { when: t('Every Sunday at 18:00'), what: t('My week, planned'), plan: { repeat: 'weekly', days: [0], time: '18:00' } },
    jobs: [
      { label: t('Build my first website'), say: t('Build my first website. I have never made one.'), kind: 'page', title: t('Your first website'), rows: [t('Hello, I am Dara'), t('Write to me')] },
      { label: t('Make a small tool for me'), say: t('Make a small tool for me that runs on this computer.'), kind: 'table', title: t('My plants'), rows: [[t('Monstera'), t('Water'), t('Today')], [t('Basil'), t('Water'), t('Fri')], [t('Cactus'), t('Rest'), t('Jan')]] },
      { label: t('Plan my week'), say: t('Plan my week with me. Ask me what is fixed first.'), kind: 'table', title: t('My week'), rows: [[t('Swim'), t('Mon'), t('Set'), 'good'], [t('Call mom'), t('Wed'), t('Set'), 'good'], [t('Free evening'), t('Fri'), t('Keep')]] },
    ],
  },
];
// For somebody who said it in own words, and for a desk from before this welcome.
export const OWN: Work = { ...WORK.at(-1)!, id: 'own', name: t('My work') };
export const workOf = (id?: string) => WORK.find(item => item.id === id) || OWN;
export const ownJob = (say: string): Job => ({ label: say, say, kind: 'doc', title: t('A first version'), rows: [t('Made from your words'), t('Two short questions first'), t('You say what to change')] });
