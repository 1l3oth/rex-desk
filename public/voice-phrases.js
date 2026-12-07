// The online voice takes 2 to 4 seconds per new sentence, so the server makes these at Voice mode open and keeps them.
// Shared by the page (what it says) and the server (what it prepares), so the text is exactly the same.
export const welcomeLine = (hour = new Date().getHours()) => `${hour < 5 ? 'Hey' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'}! I'm here. What's on your mind?`;
export const STILL_THERE = "Are you still there? I'm listening.";
export const GOODBYE = "I'll be here when you need me.";
export const STEP_LINES = {
  files: 'Let me look at the files.', command: 'Running a command.', change: 'Making the change now.', web: 'Searching the web.',
  page: 'Reading a web page.', helper: 'Working on it.', agents: 'Checking on the agents.', notes: 'Checking my notes.',
  browser: 'Looking at it in the browser.', other: 'One moment, I am working on it.',
};
export const AGENT_LINES = ["Sure, I'm on it.", 'Let me check that for you.'];
export const readyLines = (hour = new Date().getHours()) => [welcomeLine(hour), STILL_THERE, GOODBYE, ...AGENT_LINES, ...Object.values(STEP_LINES)];
