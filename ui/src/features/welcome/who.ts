// Who gets the welcome. No imports, so a test reads it as it is.
export interface Desk {
  config?: { tourDismissed?: boolean; repositories?: unknown[] }; devSkipSetup?: boolean; lockFirst?: boolean;
  welcome?: { work?: string; began?: string } | null; runs?: { remote?: unknown }[]; specialists?: { kind?: string; demo?: boolean }[];
}

/** 'all': the three questions. 'ai': only the AI of this computer, for somebody who has agents or chats from another one. '': nothing. */
export function welcomeFor(desk?: Desk): '' | 'all' | 'ai' {
  const { config, welcome, runs = [], specialists = [] } = desk || {};
  if (!config || config.tourDismissed || config.repositories?.length || welcome?.began || desk?.devSkipSetup || desk?.lockFirst) return '';
  if (welcome?.work) return 'all';
  // A chat of this very computer: its AI has worked already.
  if (runs.some(run => !run.remote)) return '';
  return runs.length || specialists.some(agent => agent.kind !== 'main' && !agent.demo) ? 'ai' : 'all';
}
