# public: the page

- Plain JavaScript with no build step; the phone shows the same files. Read `DESIGN.md` before changing how something looks.
- All visible text goes through `t('English')`, with Khmer in `i18n/km.json`.
- Escape with `esc` from `html.js`. Use `chat-pick.js` instead of `<select>` and `confirm.js` instead of `confirm()`.
- Pages fill the whole width. No personal, company, or agent names in shipped screens.
