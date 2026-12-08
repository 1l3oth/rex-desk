export function devSkipSetup(env = process.env) {
  return env.REX_DEV_SKIP_SETUP === '1' && !env.REX_DESK_EXE && !env.REX_DESK_VERSION;
}
