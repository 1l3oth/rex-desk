# Contributing

New to the project? Start with [docs/ONBOARDING.md](docs/ONBOARDING.md).

## How changes reach master

- The owner's accounts, `1l3oth` and `DaraBoth`, push to `dev` first. Once CI on `dev` is green, the same commits go to `master`, and releases are built from `master`.
- Everyone else forks the repository and opens a pull request from the fork. GitHub accepts it into `master` only through a pull request whose CI check passes.
- CI runs `npm test` and `npm run test:browser` on Windows for every pull request and every push to `dev`, `release`, `hotfix`, or `master`, and lints first.
- The repository owner reviews and merges.

## A good pull request

- One change per pull request, small enough to review in one sitting.
- The template is filled in: what changes, why, and how you tested it, with screenshots for anything people see.
- New behavior comes with a test in `test/`. UI changes keep `scripts/browser-test.js` passing, and extend it when a flow changes.
- Docs follow behavior: `docs/MAP.md` for where code lives, README for features, `DESIGN.md` for UI, `PRODUCT.md` for product rules.
- Commit messages follow the existing history: `feat:`, `fix:`, `docs:`, `test:`, or `chore:`, then a plain sentence.
- Commits use your own Git identity, without AI co-author lines.

## Code

- Follow [docs/CODE-RULES.md](docs/CODE-RULES.md). Run `git config core.hooksPath .githooks` once, so each commit is checked before it is made.
- Match the surrounding code: Node 24 ES modules, no build step for `public/`, and the existing naming. Write a comment only for a reason the code cannot show.
- Dashboard text is plain English, written for someone who is not a developer.
- Dashboard text goes through `t()` and has a Khmer translation in `public/i18n/km.json`; `npm test` fails until it does. See [docs/i18n](docs/i18n/README.md).
- Keep secrets out of code, tests, logs, and screenshots. Keys belong in Settings, where they are encrypted; agents use test-account placeholders. `.local/` is never committed.
- Develop with a separate data folder (`REX_DATA_DIR`) and port (`PORT`), so tests and experiments never touch a real workspace.

## Security

Report security problems privately to the repository owner. Do not open a public issue for them.
