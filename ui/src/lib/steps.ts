import { t } from './i18n';

// Default playbook tracks (src/memory.js PLAYBOOK_TRACKS) are saved in English and shown translated; typed text stays as typed.
const defaultText = (): Record<string, string> => ({
  'Plan': t`Plan`, 'Do': t`Do`, 'Check': t`Check`, 'Your OK': t`Your OK`, 'Done': t`Done`, 'Find cause': t`Find cause`,
  'Build': t`Build`, 'Review': t`Review`, 'Ship': t`Ship`, 'Draft': t`Draft`, 'Deliver': t`Deliver`,
  'the plan is agreed': t`the plan is agreed`, 'the work is done': t`the work is done`, 'the work is checked': t`the work is checked`,
  'you approve': t`you approve`, 'the task is finished': t`the task is finished`, 'the cause is found': t`the cause is found`,
  'the tests pass': t`the tests pass`, 'the reviewer approves': t`the reviewer approves`,
  'the change is pushed or the pull request is open': t`the change is pushed or the pull request is open`,
  'the draft is ready': t`the draft is ready`, 'delivered to you': t`delivered to you`,
  'Fix': t`Fix`, 'Report': t`Report`, 'Pull request': t`Pull request`, 'PR review': t`PR review`, 'Merge': t`Merge`,
  'the real cause is found and shown': t`the real cause is found and shown`, 'the fix is in and the tests pass': t`the fix is in and the tests pass`,
  'the reviewer says OK; changes go back to Fix and become a lesson': t`the reviewer says OK; changes go back to Fix and become a lesson`,
  'you have a short report of the cause and the fix': t`you have a short report of the cause and the fix`, 'the pull request is open': t`the pull request is open`,
  'the pull request is approved; changes go back to Fix and become a lesson': t`the pull request is approved; changes go back to Fix and become a lesson`, 'it is merged': t`it is merged`,
  'the plan is written down': t`the plan is written down`, 'you approve the plan': t`you approve the plan`, 'it is built and the tests pass': t`it is built and the tests pass`,
  'the reviewer says OK; changes go back to Build and become a lesson': t`the reviewer says OK; changes go back to Build and become a lesson`, 'you have a short report with screenshots': t`you have a short report with screenshots`,
  'the pull request is open and reviewed': t`the pull request is open and reviewed`,
});
export const stepText = (text: unknown) => { const value = String(text || ''); const known = defaultText(); return Object.hasOwn(known, value) ? known[value] : value; };
export const kindLabel = (kind: string) => kind === 'bug' ? t('Bug fix') : kind === 'feature' ? t('Plan or feature') : t('Everyday task');
