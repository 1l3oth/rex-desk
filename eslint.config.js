// Lint for the server (src, scripts, test: Node) and the page scripts (public: browser). Run: npm run lint.
// Duplicate code is checked with jscpd: npm run dupes.
import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['node_modules/**', 'public/app/**', 'worktrees/**', '.local/**', '.local-dev/**', 'coverage/**', 'desktop/src-tauri/**'] },
  js.configs.recommended,
  {
    files: ['**/*.js', '**/*.mjs', '**/*.cjs'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: { ...globals.node } },
    rules: {
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none', ignoreRestSiblings: true }],
      'no-empty': ['error', { allowEmptyCatch: true }],
      // Stripping control characters (terminal colours, raw bytes) is deliberate in several places.
      'no-control-regex': 'off',
    },
  },
  // A turn's end returns from its finally on purpose: the turn is over whatever the try did.
  { files: ['src/coordinator.js'], rules: { 'no-unsafe-finally': 'off' } },
  { files: ['**/*.cjs'], languageOptions: { sourceType: 'commonjs', globals: { ...globals.node } } },
  { files: ['public/**/*.js'], languageOptions: { globals: { ...globals.browser, ...globals.serviceworker } } },
  // Page code that Playwright runs inside the browser.
  { files: ['test/**/*.js', 'scripts/**/*.js'], languageOptions: { globals: { ...globals.node, ...globals.browser } } },
];
