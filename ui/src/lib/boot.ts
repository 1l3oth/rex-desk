// Read before React draws: the start screen of index.html, so the desk can keep showing it until its first data arrives.
export const bootMarkup = document.querySelector('#root > .boot')?.innerHTML || '';
