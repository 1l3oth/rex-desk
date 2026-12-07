# test

- Run with `npm run test:one -- test/<file>.test.js`. See `docs/TESTING.md`.
- Never start a real AI, model, or account. Use the fakes in `fixtures/` and `helpers.js`, and pass `createApp` a fake `runnerFactory`.
- Test what a person or caller sees, not how the code does it.
