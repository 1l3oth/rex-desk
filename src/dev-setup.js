// Dev switch: skips first-run setup and sign-in. Ignored by the installed app (its launcher sets REX_DESK_EXE).
export function devSkipSetup(env = process.env) {
  return env.REX_DEV_SKIP_SETUP === '1' && !env.REX_DESK_EXE && !env.REX_DESK_VERSION;
}
