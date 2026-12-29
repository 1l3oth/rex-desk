// Text shown on a page never carries a key: header values (also through cmd's ^ escapes), key=, token= values, a name with its password and known key shapes are cut.
const KNOWN = /\b(?:[a-z]{2,6}_(?:live|test)_|gh[pousr]_|github_pat_|glpat-|npm_|hf_|xox[abpr]-|sk-(?:ant-|proj-)?)[\w-]{6,}|\b(?:AKIA|ASIA)[A-Z0-9]{8,}|\bAIza[\w-]{16,}|\beyJ[\w-]{6,}(?:\.[\w-]+)*/g;
export const hideSecrets = cmd => String(cmd || '')
  .replace(/(authorization[\s^"']*[:=][\s^"']*(?:(?:bearer|basic|token)[\s^"']+)?)[^\s"'^]+/gi, '$1…')
  .replace(/\b(bearer|basic)(\s+)(?=\S*[\d=+/_.-])[\w.~+/=-]{6,}/gi, '$1$2…')
  .replace(/(\s(?:-u|--user)[\s=]+["']?[^\s:"']+:)[^\s"']+/g, '$1…')
  .replace(/(\s--?(?:password|passwd|pass|token|secret|api-?key)[\s=]+)[^\s"'&^]+/gi, '$1…')
  .replace(/((?:api[_-]?key|token|secret|password|key)\s*[=:]\s*)[^\s"'&^]+/gi, '$1…')
  .replace(KNOWN, '…');
