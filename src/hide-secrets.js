// Text shown on a page never carries a key: header values (also through cmd's ^ escapes), key=, token= values and known key shapes are cut.
export const hideSecrets = cmd => String(cmd || '')
  .replace(/(authorization[\s^"']*[:=][\s^"']*(?:(?:bearer|basic|token)[\s^"']+)?)[^\s"'^]+/gi, '$1…')
  .replace(/((?:api[_-]?key|token|secret|password|key)\s*[=:]\s*)[^\s"'&^]+/gi, '$1…')
  .replace(/\b(?:[a-z]{2,6}_(?:live|test)_|gh[pousr]_|github_pat_|xox[abpr]-|sk-(?:ant-|proj-)?)[\w-]{6,}/gi, '…');
