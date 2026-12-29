// The settings of a program that is the person's own: a terminal, a sign-in, their AI outside Rex Desk. What only Rex Desk and its
// agents get stays out. Marks of an AI agent or a build machine make many programs refuse to ask questions, and with our PORT a dev
// server would try Rex Desk's place.
const OURS = /^(?:REX_.*|PORT|NODE_TEST_CONTEXT|ELECTRON_RUN_AS_NODE|CLAUDECODE|CLAUDE_CODE_.*|CLAUDE_AGENT.*|CLAUDE_CONFIG_DIR|ANTHROPIC_.*|CODEX_.*|CURSOR_.*|AI_AGENT|AGENT|CI|CONTINUOUS_INTEGRATION|BUILD_NUMBER|GITHUB_ACTIONS)$/i;

export const personEnvironment = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([key]) => !OURS.test(key)));

// Windows names a setting in any case ("Path", "PATH"): the later one replaces the earlier one, never beside it.
export function withSettings(env, more) {
  const names = new Map(Object.keys(env).map(key => [key.toUpperCase(), key])), all = { ...env };
  for (const [key, value] of Object.entries(more)) { const old = names.get(key.toUpperCase()); if (old && old !== key) delete all[old]; all[key] = value; }
  return all;
}
