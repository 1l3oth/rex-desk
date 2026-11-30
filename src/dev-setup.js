// A development switch for Rex and the agents: REX_DEV_SKIP_SETUP=1 opens a dev or test copy straight into the normal
// screens, without the first-run "Connect your AI" setup and without the Rex Desk account sign-in. It saves nothing
// (tourDismissed stays as it is, so turning it off brings setup back) and fakes no AI. The installed app ignores it: its
// launcher sets REX_DESK_EXE and REX_DESK_VERSION, and a real user must always meet setup.
export function devSkipSetup(env = process.env) {
  return env.REX_DEV_SKIP_SETUP === '1' && !env.REX_DESK_EXE && !env.REX_DESK_VERSION;
}
