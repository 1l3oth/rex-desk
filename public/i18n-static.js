(function () {
  // Pages shown before the app loads keep their other languages inline: data-km="…", data-ko="…" (and -placeholder, -aria, -title).
  var code = 'en', known = { km: 1, ko: 1 };
  try { code = localStorage.getItem('rex-lang') || (navigator.language || '').slice(0, 2).toLowerCase(); } catch (e) { code = (navigator.language || '').slice(0, 2).toLowerCase(); }
  if (!known[code]) return;
  document.documentElement.lang = code;
  document.querySelectorAll('[data-' + code + ']').forEach(function (node) { node.innerHTML = node.getAttribute('data-' + code); });
  document.querySelectorAll('[data-' + code + '-placeholder]').forEach(function (node) { node.setAttribute('placeholder', node.getAttribute('data-' + code + '-placeholder')); });
  document.querySelectorAll('[data-' + code + '-aria]').forEach(function (node) { node.setAttribute('aria-label', node.getAttribute('data-' + code + '-aria')); });
  var title = document.documentElement.getAttribute('data-' + code + '-title');
  if (title) document.title = title;
})();
