// Antigravity-style Project Files & Folder Explorer for Rex Desk
// Adds a clean Folder icon inside .side-head.stabs (next to Terminal) and inside .fw-wins (code panel header).
// Uses Rex Desk's native capture-phase [data-file-open] handler so clicking any file opens it in the right code panel.
(() => {
  'use strict';

  const PANEL_ID = 'rex-files-panel';
  const STORAGE_KEY = 'rexdesk.filesPanel.root';
  const INLINE_H_KEY = 'rexdesk.filesPanel.inlineH';
  const FILES_MINI_KEY = 'rexdesk.filesPanel.mini';
  const FOLDER_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
  const CHEV_SVG = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 4l4 4-4 4"/></svg>';
  const REFRESH_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>';
  const EXT_OPEN_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3h7v7"/><path d="M10 14L21 3"/><path d="M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5"/></svg>';
  const CLOSE_SVG = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
  const SEARCH_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>';
  const TERM_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 17l6-6-6-6M12 19h8"/></svg>';
  const REVIEW_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M9 14l2 2 4-4"/></svg>';
  const PLUG_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22v-5M9 8V2M15 8V2M18 8v5a6 6 0 0 1-12 0V8z"/></svg>';
  const INFO_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>';
  const FILE_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>';
  const PLUS_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
  const RAIL_TOGGLE_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><line x1="9" y1="4" x2="9" y2="20"/><rect x="3.9" y="4.9" width="4.2" height="14.2" rx="1.6" fill="currentColor" fill-opacity="0.3" stroke="none"/></svg>';
  const SIDE_TOGGLE_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><line x1="15" y1="4" x2="15" y2="20"/><rect x="15.9" y="4.9" width="4.2" height="14.2" rx="1.6" fill="currentColor" fill-opacity="0.3" stroke="none"/></svg>';
  const CLIP_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21.44 11.05l-8.49 8.49a5.5 5.5 0 0 1-7.78-7.78l8.49-8.49a3.5 3.5 0 0 1 4.95 4.95l-8.5 8.49a1.5 1.5 0 0 1-2.12-2.12l7.78-7.78"/></svg>';
  const AT_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8"/></svg>';
  const SLASH_BOX_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M9.5 15.5l5-7"/></svg>';
  const ROOM_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>';
  const USER_PLUS_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6M22 11h-6"/></svg>';
  const SCAN_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1"/><path d="M3 7v10a2 2 0 0 0 2 2h5"/><circle cx="17" cy="17" r="3"/><path d="M19.5 19.5L22 22"/></svg>';
  const MIC_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8"/></svg>';
  const MINI_KEY = 'rexdesk.rail.mini';
  const SIDE_MINI_KEY = 'rexdesk.side.mini';
  let railMini = false;
  let sideMini = false;
  let filesMini = false;
  try { railMini = localStorage.getItem(MINI_KEY) === '1'; } catch {}
  try { sideMini = localStorage.getItem(SIDE_MINI_KEY) === '1'; } catch {}
  try { filesMini = localStorage.getItem(FILES_MINI_KEY) === '1'; } catch {}
  let panelView = 'menu'; // 'menu' | 'files'

  const BADGES = {
    js: ['JS', '#e5c07b'], mjs: ['JS', '#e5c07b'], cjs: ['JS', '#e5c07b'],
    jsx: ['JX', '#61afef'], ts: ['TS', '#569cd6'], tsx: ['TX', '#569cd6'],
    py: ['PY', '#4ec9b0'], java: ['JV', '#f87171'], kt: ['KT', '#c586c0'],
    json: ['{}', '#e5c07b'], md: ['MD', '#93c5fd'], css: ['CS', '#7aa2f7'],
    scss: ['CS', '#c586c0'], html: ['HT', '#f59e0b'], htm: ['HT', '#f59e0b'],
    sql: ['SQ', '#6ee7b7'], yml: ['YM', '#f9a8d4'], yaml: ['YM', '#f9a8d4'],
    xml: ['XM', '#93c5fd'], sh: ['SH', '#86efac'], ps1: ['PS', '#60a5fa'],
    cmd: ['CM', '#a1a1aa'], bat: ['BT', '#a1a1aa'], txt: ['TX', '#94a3b8'],
    png: ['IM', '#c084fc'], jpg: ['IM', '#c084fc'], jpeg: ['IM', '#c084fc'],
    webp: ['IM', '#c084fc'], svg: ['SV', '#fbbf24'], pdf: ['PD', '#f87171'],
    wav: ['AU', '#34d399'], mp3: ['AU', '#34d399'], mp4: ['VD', '#f472b6'],
  };

  let roots = [];
  let currentRoot = '';
  let filterText = '';
  let rootsApiMissing = false;
  let localRootKey = '';
  const localFiles = new Map();
  let localFolderInput = null;
  const expanded = new Set();
  const dirCache = new Map();
  const loadingDirs = new Set();
  const truncatedDirs = new Set();
  let isOpen = false;
  let treeHost = null;
  let backdropEl = null;
  let pickerBtn = null;
  let pickerMenu = null;
  let pickerOpen = false;
  let searchInputEl = null;

  const SKIP_LOCAL_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'target', '__pycache__', '.venv', 'venv', '.next', '.gradle', '.cache']);

  function ensureLocalFolderPicker() {
    if (localFolderInput) return localFolderInput;
    localFolderInput = document.createElement('input');
    localFolderInput.type = 'file';
    localFolderInput.multiple = true;
    localFolderInput.hidden = true;
    localFolderInput.setAttribute('webkitdirectory', '');
    localFolderInput.setAttribute('directory', '');
    localFolderInput.addEventListener('change', () => {
      const files = Array.from(localFolderInput.files || []);
      localFolderInput.value = '';
      if (!files.length) return;
      loadLocalFolderFiles(files);
    });
    document.body.appendChild(localFolderInput);
    return localFolderInput;
  }

  function loadLocalFolderFiles(files) {
    const firstRel = files[0]?.webkitRelativePath || files[0]?.name || 'folder';
    const rootName = firstRel.split('/')[0] || 'folder';
    const rootKey = `local://${rootName}`;
    localRootKey = rootKey;
    localFiles.clear();
    for (const k of [...dirCache.keys()]) if (k.startsWith('local://')) dirCache.delete(k);
    for (const k of [...expanded]) if (k.startsWith('local://')) expanded.delete(k);

    const children = new Map();
    const ensureList = dir => {
      if (!children.has(dir)) children.set(dir, new Map());
      return children.get(dir);
    };
    ensureList(rootKey);

    let added = 0;
    for (const f of files) {
      if (added >= 1500) break;
      const rel = (f.webkitRelativePath || f.name || '').replace(/\\/g, '/');
      const parts = rel.split('/').filter(Boolean);
      if (parts.length < 2) continue;
      if (parts.some(p => SKIP_LOCAL_DIRS.has(p))) continue;
      let curDir = rootKey;
      for (let i = 1; i < parts.length - 1; i++) {
        const name = parts[i];
        const nextDir = `${curDir}/${name}`;
        ensureList(curDir).set(nextDir, { name, path: nextDir, dir: true, local: true });
        ensureList(nextDir);
        curDir = nextDir;
      }
      const fileName = parts[parts.length - 1];
      const fileKey = `${curDir}/${fileName}`;
      ensureList(curDir).set(fileKey, { name: fileName, path: fileKey, dir: false, local: true });
      localFiles.set(fileKey, f);
      added++;
    }

    for (const [dir, map] of children.entries()) {
      const list = [...map.values()].sort((a, b) => (a.dir !== b.dir ? (a.dir ? -1 : 1) : a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })));
      dirCache.set(dir, list);
    }

    if (!roots.some(r => r.path === rootKey)) {
      roots = [{ name: `${rootName} (local)`, path: rootKey, local: true }, ...roots];
    }
    currentRoot = rootKey;
    expanded.add(rootKey);
    populateRootSelect();
    panelView = 'files';
    syncPanelMode();
    renderTree();
  }

  function shortFolderName(p, fallback = '') {
    const clean = String(p || '').replace(/[\\/]+$/, '');
    const parts = clean.split(/[\\/]+/).filter(Boolean);
    return parts.pop() || fallback || clean;
  }

  function setPickerOpen(next) {
    pickerOpen = Boolean(next);
    if (pickerMenu) pickerMenu.hidden = !pickerOpen;
    if (pickerBtn) pickerBtn.setAttribute('aria-expanded', String(pickerOpen));
  }

  function populateRootSelect() {
    if (!pickerBtn || !pickerMenu) return;
    const active = roots.find(r => r.path === currentRoot) || roots[0] || null;
    const labelEl = pickerBtn.querySelector('.rxf-picker-label');
    if (labelEl) {
      labelEl.textContent = active
        ? (active.local ? active.name : shortFolderName(active.path, active.name))
        : 'Select folder…';
    }
    pickerBtn.title = active ? (active.local ? active.name : `${active.name} — ${active.path}`) : 'Choose project folder';

    pickerMenu.textContent = '';
    for (const r of roots) {
      const opt = document.createElement('button');
      opt.type = 'button';
      opt.className = `rxf-picker-opt${r.path === currentRoot ? ' on' : ''}`;
      opt.setAttribute('role', 'option');
      opt.setAttribute('aria-selected', String(r.path === currentRoot));
      opt.title = r.local ? r.name : `${r.name} — ${r.path}`;

      const ic = document.createElement('span');
      ic.className = 'rxf-picker-ic';
      ic.innerHTML = FOLDER_SVG;

      const txt = document.createElement('span');
      txt.className = 'rxf-picker-txt';
      const nm = document.createElement('span');
      nm.className = 'rxf-picker-name';
      nm.textContent = r.local ? r.name : shortFolderName(r.path, r.name);
      const sub = document.createElement('span');
      sub.className = 'rxf-picker-sub';
      sub.textContent = r.local ? 'Local browser folder' : r.path;
      txt.append(nm, sub);

      const chk = document.createElement('span');
      chk.className = 'rxf-picker-check';
      chk.textContent = r.path === currentRoot ? '✓' : '';

      opt.append(ic, txt, chk);
      opt.addEventListener('click', async e => {
        e.stopPropagation();
        setPickerOpen(false);
        currentRoot = r.path;
        try { localStorage.setItem(STORAGE_KEY, currentRoot); } catch {}
        expanded.clear();
        expanded.add(currentRoot);
        populateRootSelect();
        panelView = 'files';
        syncPanelMode();
        await refreshCurrent(false);
      });
      pickerMenu.appendChild(opt);
    }

    if (roots.length) {
      const sep = document.createElement('div');
      sep.className = 'rxf-picker-sep';
      pickerMenu.appendChild(sep);
    }
    const browse = document.createElement('button');
    browse.type = 'button';
    browse.className = 'rxf-picker-opt rxf-picker-browse';
    browse.innerHTML = `<span class="rxf-picker-ic">${PLUS_SVG}</span><span class="rxf-picker-txt"><span class="rxf-picker-name">Browse another folder…</span></span>`;
    browse.addEventListener('click', e => {
      e.stopPropagation();
      setPickerOpen(false);
      ensureLocalFolderPicker().click();
    });
    pickerMenu.appendChild(browse);
  }

  function revealFolder(folderPath) {
    if (!folderPath || folderPath.startsWith('local://')) return;
    fetch('/api/files/reveal', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: folderPath, how: 'folder' }),
    }).catch(() => {});
  }

  function guessRoomRoot(list) {
    const title = (document.querySelector('.stage-head h1')?.textContent || '').toLowerCase();
    if (title.includes('dubbing')) {
      const m = list.find(r => r.name.toLowerCase().includes('dubbing'));
      if (m) return m.path;
    }
    if (title.includes('koe') || title.includes('koupreng')) {
      const m = list.find(r => r.name.toLowerCase().includes('koupreng'));
      if (m) return m.path;
    }
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved && list.some(r => r.path === saved)) return saved;
    } catch {}
    return list.find(r => r.path.replace(/[\\/]+$/, '').length > 3)?.path || list[0]?.path || '';
  }

  async function loadRoots() {
    let list = [];
    const res = await fetch('/api/files/roots', { credentials: 'same-origin' });
    if (res.status === 404) {
      rootsApiMissing = true;
      const stRes = await fetch('/api/state', { credentials: 'same-origin' }).catch(() => null);
      const st = stRes && stRes.ok ? await stRes.json().catch(() => null) : null;
      const raw = [
        ...(Array.isArray(st?.config?.repositories) ? st.config.repositories : []),
        ...(Array.isArray(st?.repositories) ? st.repositories : []),
        ...(Array.isArray(st?.projects) ? st.projects : []),
      ];
      const seen = new Set();
      for (const item of raw) {
        const p = String(item?.path || item?.root || '').trim();
        if (!p) continue;
        const key = p.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        list.push({ name: item.name || item.slug || p.split(/[\\/]/).filter(Boolean).pop() || p, path: p });
      }
      if (localRootKey && dirCache.has(localRootKey)) {
        list = [{ name: `${localRootKey.replace(/^local:\/\//, '')} (local)`, path: localRootKey, local: true }, ...list];
      }
    } else if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    } else {
      rootsApiMissing = false;
      const data = await res.json();
      list = Array.isArray(data.roots) ? data.roots : [];
    }
    roots = list;
    const pick = guessRoomRoot(roots);
    if (!currentRoot || !roots.some(r => r.path === currentRoot)) currentRoot = pick;
    populateRootSelect();
  }

  async function fetchDir(dirPath, force = false) {
    if (dirPath.startsWith('local://')) return dirCache.get(dirPath) || [];
    if (!force && dirCache.has(dirPath)) return dirCache.get(dirPath);
    const res = await fetch(`/api/files/tree?path=${encodeURIComponent(dirPath)}`, { credentials: 'same-origin' });
    if (res.status === 404) {
      rootsApiMissing = true;
      const err = new Error('NO_TREE_API');
      err.code = 'NO_TREE_API';
      throw err;
    }
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try { const j = await res.json(); if (j?.error) msg = j.error; } catch {}
      throw new Error(msg);
    }
    const data = await res.json();
    const entries = Array.isArray(data.entries) ? data.entries : [];
    dirCache.set(dirPath, entries);
    if (data.truncated) truncatedDirs.add(dirPath);
    else truncatedDirs.delete(dirPath);
    return entries;
  }

  function makeBadge(name) {
    const dot = name.lastIndexOf('.');
    const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
    const info = BADGES[ext] || ['··', '#71717a'];
    const span = document.createElement('span');
    span.className = 'rxf-badge';
    span.textContent = info[0];
    span.style.color = info[1];
    return span;
  }

  let draggingEntry = null;
  let isFlushingChips = false;
  const pendingChips = new WeakMap();

  function formatEntryPath(entry) {
    const raw = String(entry?.path || '');
    const sep = raw.includes('\\') ? '\\' : '/';
    return entry?.dir && !/[\\/]$/.test(raw) ? `${raw}${sep}` : raw;
  }

  function getChips(box) {
    if (!box) return [];
    let list = pendingChips.get(box);
    if (!list) {
      list = [];
      pendingChips.set(box, list);
    }
    return list;
  }

  function renderCtxChips(box) {
    if (!box) return;
    const list = getChips(box);
    let tray = box.querySelector(':scope > .rex-ctx-chips');
    if (!list.length) {
      if (tray) tray.remove();
      return;
    }
    if (!tray) {
      tray = document.createElement('div');
      tray.className = 'rex-ctx-chips';
      tray.setAttribute('aria-label', 'Attached folders and files');
      const draft = box.querySelector(':scope > textarea');
      if (draft) box.insertBefore(tray, draft);
      else box.prepend(tray);
    }
    tray.textContent = '';
    for (let i = 0; i < list.length; i++) {
      const entry = list[i];
      const chip = document.createElement('span');
      chip.className = `rex-ctx-chip${entry.dir ? ' is-dir' : ' is-file'}`;
      chip.title = formatEntryPath(entry);
      const ico = document.createElement('span');
      ico.className = 'rex-ctx-chip-ic';
      ico.setAttribute('aria-hidden', 'true');
      ico.innerHTML = entry.dir ? FOLDER_SVG : FILE_SVG;
      const lbl = document.createElement('span');
      lbl.className = 'rex-ctx-chip-name';
      lbl.textContent = entry.name || shortFolderName(entry.path, entry.path);
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'rex-ctx-chip-x';
      rm.title = `Remove ${lbl.textContent}`;
      rm.setAttribute('aria-label', `Remove ${lbl.textContent}`);
      rm.innerHTML = CLOSE_SVG;
      rm.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
        list.splice(i, 1);
        renderCtxChips(box);
      });
      chip.append(ico, lbl, rm);
      tray.appendChild(chip);
    }
  }

  function addCtxChip(box, entry) {
    if (!box || !entry?.path) return false;
    const list = getChips(box);
    const key = String(entry.path).toLowerCase();
    const existingIdx = list.findIndex(item => String(item.path).toLowerCase() === key);
    if (existingIdx >= 0) {
      const el = box.querySelectorAll('.rex-ctx-chip')[existingIdx];
      if (el) {
        el.classList.remove('rex-ctx-pulse');
        void el.offsetWidth;
        el.classList.add('rex-ctx-pulse');
      }
      box.querySelector('textarea')?.focus();
      return true;
    }
    list.push({ path: entry.path, name: entry.name || shortFolderName(entry.path, entry.path), dir: Boolean(entry.dir) });
    renderCtxChips(box);
    box.querySelector('textarea')?.focus();
    return true;
  }

  function setNativeDraftValue(draft, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    if (setter) setter.call(draft, value);
    else draft.value = value;
    draft.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function flushChipsAndSend(box, draft) {
    const list = getChips(box);
    if (!list.length || !draft) return false;
    const prefix = list.map(formatEntryPath).join(' ');
    const current = draft.value || '';
    const merged = current.trim() ? `${prefix}\n${current}` : prefix;
    list.length = 0;
    renderCtxChips(box);
    setNativeDraftValue(draft, merged);
    setTimeout(() => {
      const btn = box.querySelector('button.send-btn[data-action="send"]');
      if (!btn || btn.disabled) return;
      isFlushingChips = true;
      try { btn.click(); } finally { isFlushingChips = false; }
    }, 16);
    return true;
  }

  function clearDropHighlights() {
    document.querySelectorAll('.box2.rex-drop-over').forEach(el => el.classList.remove('rex-drop-over'));
    document.querySelectorAll('.rxf-row.rxf-dragging').forEach(el => el.classList.remove('rxf-dragging'));
  }

  function isPathDrag(e) {
    if (draggingEntry) return true;
    const types = e.dataTransfer?.types;
    return Boolean(types && Array.from(types).includes('application/x-rex-path'));
  }

  document.addEventListener('dragover', e => {
    if (!isPathDrag(e)) return;
    const box = e.target?.closest?.('.box2');
    if (!box) {
      document.querySelectorAll('.box2.rex-drop-over').forEach(el => el.classList.remove('rex-drop-over'));
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    document.querySelectorAll('.box2.rex-drop-over').forEach(el => { if (el !== box) el.classList.remove('rex-drop-over'); });
    box.classList.add('rex-drop-over');
  }, true);

  document.addEventListener('dragleave', e => {
    const box = e.target?.closest?.('.box2.rex-drop-over');
    if (box && (!e.relatedTarget || !box.contains(e.relatedTarget))) {
      box.classList.remove('rex-drop-over');
    }
  }, true);

  document.addEventListener('drop', e => {
    if (!isPathDrag(e)) return;
    const box = e.target?.closest?.('.box2');
    let payload = draggingEntry;
    if (!payload) {
      try { payload = JSON.parse(e.dataTransfer?.getData('application/x-rex-path') || 'null'); } catch {}
    }
    clearDropHighlights();
    draggingEntry = null;
    if (!box || !payload?.path) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    addCtxChip(box, payload);
  }, true);

  document.addEventListener('dragend', () => {
    draggingEntry = null;
    clearDropHighlights();
  }, true);

  document.addEventListener('keydown', e => {
    if (isFlushingChips || e.key !== 'Enter' || e.shiftKey || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    const draft = e.target;
    if (!draft || draft.tagName !== 'TEXTAREA') return;
    const box = draft.closest('.box2');
    if (!box || !getChips(box).length) return;
    if (document.querySelector('.rex-mention-card:not([hidden])') || box.querySelector('.pop-menu, [role="listbox"]')) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    flushChipsAndSend(box, draft);
  }, true);

  document.addEventListener('click', e => {
    if (isFlushingChips) return;
    const btn = e.target?.closest?.('button.send-btn[data-action="send"]');
    if (!btn) return;
    const box = btn.closest('.box2');
    const draft = box?.querySelector('textarea');
    if (!box || !draft || !getChips(box).length) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    flushChipsAndSend(box, draft);
  }, true);

  function makeRow({ entry, depth, isRoot = false }) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = entry.dir
      ? `rxf-row rxf-dir${isRoot ? ' rxf-root-row' : ''}`
      : 'rxf-row rxf-file';
    row.style.paddingLeft = `${8 + depth * 14}px`;
    row.title = entry.path;
    if (entry.path && !entry.error && !entry.local) {
      row.draggable = true;
      row.title = `${entry.path}\n(Drag into message box to attach)`;
      row.addEventListener('dragstart', e => {
        draggingEntry = { path: entry.path, name: entry.name, dir: Boolean(entry.dir) };
        row.classList.add('rxf-dragging');
        if (e.dataTransfer) {
          try { e.dataTransfer.setData('application/x-rex-path', JSON.stringify(draggingEntry)); } catch {}
          try { e.dataTransfer.setData('text/plain', entry.path); } catch {}
          e.dataTransfer.effectAllowed = 'copy';
        }
      });
    }

    if (depth > 0) {
      for (let i = 0; i < depth; i++) {
        const g = document.createElement('span');
        g.className = 'rxf-guide';
        g.style.left = `${14 + i * 14}px`;
        g.setAttribute('aria-hidden', 'true');
        row.appendChild(g);
      }
    }

    if (entry.dir) {
      const open = expanded.has(entry.path);
      const chev = document.createElement('span');
      chev.className = `rxf-chev${open ? ' open' : ''}`;
      chev.innerHTML = CHEV_SVG;
      row.appendChild(chev);
      if (!isRoot) {
        const ico = document.createElement('span');
        ico.className = 'rxf-fico';
        ico.innerHTML = FOLDER_SVG;
        row.appendChild(ico);
      }
      const lbl = document.createElement('span');
      lbl.className = 'rxf-name';
      lbl.textContent = entry.name;
      row.appendChild(lbl);
      row.addEventListener('click', async () => {
        if (expanded.has(entry.path)) {
          expanded.delete(entry.path);
          renderTree();
          return;
        }
        expanded.add(entry.path);
        if (!dirCache.has(entry.path) && !entry.local) {
          loadingDirs.add(entry.path);
          renderTree();
          try { await fetchDir(entry.path); } catch (err) {
            dirCache.set(entry.path, [{ name: `(Error: ${err.message})`, path: '', dir: false, error: true }]);
          } finally {
            loadingDirs.delete(entry.path);
          }
        }
        renderTree();
      });
    } else if (entry.error) {
      row.disabled = true;
      row.className = 'rxf-row rxf-err';
      const lbl = document.createElement('span');
      lbl.className = 'rxf-name';
      lbl.textContent = entry.name;
      row.appendChild(lbl);
    } else {
      if (!entry.local) row.setAttribute('data-file-open', entry.path);
      row.appendChild(makeBadge(entry.name));
      const lbl = document.createElement('span');
      lbl.className = 'rxf-name';
      lbl.textContent = entry.name;
      row.appendChild(lbl);
      row.addEventListener('click', async () => {
        row.classList.add('rxf-active');
        treeHost?.querySelectorAll('.rxf-active').forEach(el => { if (el !== row) el.classList.remove('rxf-active'); });
        if (entry.local) {
          const f = localFiles.get(entry.path);
          if (!f || !treeHost) return;
          treeHost.querySelector('.rxf-preview')?.remove();
          const wrap = document.createElement('div');
          wrap.className = 'rxf-preview';
          const hdr = document.createElement('div');
          hdr.className = 'rxf-preview-head';
          const nm = document.createElement('span');
          nm.textContent = entry.name;
          const x = document.createElement('button');
          x.type = 'button';
          x.className = 'rxf-ic';
          x.innerHTML = CLOSE_SVG;
          x.addEventListener('click', () => wrap.remove());
          hdr.append(nm, x);
          const pre = document.createElement('pre');
          pre.className = 'rxf-preview-body';
          if (f.size > 200 * 1024) pre.textContent = `File is ${Math.round(f.size / 1024)} KB (too large for inline preview).`;
          else {
            try { pre.textContent = await f.text(); } catch { pre.textContent = 'Could not read file.'; }
          }
          wrap.append(hdr, pre);
          treeHost.prepend(wrap);
        } else if (window.innerWidth < 1180) {
          setTimeout(() => setOpen(false), 0);
        }
      });
    }
    return row;
  }

  function matchesFilter(entry, q) {
    if (!q) return true;
    return entry.name.toLowerCase().includes(q) || entry.path.toLowerCase().includes(q);
  }

  function appendNodes(parentEl, dirPath, depth, q) {
    if (loadingDirs.has(dirPath)) {
      const load = document.createElement('div');
      load.className = 'rxf-sub-note';
      load.style.paddingLeft = `${14 + depth * 14}px`;
      load.textContent = 'Loading…';
      parentEl.appendChild(load);
      return 1;
    }
    const entries = dirCache.get(dirPath) || [];
    let shown = 0;
    for (const entry of entries) {
      if (entry.dir) {
        const isExp = expanded.has(entry.path);
        if (!q || matchesFilter(entry, q) || (isExp && hasMatchingDescendant(entry.path, q))) {
          parentEl.appendChild(makeRow({ entry, depth }));
          shown++;
          if (isExp) shown += appendNodes(parentEl, entry.path, depth + 1, q);
        }
      } else if (!q || matchesFilter(entry, q)) {
        parentEl.appendChild(makeRow({ entry, depth }));
        shown++;
      }
    }
    if (!q && truncatedDirs.has(dirPath)) {
      const more = document.createElement('div');
      more.className = 'rxf-sub-note';
      more.style.paddingLeft = `${14 + depth * 14}px`;
      more.textContent = 'Showing first 400 items…';
      parentEl.appendChild(more);
    }
    return shown;
  }

  function hasMatchingDescendant(dirPath, q) {
    const entries = dirCache.get(dirPath) || [];
    for (const entry of entries) {
      if (matchesFilter(entry, q)) return true;
      if (entry.dir && expanded.has(entry.path) && hasMatchingDescendant(entry.path, q)) return true;
    }
    return false;
  }

  function renderNoTreeFallback() {
    if (!treeHost) return;
    treeHost.textContent = '';
    const pickBtn = document.createElement('button');
    pickBtn.type = 'button';
    pickBtn.className = 'rxf-action-btn';
    pickBtn.innerHTML = `${FOLDER_SVG}<span>Browse folder on this computer…</span>`;
    pickBtn.addEventListener('click', () => ensureLocalFolderPicker().click());
    treeHost.appendChild(pickBtn);

    const diskRoots = roots.filter(r => !r.local);
    if (diskRoots.length) {
      const note = document.createElement('p');
      note.className = 'rxf-note';
      note.textContent = 'Configured projects (click to open in Explorer, or pick a folder above to browse files here):';
      treeHost.appendChild(note);
      for (const r of diskRoots) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'rxf-row rxf-dir';
        row.style.paddingLeft = '10px';
        row.title = `Open ${r.path} in Explorer`;
        row.innerHTML = `<span class="rxf-fico">${FOLDER_SVG}</span><span class="rxf-name"></span>`;
        row.querySelector('.rxf-name').textContent = r.name;
        row.addEventListener('click', () => revealFolder(r.path));
        treeHost.appendChild(row);
      }
    } else {
      const note = document.createElement('p');
      note.className = 'rxf-note';
      note.textContent = 'Live disk tree API runs on Rex Desk :4317. Pick a folder above to browse files right here on :4318.';
      treeHost.appendChild(note);
    }
  }

  function renderTree() {
    if (!treeHost) return;
    treeHost.textContent = '';
    if (rootsApiMissing && (!currentRoot || !currentRoot.startsWith('local://'))) {
      renderNoTreeFallback();
      return;
    }
    if (!currentRoot) {
      renderNoTreeFallback();
      return;
    }
    const q = filterText.trim().toLowerCase();
    const active = roots.find(r => r.path === currentRoot);
    const rootName = active?.local ? active.name.replace(/\s*\(local\)$/, '') : shortFolderName(currentRoot, active?.name || currentRoot);
    const rootEntry = { name: rootName, path: currentRoot, dir: true, local: Boolean(active?.local) };
    if (!expanded.has(currentRoot) && !dirCache.has(currentRoot) && !loadingDirs.has(currentRoot)) {
      expanded.add(currentRoot);
    }
    treeHost.appendChild(makeRow({ entry: rootEntry, depth: 0, isRoot: true }));
    if (expanded.has(currentRoot) || q) {
      const count = appendNodes(treeHost, currentRoot, 1, q);
      if (!count) {
        const p = document.createElement('p');
        p.className = 'rxf-empty';
        p.textContent = q ? 'No matching files in opened folders.' : 'Empty folder.';
        treeHost.appendChild(p);
      }
    }
  }

  async function refreshCurrent(force = false) {
    if (!treeHost) return;
    if (force && !currentRoot?.startsWith('local://')) {
      dirCache.clear();
      truncatedDirs.clear();
    }
    if (currentRoot?.startsWith('local://')) {
      expanded.add(currentRoot);
      renderTree();
      return;
    }
    if (rootsApiMissing || !currentRoot) {
      renderNoTreeFallback();
      return;
    }
    expanded.add(currentRoot);
    loadingDirs.add(currentRoot);
    renderTree();
    try {
      await fetchDir(currentRoot, force);
      for (const dir of [...expanded]) {
        if (dir !== currentRoot && force && !dir.startsWith('local://')) await fetchDir(dir, true).catch(() => {});
      }
    } catch (err) {
      if (err?.code === 'NO_TREE_API') {
        loadingDirs.delete(currentRoot);
        renderNoTreeFallback();
        return;
      }
      loadingDirs.delete(currentRoot);
      treeHost.textContent = '';
      const p = document.createElement('p');
      p.className = 'rxf-empty';
      p.textContent = `Could not list folder: ${err.message}`;
      treeHost.appendChild(p);
      return;
    } finally {
      loadingDirs.delete(currentRoot);
    }
    renderTree();
  }

  function findSideAnchor() {
    // Never dock inline behind an open code viewer (at <981px .side stays rendered behind floating .fw).
    const fwOpen = Boolean(document.querySelector('body:not(.fw-alone) > section.fw:not(.hidden):not(.big)'));
    if (fwOpen) return null;
    const bar = document.querySelector('.side.on .side-head.stabs') || document.querySelector('.side-head.stabs');
    if (!bar || !bar.parentElement) return null;
    const rect = bar.getBoundingClientRect();
    if (rect.width < 120) return null;
    return bar;
  }

  function placePanel(panel) {
    const anchor = findSideAnchor();
    if (anchor) {
      panel.classList.add('rxf-inline');
      if (panel.parentElement !== anchor.parentElement || panel.previousElementSibling !== anchor) {
        anchor.insertAdjacentElement('afterend', panel);
      }
      document.body.classList.toggle('rxf-inline-open', isOpen);
      return true;
    }
    panel.classList.remove('rxf-inline');
    if (panel.parentElement !== document.body) document.body.appendChild(panel);
    document.body.classList.remove('rxf-inline-open');
    return false;
  }

  function clickSideTab(matchRe) {
    const tabs = [...document.querySelectorAll('.side-head.stabs .stab')].filter(btn =>
      !btn.classList.contains('rex-term-toggle') &&
      !btn.classList.contains('rex-files-toggle') &&
      !btn.classList.contains('rex-side-toggle')
    );
    const hit = tabs.find(btn => {
      const txt = `${btn.textContent || ''} ${btn.getAttribute('title') || ''} ${btn.getAttribute('aria-label') || ''}`.toLowerCase();
      return matchRe.test(txt);
    });
    if (hit) {
      setOpen(false);
      hit.click();
      return true;
    }
    return false;
  }

  function applyFilesMini(next) {
    filesMini = Boolean(next);
    try { localStorage.setItem(FILES_MINI_KEY, filesMini ? '1' : '0'); } catch {}
    document.body.classList.toggle('rxf-files-mini', filesMini);
    const panel = document.getElementById(PANEL_ID);
    if (panel) {
      panel.classList.toggle('rxf-mini', filesMini);
      const btn = panel.querySelector('.rxf-fold-toggle');
      if (btn) {
        const lbl = filesMini ? 'Expand files panel' : 'Collapse files panel';
        btn.title = lbl;
        btn.setAttribute('aria-label', lbl);
        btn.setAttribute('aria-pressed', String(filesMini));
      }
      const miniLbl = panel.querySelector('.rxf-mini-label');
      if (miniLbl) {
        const active = roots.find(r => r.path === currentRoot);
        miniLbl.textContent = active ? (active.local ? active.name.replace(/\s*\(local\)$/, '') : shortFolderName(active.path, active.name)) : 'Files';
      }
    }
    syncPanelMode();
    syncButtonStates();
    if (typeof positionSplitters === 'function') positionSplitters();
  }

  function syncPanelMode() {
    const panel = document.getElementById(PANEL_ID);
    if (!panel) return;
    const showFiles = panelView === 'files' || Boolean(filterText.trim());
    panel.dataset.view = showFiles ? 'files' : 'menu';
    panel.classList.toggle('rxf-mini', filesMini);
    document.body.classList.toggle('rxf-files-mini', isOpen && filesMini);
    if (!showFiles || filesMini) setPickerOpen(false);
    if (searchInputEl) {
      const ph = showFiles ? 'Filter files…' : 'Search files or open a panel…';
      if (searchInputEl.placeholder !== ph) searchInputEl.placeholder = ph;
      searchInputEl.setAttribute('aria-label', ph);
    }
    const menu = panel.querySelector('.rxf-quick');
    const bar = panel.querySelector('.rxf-controls');
    const hSplit = panel.querySelector('.rxf-h-split');
    const miniLbl = panel.querySelector('.rxf-mini-label');
    if (miniLbl) {
      const active = roots.find(r => r.path === currentRoot);
      miniLbl.textContent = active ? (active.local ? active.name.replace(/\s*\(local\)$/, '') : shortFolderName(active.path, active.name)) : 'Files';
    }
    if (menu) menu.hidden = showFiles || filesMini;
    if (bar) bar.hidden = !showFiles || filesMini;
    if (treeHost) treeHost.hidden = !showFiles || filesMini;
    if (hSplit) hSplit.hidden = !showFiles || filesMini || !panel.classList.contains('rxf-inline');
    if (showFiles && !filesMini && panel.classList.contains('rxf-inline')) applySavedInlineHeight(panel);
  }

  function applySavedInlineHeight(panel) {
    if (!panel) return;
    try {
      const saved = Number(localStorage.getItem(INLINE_H_KEY));
      if (Number.isFinite(saved) && saved >= 112) {
        const maxH = Math.max(200, (panel.parentElement?.clientHeight || window.innerHeight) - 96);
        panel.style.setProperty('--rxf-inline-h', `${Math.max(112, Math.min(maxH, Math.round(saved)))}px`);
      }
    } catch {}
  }

  function ensurePanel() {
    let panel = document.getElementById(PANEL_ID);
    if (panel) return panel;

    panel = document.createElement('aside');
    panel.id = PANEL_ID;
    panel.className = 'rxf-panel';
    panel.setAttribute('aria-label', 'Quick Open & Project Files');
    panel.hidden = true;

    const topRow = document.createElement('div');
    topRow.className = 'rxf-search-row';

    const searchWrap = document.createElement('div');
    searchWrap.className = 'rxf-search-wrap';
    const searchIcon = document.createElement('span');
    searchIcon.className = 'rxf-search-ico';
    searchIcon.innerHTML = SEARCH_SVG;
    const search = document.createElement('input');
    searchInputEl = search;
    search.type = 'search';
    search.className = 'rxf-search';
    search.placeholder = 'Search files or open a panel…';
    search.setAttribute('aria-label', 'Search files or open a panel');
    search.addEventListener('input', () => {
      filterText = search.value;
      if (filterText.trim() && panelView !== 'files') panelView = 'files';
      syncPanelMode();
      renderTree();
    });
    search.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (pickerOpen) { setPickerOpen(false); return; }
        if (filterText) { filterText = ''; search.value = ''; syncPanelMode(); return; }
        if (panelView === 'files') { panelView = 'menu'; syncPanelMode(); return; }
        setOpen(false);
      }
    });
    searchWrap.append(searchIcon, search);

    const actions = document.createElement('div');
    actions.className = 'rxf-actions';

    const btnRefresh = document.createElement('button');
    btnRefresh.type = 'button';
    btnRefresh.className = 'rxf-ic';
    btnRefresh.title = 'Refresh files';
    btnRefresh.setAttribute('aria-label', 'Refresh files');
    btnRefresh.innerHTML = REFRESH_SVG;
    btnRefresh.addEventListener('click', () => {
      panelView = 'files';
      syncPanelMode();
      refreshCurrent(true);
    });

    const btnClose = document.createElement('button');
    btnClose.type = 'button';
    btnClose.className = 'rxf-ic';
    btnClose.title = 'Close panel';
    btnClose.setAttribute('aria-label', 'Close panel');
    btnClose.innerHTML = CLOSE_SVG;
    btnClose.addEventListener('click', () => setOpen(false));

    const btnFold = document.createElement('button');
    btnFold.type = 'button';
    btnFold.className = 'rxf-ic rxf-fold-toggle';
    const foldLabel = filesMini ? 'Expand files panel' : 'Collapse files panel';
    btnFold.title = foldLabel;
    btnFold.setAttribute('aria-label', foldLabel);
    btnFold.setAttribute('aria-pressed', String(filesMini));
    btnFold.innerHTML = RAIL_TOGGLE_SVG;
    btnFold.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      applyFilesMini(!filesMini);
    });

    const miniChip = document.createElement('button');
    miniChip.type = 'button';
    miniChip.className = 'rxf-mini-chip';
    miniChip.title = 'Expand files panel';
    miniChip.innerHTML = `<span class="rxf-picker-ic">${FOLDER_SVG}</span><span class="rxf-mini-label">Files</span>`;
    miniChip.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      applyFilesMini(false);
    });

    actions.append(btnRefresh, btnClose, btnFold);
    topRow.append(miniChip, searchWrap, actions);

    // Antigravity-style Quick Launcher menu
    const quick = document.createElement('div');
    quick.className = 'rxf-quick';
    const quickItems = [
      { label: 'Review', hint: 'Changes & worktrees', icon: REVIEW_SVG, run: () => { if (!clickSideTab(/worktree|change|review|diff|git/)) { panelView = 'files'; syncPanelMode(); } } },
      { label: 'Open Folder', hint: 'Browse project folders', icon: FOLDER_SVG, run: async () => {
        panelView = 'files';
        syncPanelMode();
        if (!roots.length) {
          try { await loadRoots(); } catch { renderNoTreeFallback(); return; }
        }
        await refreshCurrent(false);
      } },
      { label: 'Plugins', hint: 'Connectors & MCP', icon: PLUG_SVG, chevron: true, run: () => { setOpen(false); if (typeof window.__rexCtx?.open === 'function') window.__rexCtx.open('settings', 'connectors'); else location.hash = '#/settings'; } },
    ];
    for (const item of quickItems) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'rxf-qrow';
      btn.innerHTML = `<span class="rxf-qico">${item.icon}</span><span class="rxf-qlabel">${item.label}</span><span class="rxf-qhint">${item.hint}</span>${item.chevron ? `<span class="rxf-qchev">${CHEV_SVG}</span>` : ''}`;
      btn.addEventListener('click', item.run);
      quick.appendChild(btn);
    }

    const bar = document.createElement('div');
    bar.className = 'rxf-controls';
    const barRow = document.createElement('div');
    barRow.className = 'rxf-bar-row';
    const btnBack = document.createElement('button');
    btnBack.type = 'button';
    btnBack.className = 'rxf-back';
    btnBack.title = 'Back to quick menu';
    btnBack.innerHTML = `${CHEV_SVG}<span>Menu</span>`;
    btnBack.addEventListener('click', () => {
      filterText = '';
      search.value = '';
      panelView = 'menu';
      syncPanelMode();
    });
    const pickerWrap = document.createElement('div');
    pickerWrap.className = 'rxf-picker';
    pickerBtn = document.createElement('button');
    pickerBtn.type = 'button';
    pickerBtn.className = 'rxf-picker-btn';
    pickerBtn.setAttribute('aria-haspopup', 'listbox');
    pickerBtn.setAttribute('aria-expanded', 'false');
    pickerBtn.innerHTML = `<span class="rxf-picker-ic">${FOLDER_SVG}</span><span class="rxf-picker-label">Select folder…</span><span class="rxf-picker-chev">${CHEV_SVG}</span>`;
    pickerBtn.addEventListener('click', e => {
      e.stopPropagation();
      setPickerOpen(!pickerOpen);
    });
    pickerMenu = document.createElement('div');
    pickerMenu.className = 'rxf-picker-menu';
    pickerMenu.setAttribute('role', 'listbox');
    pickerMenu.setAttribute('aria-label', 'Project folders');
    pickerMenu.hidden = true;
    pickerWrap.append(pickerBtn, pickerMenu);
    document.addEventListener('click', e => {
      if (pickerOpen && !e.target?.closest?.('.rxf-picker')) setPickerOpen(false);
    }, true);
    barRow.append(btnBack, pickerWrap);
    bar.append(barRow);

    treeHost = document.createElement('div');
    treeHost.className = 'rxf-tree';

    const hSplit = document.createElement('div');
    hSplit.className = 'rxf-h-split';
    hSplit.setAttribute('role', 'separator');
    hSplit.setAttribute('aria-orientation', 'horizontal');
    hSplit.setAttribute('aria-label', 'Resize files panel height');
    hSplit.title = 'Drag up or down to resize (double-click to reset)';
    hSplit.hidden = true;
    hSplit.addEventListener('dblclick', e => {
      e.preventDefault();
      panel.style.removeProperty('--rxf-inline-h');
      try { localStorage.removeItem(INLINE_H_KEY); } catch {}
    });
    hSplit.addEventListener('pointerdown', e => {
      if (e.button !== 0 || !panel.classList.contains('rxf-inline')) return;
      e.preventDefault();
      e.stopPropagation();
      const startY = e.clientY;
      const rect = panel.getBoundingClientRect();
      const zoom = rect.height / (panel.offsetHeight || 1) || 1;
      const startH = panel.offsetHeight || Math.round(rect.height / zoom);
      const sideHost = panel.closest('.side') || panel.parentElement;
      const sideRect = sideHost?.getBoundingClientRect();
      const maxH = Math.max(200, Math.round(((sideRect?.height || window.innerHeight) / zoom) - 96));
      let lastH = startH;

      hSplit.classList.add('active');
      document.body.classList.add('rex-resizing-y');
      hSplit.setPointerCapture?.(e.pointerId);

      const onMove = ev => {
        const dy = (ev.clientY - startY) / zoom;
        lastH = Math.max(112, Math.min(maxH, Math.round(startH + dy)));
        panel.style.setProperty('--rxf-inline-h', `${lastH}px`);
      };
      const onUp = () => {
        hSplit.classList.remove('active');
        document.body.classList.remove('rex-resizing-y');
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        try { localStorage.setItem(INLINE_H_KEY, String(lastH)); } catch {}
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });

    panel.append(topRow, quick, bar, treeHost, hSplit);
    placePanel(panel);
    syncPanelMode();
    return panel;
  }

  function setHidden(el, next) {
    if (el && el.hidden !== Boolean(next)) el.hidden = Boolean(next);
  }

  function ensureBackdrop() {
    if (backdropEl && document.contains(backdropEl)) return backdropEl;
    backdropEl = document.createElement('div');
    backdropEl.className = 'rxf-backdrop';
    backdropEl.hidden = true;
    backdropEl.addEventListener('click', () => setOpen(false));
    document.body.appendChild(backdropEl);
    return backdropEl;
  }

  function syncButtonStates() {
    document.querySelectorAll('.rex-files-toggle').forEach(btn => {
      if (btn.classList.contains('on') !== isOpen) btn.classList.toggle('on', isOpen);
      const want = String(isOpen);
      if (btn.getAttribute('aria-pressed') !== want) btn.setAttribute('aria-pressed', want);
    });
    const panel = document.getElementById(PANEL_ID);
    const inline = Boolean(panel?.classList.contains('rxf-inline'));
    const fixedOpen = isOpen && !inline;
    if (document.body.classList.contains('rxf-open') !== fixedOpen) {
      document.body.classList.toggle('rxf-open', fixedOpen);
    }
    if (document.body.classList.contains('rxf-inline-open') !== (isOpen && inline)) {
      document.body.classList.toggle('rxf-inline-open', isOpen && inline);
    }
    const fwOpen = Boolean(document.querySelector('body:not(.fw-alone) > section.fw:not(.hidden):not(.big)'));
    const showBackdrop = fixedOpen && !filesMini && fwOpen && window.innerWidth < 1180;
    const bd = showBackdrop ? ensureBackdrop() : backdropEl;
    if (bd && bd.hidden !== !showBackdrop) bd.hidden = !showBackdrop;
  }

  async function setOpen(next, mode) {
    const panel = ensurePanel();
    if (mode) panelView = mode;
    isOpen = Boolean(next);
    if (isOpen && filesMini && mode) applyFilesMini(false);
    placePanel(panel);
    panel.hidden = !isOpen;
    syncPanelMode();
    syncButtonStates();
    if (isOpen && !filesMini) {
      requestAnimationFrame(() => panel.querySelector('.rxf-search')?.focus());
      try {
        await loadRoots();
        await refreshCurrent(false);
      } catch (err) {
        if (treeHost) {
          treeHost.textContent = '';
          const p = document.createElement('p');
          p.className = 'rxf-empty';
          p.textContent = `Could not load projects: ${err.message}`;
          treeHost.appendChild(p);
        }
      }
    }
    positionSplitters();
  }

  function makeToggleBtn(cls) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `${cls} rex-files-toggle`;
    btn.title = 'Files & Folders';
    btn.setAttribute('aria-label', 'Open project files and folders');
    btn.setAttribute('aria-pressed', String(isOpen));
    btn.innerHTML = FOLDER_SVG;
    btn.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      if (sideMini) {
        applySideMini(false);
        setOpen(true);
        return;
      }
      setOpen(!isOpen);
    });
    return btn;
  }

  function syncBreadcrumbs() {
    document.querySelectorAll('.fw-bar .fw-path').forEach(pathBtn => {
      const fullPath = (pathBtn.textContent || '').trim();
      const bar = pathBtn.parentElement;
      if (!bar || !fullPath) return;
      let crumbs = bar.querySelector('.rxf-crumbs');
      if (!crumbs) {
        crumbs = document.createElement('button');
        crumbs.type = 'button';
        crumbs.className = 'rxf-crumbs';
        crumbs.title = 'Click to copy full path';
        crumbs.addEventListener('click', () => pathBtn.click());
        pathBtn.insertAdjacentElement('afterend', crumbs);
      }
      if (crumbs.dataset.for === fullPath) return;
      crumbs.dataset.for = fullPath;
      crumbs.textContent = '';
      const rawParts = fullPath.split(/[\\/]+/).filter(Boolean);
      const shown = rawParts.length > 4 ? ['…', ...rawParts.slice(-4)] : rawParts;
      shown.forEach((part, idx) => {
        if (idx > 0) {
          const sep = document.createElement('span');
          sep.className = 'rxf-csep';
          sep.textContent = '›';
          crumbs.appendChild(sep);
        }
        const seg = document.createElement('span');
        seg.className = idx === shown.length - 1 ? 'rxf-cseg last' : 'rxf-cseg';
        if (idx === shown.length - 1) {
          const badge = makeBadge(part);
          badge.classList.add('rxf-cbadge');
          crumbs.appendChild(badge);
        }
        seg.textContent = part;
        crumbs.appendChild(seg);
      });
    });
  }

  function applyRailMini(next) {
    railMini = Boolean(next);
    try {
      localStorage.setItem(MINI_KEY, railMini ? '1' : '0');
      localStorage.removeItem('rex-rail-off');
    } catch {}
    document.documentElement.classList.remove('rail-off');
    document.documentElement.classList.toggle('rex-rail-mini', railMini);
    syncTopbarRailButtons();
    if (typeof positionSplitters === 'function') {
      positionSplitters();
      setTimeout(positionSplitters, 260);
    }
  }

  function syncTopbarRailButtons() {
    const label = railMini ? 'Expand sidebar' : 'Collapse sidebar';
    document.querySelectorAll('.stage-head button.pane-toggle[data-pane="rail"], .rex-top-rail-toggle').forEach(btn => {
      if (btn.getAttribute('aria-pressed') !== String(railMini)) btn.setAttribute('aria-pressed', String(railMini));
      if (btn.getAttribute('title') !== `${label} (Ctrl+B)`) btn.setAttribute('title', `${label} (Ctrl+B)`);
      if (btn.getAttribute('aria-label') !== label) btn.setAttribute('aria-label', label);
    });
  }

  function syncRailTooltips() {
    document.querySelectorAll('.rail .item').forEach(btn => {
      const nameEl = btn.querySelector('.name');
      if (!nameEl) return;
      // Extract only the primary display name (ignore .sub status line)
      let label = '';
      for (const n of nameEl.childNodes) {
        if (n.nodeType === 3) label += n.nodeValue;
      }
      label = label.replace(/\s+/g, ' ').trim();
      if (!label) return;
      if (btn.getAttribute('data-rex-tip') !== label) btn.setAttribute('data-rex-tip', label);
      if (!btn.getAttribute('title')) btn.setAttribute('title', label);
    });
    document.querySelectorAll('.rail .place').forEach(btn => {
      const tip = btn.getAttribute('aria-label') || (btn.getAttribute('title') || '').split('·')[0].trim();
      if (tip && btn.getAttribute('data-rex-tip') !== tip) btn.setAttribute('data-rex-tip', tip);
    });
    document.querySelectorAll('.rail .rail-tools > button.tool').forEach(btn => {
      const tip = btn.getAttribute('aria-label') || (btn.getAttribute('title') || '').split('·')[0].trim();
      if (tip && btn.getAttribute('data-rex-tip') !== tip) btn.setAttribute('data-rex-tip', tip);
    });
  }

  // Keep fixed collapsed-rail hover tooltip aligned vertically with scrolled avatar icons
  document.addEventListener('pointerover', e => {
    if (!document.documentElement.classList.contains('rex-rail-mini')) return;
    const el = e.target?.closest?.('.rail [data-rex-tip]');
    if (!el) return;
    const r = el.getBoundingClientRect();
    document.documentElement.style.setProperty('--rex-tip-y', `${Math.round(r.top + r.height / 2)}px`);
  }, true);

  function injectRailToggle() {
    // Keep only ONE sidebar toggle button in the topbar (never duplicate inside .rail-head)
    document.querySelectorAll('.rail-head .rex-rail-toggle').forEach(el => el.remove());
    if (document.documentElement.classList.contains('rail-off')) {
      document.documentElement.classList.remove('rail-off');
      try { localStorage.removeItem('rex-rail-off'); } catch {}
    }
    document.documentElement.classList.toggle('rex-rail-mini', railMini);

    // Chat pages use .chat-head (no native pane-toggle[data-pane="rail"] outside "..."), so place one cleanly at the left of .ch-left
    document.querySelectorAll('.chat-head .ch-pill.ch-left').forEach(left => {
      if (left.querySelector('.rex-top-rail-toggle')) return;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'rex-top-rail-toggle';
      btn.innerHTML = RAIL_TOGGLE_SVG;
      btn.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
        applyRailMini(!railMini);
      });
      left.prepend(btn);
    });
    syncTopbarRailButtons();
    syncTopbarTools();
    syncRailTooltips();
  }

  const TOP_TOOL_ROUTES = ['#/ais', '#/playbooks', '#/monitor', '#/devices', '#/market', '#/exp'];

  function syncTopbarTools() {
    document.querySelectorAll('.rex-top-tools').forEach(el => el.remove());
    const nativeTools = [...document.querySelectorAll('.rail .rail-tools > button.tool')];
    if (!nativeTools.length) return;
    const hash = (location.hash || '').toLowerCase();
    nativeTools.forEach((btn, idx) => {
      const route = TOP_TOOL_ROUTES[idx] || '';
      const active = Boolean(route && (hash === route || hash.startsWith(`${route}/`) || hash.startsWith(`${route}?`)));
      if (btn.classList.contains('on') !== active) btn.classList.toggle('on', active);
    });
  }

  function wireTopbarRailIntercept() {
    document.addEventListener('click', e => {
      const btn = e.target?.closest?.('.stage-head button.pane-toggle[data-pane="rail"]');
      if (!btn || window.innerWidth < 761) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      applyRailMini(!railMini);
    }, true);
    document.addEventListener('keydown', e => {
      if (window.innerWidth < 761) return;
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      if (e.key.toLowerCase() !== 'b') return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      applyRailMini(!railMini);
    }, true);
    window.addEventListener('hashchange', syncTopbarTools);
  }

  function applySideMini(next) {
    sideMini = Boolean(next);
    try { localStorage.setItem(SIDE_MINI_KEY, sideMini ? '1' : '0'); } catch {}
    document.documentElement.classList.toggle('rex-side-mini', sideMini);
    if (sideMini && isOpen) setOpen(false);
    document.querySelectorAll('.rex-side-toggle').forEach(btn => {
      const label = sideMini ? 'Expand side panel' : 'Collapse side panel';
      btn.title = label;
      btn.setAttribute('aria-label', label);
      btn.setAttribute('aria-pressed', String(sideMini));
    });
    if (typeof positionSplitters === 'function') {
      positionSplitters();
      setTimeout(positionSplitters, 260);
    }
  }

  function syncSideTooltips() {
    document.querySelectorAll('.side-head.stabs button').forEach(btn => {
      const tip = btn.getAttribute('aria-label') || btn.getAttribute('title') || '';
      if (tip && btn.getAttribute('data-rex-rtip') !== tip) btn.setAttribute('data-rex-rtip', tip);
    });
  }

  function injectSideToggle() {
    document.documentElement.classList.toggle('rex-side-mini', sideMini);
    document.querySelectorAll('.side-head.stabs').forEach(bar => {
      if (bar.querySelector('.rex-side-toggle')) return;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'stab rex-side-toggle';
      const label = sideMini ? 'Expand side panel' : 'Collapse side panel';
      btn.title = label;
      btn.setAttribute('aria-label', label);
      btn.setAttribute('aria-pressed', String(sideMini));
      btn.innerHTML = SIDE_TOGGLE_SVG;
      btn.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
        applySideMini(!sideMini);
      });
      const closeBtn = bar.querySelector('.side-x');
      if (closeBtn) bar.insertBefore(btn, closeBtn);
      else bar.appendChild(btn);
    });
    syncSideTooltips();
  }

  // Clicking any tab icon while right panel is collapsed expands it smoothly into that tab; switching tabs closes embedded Terminal
  document.addEventListener('click', e => {
    const tab = e.target?.closest?.('.side-head.stabs .stab');
    if (!tab || tab.classList.contains('rex-side-toggle') || tab.classList.contains('rex-files-toggle') || tab.classList.contains('rex-term-toggle')) return;
    if (termOpen) setTermOpen(false);
    if (sideMini) applySideMini(false);
  }, true);

  // Align right-rail hover tooltip vertically with hovered icon
  document.addEventListener('pointerover', e => {
    if (!document.documentElement.classList.contains('rex-side-mini')) return;
    const el = e.target?.closest?.('.side-head.stabs [data-rex-rtip]');
    if (!el) return;
    const r = el.getBoundingClientRect();
    document.documentElement.style.setProperty('--rex-rtip-y', `${Math.round(r.top + r.height / 2)}px`);
  }, true);

  const CLEAR_SVG = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/></svg>';
  const STOP_SVG = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>';
  const DESK_SVG = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>';
  const DEFAULT_SHELL = 'C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
  const MAX_TERM_TABS = 4;
  let termOpen = false;
  let termSeq = 0;
  let termTabs = [];
  let activeTermKey = '';
  let termPanelEl = null;
  let termTabsEl = null;
  let termStreamsEl = null;
  let termPromptEl = null;
  let termInputEl = null;
  let termViewportEl = null;

  function getActiveTermTab() {
    return termTabs.find(t => t.key === activeTermKey) || null;
  }

  function renderTermTabs() {
    if (!termTabsEl) return;
    const stateKey = `${activeTermKey}|${termTabs.map(t => `${t.key}:${t.id}:${t.cwd}:${t.shell}`).join('|')}`;
    if (termTabsEl.dataset.rxtKey === stateKey && termTabsEl.children.length > 0) return;
    termTabsEl.dataset.rxtKey = stateKey;
    termTabsEl.textContent = '';

    const deskBtn = document.createElement('button');
    deskBtn.type = 'button';
    deskBtn.className = 'rxt-tab rxt-tab-desk';
    deskBtn.title = 'Back to Rex Desk (keeps terminals running)';
    deskBtn.innerHTML = `<span class="rxt-tab-ic">${DESK_SVG}</span><span class="rxt-tab-lbl">Rex Desk</span>`;
    deskBtn.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      setTermOpen(false);
    });
    termTabsEl.appendChild(deskBtn);

    for (const tab of termTabs) {
      const wrap = document.createElement('div');
      wrap.className = `rxt-tab rxt-tab-term${tab.key === activeTermKey ? ' on' : ''}`;
      wrap.title = tab.cwd ? `${tab.shell}\n${tab.cwd}` : tab.shell;

      const pick = document.createElement('button');
      pick.type = 'button';
      pick.className = 'rxt-tab-pick';
      pick.innerHTML = `<span class="rxt-tab-ic">${TERM_SVG}</span>`;
      const lbl = document.createElement('span');
      lbl.className = 'rxt-tab-lbl';
      lbl.textContent = tab.shell || DEFAULT_SHELL;
      pick.appendChild(lbl);
      pick.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
        selectTermTab(tab.key);
      });

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'rxt-tab-x';
      closeBtn.title = 'Close terminal tab';
      closeBtn.setAttribute('aria-label', 'Close terminal tab');
      closeBtn.innerHTML = CLOSE_SVG;
      closeBtn.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
        void closeTermTab(tab.key);
      });

      wrap.append(pick, closeBtn);
      termTabsEl.appendChild(wrap);
    }

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'rxt-tab-add';
    addBtn.disabled = termTabs.length >= MAX_TERM_TABS;
    addBtn.title = termTabs.length >= MAX_TERM_TABS ? `Max ${MAX_TERM_TABS} terminals open` : 'New terminal tab';
    addBtn.setAttribute('aria-label', 'New terminal tab');
    addBtn.innerHTML = PLUS_SVG;
    addBtn.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      void createTermTab();
    });
    termTabsEl.appendChild(addBtn);
  }

  function syncActiveTermView() {
    const tab = getActiveTermTab();
    if (termStreamsEl) {
      for (const t of termTabs) {
        if (t.streamEl && t.streamEl.parentElement !== termStreamsEl) termStreamsEl.appendChild(t.streamEl);
        if (t.streamEl) t.streamEl.hidden = !tab || t.key !== tab.key;
      }
    }
    if (termPromptEl) termPromptEl.textContent = `PS ${tab?.cwd || ''}> `;
    renderTermTabs();
    if (termViewportEl) termViewportEl.scrollTop = termViewportEl.scrollHeight;
  }

  function selectTermTab(key) {
    activeTermKey = key;
    syncActiveTermView();
    setTimeout(() => termInputEl?.focus(), 0);
  }

  function setTermOpen(next) {
    termOpen = Boolean(next);
    document.querySelectorAll('.side').forEach(side => {
      if (side.querySelector('.side-head.stabs')) side.classList.toggle('rex-term-open', termOpen);
    });
    document.querySelectorAll('.rex-term-toggle').forEach(btn => {
      btn.classList.toggle('on', termOpen);
      btn.setAttribute('aria-pressed', String(termOpen));
    });
    if (termOpen) {
      if (sideMini) applySideMini(false);
      mountTermPanel();
      if (!termTabs.length) void createTermTab();
      else {
        syncActiveTermView();
        setTimeout(() => termInputEl?.focus(), 0);
      }
    }
  }

  function appendTermChunk(tab, type, data) {
    if (!tab?.streamEl) return;
    const host = tab.streamEl;
    if (type === 'cmd') {
      const line = document.createElement('div');
      line.className = 'rxt-line rxt-cmd';
      const pr = document.createElement('span');
      pr.className = 'rxt-pr';
      pr.textContent = `PS ${data.cwd || tab.cwd}> `;
      const tx = document.createElement('span');
      tx.textContent = String(data.cmd || '');
      line.append(pr, tx);
      host.appendChild(line);
    } else if (type === 'err') {
      const span = document.createElement('span');
      span.className = 'rxt-err';
      span.textContent = String(data || '');
      host.appendChild(span);
    } else if (type === 'out') {
      const span = document.createElement('span');
      span.className = 'rxt-out';
      span.textContent = String(data || '');
      host.appendChild(span);
    } else if (type === 'exit') {
      const div = document.createElement('div');
      div.className = 'rxt-note';
      div.textContent = `[process exited with code ${data}]`;
      host.appendChild(div);
    }
    if (tab.key === activeTermKey && termViewportEl) {
      termViewportEl.scrollTop = termViewportEl.scrollHeight;
    }
  }

  function updateTermCwd(tab, cwd) {
    if (!tab || !cwd) return;
    tab.cwd = cwd;
    if (tab.key === activeTermKey && termPromptEl) termPromptEl.textContent = `PS ${cwd}> `;
    renderTermTabs();
  }

  function connectTermStream(tab, id) {
    if (tab.es) { try { tab.es.close(); } catch {} tab.es = null; }
    const es = new EventSource(`/api/term/stream?id=${encodeURIComponent(id)}`);
    tab.es = es;
    es.onmessage = ev => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'cwd' || msg.type === 'done') updateTermCwd(tab, msg.data);
        else appendTermChunk(tab, msg.type, msg.data);
      } catch {}
    };
    es.onerror = () => {
      if (tab.es === es && es.readyState === EventSource.CLOSED) tab.id = '';
    };
  }

  async function startTabSession(tab, restart = false) {
    if (tab.starting) return;
    tab.starting = true;
    try {
      if (!restart && !roots.length) {
        try { await loadRoots(); } catch {}
      }
      const active = roots.find(r => r.path === currentRoot && !r.local) || roots.find(r => !r.local);
      if (tab.streamEl) tab.streamEl.textContent = '';
      const endpoint = restart && tab.id ? '/api/term/stop' : '/api/term/start';
      const payload = restart && tab.id ? { id: tab.id, restart: true } : { path: active ? active.path : '' };
      const res = await fetch(endpoint, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'x-rex-desk': '1' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      tab.id = data.id;
      if (data.shell) tab.shell = data.shell;
      updateTermCwd(tab, data.cwd);
      connectTermStream(tab, data.id);
      if (tab.key === activeTermKey) setTimeout(() => termInputEl?.focus(), 0);
    } catch (err) {
      appendTermChunk(tab, 'err', `Could not start terminal: ${err.message}\n`);
    } finally {
      tab.starting = false;
      renderTermTabs();
    }
  }

  async function createTermTab() {
    if (termTabs.length >= MAX_TERM_TABS) {
      showTermToast(`Max ${MAX_TERM_TABS} terminal tabs open.`, true);
      return;
    }
    mountTermPanel();
    const streamEl = document.createElement('div');
    streamEl.className = 'rxt-stream';
    const tab = { key: `t${++termSeq}`, id: '', cwd: '', shell: DEFAULT_SHELL, es: null, history: [], hIdx: -1, starting: false, streamEl };
    termTabs.push(tab);
    if (termStreamsEl) termStreamsEl.appendChild(streamEl);
    activeTermKey = tab.key;
    syncActiveTermView();
    await startTabSession(tab, false);
  }

  async function closeTermTab(key) {
    const idx = termTabs.findIndex(t => t.key === key);
    if (idx < 0) return;
    const [tab] = termTabs.splice(idx, 1);
    if (tab.es) { try { tab.es.close(); } catch {} tab.es = null; }
    if (tab.id) {
      void fetch('/api/term/stop', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'x-rex-desk': '1' },
        body: JSON.stringify({ id: tab.id }),
      });
    }
    if (tab.streamEl) tab.streamEl.remove();
    if (!termTabs.length) {
      activeTermKey = '';
      renderTermTabs();
      setTermOpen(false);
      return;
    }
    if (activeTermKey === key) {
      activeTermKey = (termTabs[Math.min(idx, termTabs.length - 1)] || termTabs[0]).key;
    }
    syncActiveTermView();
    setTimeout(() => termInputEl?.focus(), 0);
  }

  async function runTermCmd(rawCmd) {
    const tab = getActiveTermTab();
    if (!tab) return;
    const cmd = String(rawCmd || '');
    const trimmed = cmd.trim();
    if (!trimmed) { appendTermChunk(tab, 'cmd', { cwd: tab.cwd, cmd: '' }); return; }
    tab.history.push(trimmed);
    if (tab.history.length > 100) tab.history.shift();
    tab.hIdx = tab.history.length;
    if (/^(cls|clear)$/i.test(trimmed)) {
      if (tab.streamEl) tab.streamEl.textContent = '';
      return;
    }
    if (/^exit$/i.test(trimmed)) {
      await closeTermTab(tab.key);
      return;
    }
    if (!tab.id) await startTabSession(tab, false);
    if (!tab.id) return;
    try {
      const res = await fetch('/api/term/exec', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'x-rex-desk': '1' },
        body: JSON.stringify({ id: tab.id, cmd }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (res.status === 404) {
          tab.id = '';
          appendTermChunk(tab, 'err', 'Session restarted — please run the command again.\n');
          await startTabSession(tab, false);
          return;
        }
        throw new Error(data.error || `HTTP ${res.status}`);
      }
    } catch (err) {
      appendTermChunk(tab, 'err', `${err.message}\n`);
    }
  }

  function mountTermPanel() {
    const side = document.querySelector('.side.on') || document.querySelector('.side');
    if (!side || !side.querySelector('.side-head.stabs')) return null;
    if (!termPanelEl) {
      termPanelEl = document.createElement('div');
      termPanelEl.id = 'rex-term-panel';
      termPanelEl.className = 'rxt-panel';

      const hdr = document.createElement('div');
      hdr.className = 'rxt-head';
      termTabsEl = document.createElement('div');
      termTabsEl.className = 'rxt-tabs';

      const acts = document.createElement('div');
      acts.className = 'rxt-acts';
      const mkBtn = (html, label, onClick) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'rxt-btn';
        b.title = label;
        b.setAttribute('aria-label', label);
        b.innerHTML = html;
        b.addEventListener('click', onClick);
        return b;
      };
      acts.append(
        mkBtn(CLEAR_SVG, 'Clear terminal (Ctrl+L)', () => { const t = getActiveTermTab(); if (t?.streamEl) t.streamEl.textContent = ''; termInputEl?.focus(); }),
        mkBtn(STOP_SVG, 'Restart / Ctrl+C', () => { const t = getActiveTermTab(); if (t) void startTabSession(t, true); }),
        mkBtn(EXT_OPEN_SVG, 'Open in Windows Terminal window', () => void launchExternalTerminal()),
      );
      hdr.append(termTabsEl, acts);

      termViewportEl = document.createElement('div');
      termViewportEl.className = 'rxt-body';
      termStreamsEl = document.createElement('div');
      termStreamsEl.className = 'rxt-streams';

      const row = document.createElement('div');
      row.className = 'rxt-input-row';
      termPromptEl = document.createElement('span');
      termPromptEl.className = 'rxt-pr';
      termPromptEl.textContent = 'PS > ';
      termInputEl = document.createElement('input');
      termInputEl.type = 'text';
      termInputEl.className = 'rxt-input';
      termInputEl.spellcheck = false;
      termInputEl.autocomplete = 'off';
      termInputEl.setAttribute('aria-label', 'Terminal command input');
      termInputEl.addEventListener('keydown', e => {
        const tab = getActiveTermTab();
        if (e.key === 'Enter') {
          e.preventDefault();
          const val = termInputEl.value;
          termInputEl.value = '';
          void runTermCmd(val);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (!tab?.history.length) return;
          tab.hIdx = Math.max(0, tab.hIdx - 1);
          termInputEl.value = tab.history[tab.hIdx] || '';
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (!tab?.history.length) return;
          tab.hIdx = Math.min(tab.history.length, tab.hIdx + 1);
          termInputEl.value = tab.hIdx < tab.history.length ? tab.history[tab.hIdx] : '';
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l') {
          e.preventDefault();
          if (tab?.streamEl) tab.streamEl.textContent = '';
        } else if (e.ctrlKey && e.key.toLowerCase() === 'c' && !termInputEl.value) {
          e.preventDefault();
          if (tab) void startTabSession(tab, true);
        } else if (e.key === 'Tab') {
          e.preventDefault();
        }
      });
      row.append(termPromptEl, termInputEl);
      termViewportEl.append(termStreamsEl, row);
      termViewportEl.addEventListener('click', () => {
        const sel = window.getSelection()?.toString();
        if (!sel) termInputEl?.focus();
      });

      termPanelEl.append(hdr, termViewportEl);
    }
    if (termPanelEl.parentElement !== side) side.appendChild(termPanelEl);
    if (side.classList.contains('rex-term-open') !== termOpen) side.classList.toggle('rex-term-open', termOpen);
    if (!termTabsEl?.children.length) renderTermTabs();
    return termPanelEl;
  }

  let termToastTimer = 0;

  function showTermToast(text, isErr = false) {
    let el = document.getElementById('rex-term-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'rex-term-toast';
      el.className = 'rex-term-toast';
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
    }
    el.textContent = text;
    el.classList.toggle('is-err', isErr);
    el.classList.add('on');
    clearTimeout(termToastTimer);
    termToastTimer = setTimeout(() => el.classList.remove('on'), 2800);
  }

  async function launchExternalTerminal() {
    if (!roots.length) {
      try { await loadRoots(); } catch {}
    }
    const active = roots.find(r => r.path === currentRoot && !r.local) || roots.find(r => !r.local);
    try {
      const res = await fetch('/api/files/terminal', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'x-rex-desk': '1' },
        body: JSON.stringify({ path: active ? active.path : '' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      showTermToast(`Opened ${data.app === 'wt.exe' ? 'Windows Terminal' : 'PowerShell'} in ${data.name || 'project folder'}`);
    } catch (err) {
      showTermToast(`Could not open terminal: ${err.message}`, true);
    }
  }

  function injectButtons() {
    injectRailToggle();
    // 1. Inside right-panel toolbar (.side-head.stabs): Terminal icon right after Worktrees + Folder icon before close ×
    document.querySelectorAll('.side-head.stabs').forEach(bar => {
      const hasNativeTerm = [...bar.querySelectorAll('.stab')].some(t => !t.classList.contains('rex-term-toggle') && /terminal|command|shell/i.test(`${t.textContent || ''} ${t.getAttribute('title') || ''} ${t.getAttribute('aria-label') || ''}`));
      const existingTerm = bar.querySelector('.rex-term-toggle');
      if (hasNativeTerm) {
        if (existingTerm) existingTerm.remove();
      } else if (!existingTerm) {
        const tbtn = document.createElement('button');
        tbtn.type = 'button';
        tbtn.className = `stab rex-term-toggle${termOpen ? ' on' : ''}`;
        tbtn.title = 'Terminal';
        tbtn.setAttribute('aria-label', 'Terminal');
        tbtn.setAttribute('aria-pressed', String(termOpen));
        tbtn.setAttribute('data-rex-rtip', 'Terminal');
        tbtn.innerHTML = TERM_SVG;
        tbtn.addEventListener('click', e => {
          e.preventDefault();
          e.stopPropagation();
          setTermOpen(!termOpen);
        });
        const spacer = bar.querySelector(':scope > .spacer');
        if (spacer) bar.insertBefore(tbtn, spacer);
        else bar.appendChild(tbtn);
      } else if (existingTerm.classList.contains('on') !== termOpen) {
        existingTerm.classList.toggle('on', termOpen);
        existingTerm.setAttribute('aria-pressed', String(termOpen));
      }
      if (!bar.querySelector('.rex-files-toggle')) {
        const btn = makeToggleBtn('stab');
        const closeBtn = bar.querySelector('.side-x');
        if (closeBtn) bar.insertBefore(btn, closeBtn);
        else bar.appendChild(btn);
      }
    });
    if (termOpen) mountTermPanel();
    injectSideToggle();

    // 2. Inside the code viewer tab bar (.fw-tabs): sleek Antigravity '+' button to open Quick Launcher / Files
    document.querySelectorAll('.fw-head').forEach(head => {
      if (head.querySelector('.rxf-tab-plus')) return;
      const tabs = head.querySelector('.fw-tabs');
      if (!tabs) return;
      const plus = document.createElement('button');
      plus.type = 'button';
      plus.className = 'rxf-tab-plus';
      plus.title = 'Open File / Quick Launcher';
      plus.setAttribute('aria-label', 'Open File / Quick Launcher');
      plus.innerHTML = PLUS_SVG;
      plus.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
        setOpen(true, 'files');
      });
      tabs.insertAdjacentElement('afterend', plus);
    });

    // 3. Inside the code viewer header (.fw-wins) so user can toggle the quick menu while viewing code
    document.querySelectorAll('.fw-wins').forEach(bar => {
      if (bar.querySelector('.rex-files-toggle')) return;
      bar.prepend(makeToggleBtn('fw-ic'));
    });

    syncBreadcrumbs();
    syncButtonStates();
  }

  // ===== Antigravity-style Composer "+" Menu (Add Context: Files, Folder, Mentions, Actions) =====
  let plusActionsOpen = false;

  function isPlusNativeMenu(nativeMenu, draft) {
    if (!nativeMenu) return false;
    if (/^\s*\/\w*$/.test(draft?.value || '')) return false;
    const btns = [...nativeMenu.querySelectorAll(':scope > button[role="option"]')];
    if (![1, 2, 5, 6].includes(btns.length)) return false;
    return btns.every(b => {
      if (b.querySelector('small')) return false;
      const txt = (b.querySelector('strong')?.textContent || '').trim();
      return txt.startsWith('/');
    });
  }

  function cleanCmdLabel(btn, fallback) {
    const raw = (btn?.querySelector('strong')?.textContent || '').trim().replace(/^\//, '');
    return raw || fallback;
  }

  function closePlusMenu(host) {
    const plusBtn = host?.closest('.box2')?.querySelector('button[data-action="plus"]');
    if (plusBtn) plusBtn.click();
    else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  }

  function insertMentionTrigger(host) {
    const box = host?.closest('.box2');
    const draft = box?.querySelector('textarea');
    closePlusMenu(host);
    if (!draft) return;
    requestAnimationFrame(() => {
      const start = Number.isInteger(draft.selectionStart) ? draft.selectionStart : draft.value.length;
      const end = Number.isInteger(draft.selectionEnd) ? draft.selectionEnd : start;
      const before = draft.value.slice(0, start);
      const needsSpace = before.length > 0 && !/\s$/.test(before);
      const insertTxt = needsSpace ? ' @' : '@';
      const next = before + insertTxt + draft.value.slice(end);
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
      if (setter) setter.call(draft, next);
      else draft.value = next;
      const caret = start + insertTxt.length;
      draft.focus();
      try { draft.setSelectionRange(caret, caret); } catch {}
      draft.dispatchEvent(new Event('input', { bubbles: true }));
      mentionDismissed = false;
      syncMentionMenu(draft);
    });
  }

  function makePlusItem(iconSvg, label, onClick, opts = {}) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'rex-plus-item';
    btn.setAttribute('role', 'menuitem');
    if (opts.title) btn.title = opts.title;
    btn.innerHTML = `<span class="rex-plus-ic">${iconSvg}</span><span class="rex-plus-lbl"></span>${opts.chevron ? `<span class="rex-plus-chev">${CHEV_SVG}</span>` : ''}`;
    btn.querySelector('.rex-plus-lbl').textContent = label;
    btn.addEventListener('mousedown', e => e.preventDefault());
    btn.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      onClick(btn);
    });
    return btn;
  }

  function syncPlusCardPos(card, nativeMenu, host) {
    const box = host.closest('.box2');
    const usePop = nativeMenu.hasAttribute('popover') && typeof card.showPopover === 'function';
    if (usePop && box) {
      if (!card.hasAttribute('popover')) {
        card.setAttribute('popover', 'manual');
        try { card.showPopover(); } catch {}
      }
      const rect = box.getBoundingClientRect();
      const zoom = rect.width / (box.offsetWidth || 1) || 1;
      const px = v => `${Math.round(v / zoom)}px`;
      card.style.left = px(rect.left);
      card.style.bottom = px(window.innerHeight - rect.top);
      card.style.maxWidth = `min(290px, ${px(rect.width)})`;
      card.style.maxHeight = `min(420px, 60vh, ${px(Math.max(120, rect.top - 16))})`;
    } else if (card.hasAttribute('popover')) {
      try { card.hidePopover?.(); } catch {}
      card.removeAttribute('popover');
      card.removeAttribute('style');
    }
  }

  function syncPlusMenus() {
    document.querySelectorAll('#menu, .menu-host').forEach(host => {
      const nativeMenu = host.querySelector(':scope > .menu');
      const draft = host.closest('.box2')?.querySelector('textarea');
      const existing = host.querySelector(':scope > .rex-plus-card');
      if (!isPlusNativeMenu(nativeMenu, draft)) {
        if (existing) {
          try { if (existing.hasAttribute('popover')) existing.hidePopover?.(); } catch {}
          existing.remove();
          plusActionsOpen = false;
        }
        if (nativeMenu?.classList.contains('rex-plus-native')) {
          nativeMenu.classList.remove('rex-plus-native');
        }
        return;
      }

      const btns = [...nativeMenu.querySelectorAll(':scope > button[role="option"]')];
      nativeMenu.classList.add('rex-plus-native');

      let card = existing;
      if (!card || Number(card.dataset.count) !== btns.length) {
        if (card) card.remove();
        card = document.createElement('div');
        card.className = 'rex-plus-card';
        card.setAttribute('role', 'menu');
        card.setAttribute('aria-label', 'Add Context');
        card.dataset.count = String(btns.length);

        const title = document.createElement('div');
        title.className = 'rex-plus-title';
        title.textContent = 'Add Context';

        const list = document.createElement('div');
        list.className = 'rex-plus-list';

        const clickNative = idx => {
          const live = host.querySelectorAll(':scope > .menu > button[role="option"]')[idx];
          if (live) live.click();
        };
        const hasFolder = btns.length === 6 || btns.length === 2;
        const actionOffset = hasFolder ? 2 : 1;

        list.append(
          makePlusItem(CLIP_SVG, 'Files', () => clickNative(0), { title: cleanCmdLabel(btns[0], 'Attach a file or image') }),
          makePlusItem(FOLDER_SVG, 'Folder', () => {
            if (hasFolder) { clickNative(1); return; }
            const dirInput = host.closest('.box2')?.querySelector('input[type="file"][webkitdirectory]');
            closePlusMenu(host);
            if (dirInput) { dirInput.click(); return; }
            void setOpen(true, 'files');
          }, { title: hasFolder ? cleanCmdLabel(btns[1], 'Attach a folder') : 'Browse project folders' }),
        );

        if (btns.length === 6 || btns.length === 5) {
          list.append(
            makePlusItem(AT_SVG, 'Mentions', () => insertMentionTrigger(host), { title: 'Mention an agent (@)' }),
          );

          const sub = document.createElement('div');
          sub.className = 'rex-plus-sub';
          sub.hidden = !plusActionsOpen;

          const actionSpecs = [
            { idx: actionOffset, icon: ROOM_SVG, fallback: 'Start a room' },
            { idx: actionOffset + 1, icon: USER_PLUS_SVG, fallback: 'Create an agent' },
            { idx: actionOffset + 2, icon: SCAN_SVG, fallback: 'Scan for projects' },
            { idx: actionOffset + 3, icon: MIC_SVG, fallback: 'Voice engine and language' },
          ];
          for (const spec of actionSpecs) {
            sub.appendChild(makePlusItem(spec.icon, cleanCmdLabel(btns[spec.idx], spec.fallback), () => clickNative(spec.idx)));
          }

          const actionsBtn = makePlusItem(SLASH_BOX_SVG, 'Actions', btn => {
            plusActionsOpen = !plusActionsOpen;
            sub.hidden = !plusActionsOpen;
            btn.classList.toggle('open', plusActionsOpen);
            btn.setAttribute('aria-expanded', String(plusActionsOpen));
            syncPlusCardPos(card, nativeMenu, host);
          }, { chevron: true, title: 'Rooms, agents, projects & voice' });
          actionsBtn.classList.toggle('open', plusActionsOpen);
          actionsBtn.setAttribute('aria-expanded', String(plusActionsOpen));

          list.append(actionsBtn);
          card.append(title, list, sub);
        } else {
          card.append(title, list);
        }

        host.appendChild(card);
      }
      syncPlusCardPos(card, nativeMenu, host);
    });
  }

  // ===== Antigravity-style "@" Mentions Popup (works in 1-on-1 agent chats too!) =====
  const MENTION_RE = /(^|\s)@([\p{L}\p{N}_.-]*)$/u;
  const SPARK_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/></svg>';
  const CHAT_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
  const AGENT_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 20c1.2-3.8 4.2-6 8-6s6.8 2.2 8 6"/></svg>';

  let mentionCache = { at: 0, loading: false, agents: [], rooms: [], projects: [], plugins: [], skills: [] };
  let mentionDismissed = false;
  let mentionActiveIdx = 0;
  let mentionDraftEl = null;
  let mentionItems = [];
  let mentionQuery = '';

  function readDomAgentsFallback() {
    const out = [];
    const seen = new Set();
    document.querySelectorAll('.rail .item .name').forEach(el => {
      let name = '';
      for (const n of el.childNodes) {
        if (n.nodeType === 3) name += n.nodeValue;
      }
      name = name.replace(/\s+/g, ' ').trim();
      const desc = (el.querySelector('.sub')?.textContent || '').replace(/\s+/g, ' ').trim();
      if (name && !seen.has(name.toLowerCase())) {
        seen.add(name.toLowerCase());
        out.push({ name, desc, insert: name });
      }
    });
    return out;
  }

  async function ensureMentionData(force = false) {
    const now = Date.now();
    if (!force && (mentionCache.loading || (mentionCache.at && now - mentionCache.at < 30000))) return;
    mentionCache.loading = true;
    try {
      const [stRes, tlRes] = await Promise.allSettled([
        fetch('/api/state', { credentials: 'same-origin' }).then(r => (r.ok ? r.json() : null)),
        fetch('/api/agents/tools?agent=main', { credentials: 'same-origin' }).then(r => (r.ok ? r.json() : null)),
      ]);
      const st = stRes.status === 'fulfilled' ? stRes.value : null;
      const tl = tlRes.status === 'fulfilled' ? tlRes.value : null;

      if (st) {
        mentionCache.agents = (Array.isArray(st.specialists) ? st.specialists : []).map(a => ({
          name: a.name || a.id,
          desc: a.purpose || a.role || (a.main ? 'Main coordinator' : 'Agent'),
          insert: a.name || a.id,
        })).filter(x => x.name);
        mentionCache.rooms = (Array.isArray(st.rooms) ? st.rooms : []).map(r => ({
          name: r.name || r.id,
          desc: 'Meeting room',
          id: r.id,
          openType: 'room',
        })).filter(x => x.name);
        mentionCache.projects = (Array.isArray(st.projects) ? st.projects : []).map(p => ({
          name: p.name || p.slug,
          desc: p.path || p.slug || 'Project',
          insert: p.name || p.slug,
        })).filter(x => x.name);
      }
      if (tl) {
        mentionCache.plugins = (Array.isArray(tl.servers) ? tl.servers : []).map(s => ({
          name: s.name || '',
          desc: s.error ? `Error: ${s.error}` : (Array.isArray(s.tools) && s.tools.length ? s.tools.slice(0, 6).join(', ') : 'MCP server'),
          insert: s.name || '',
        })).filter(x => x.name);
        const allSkills = [
          ...(Array.isArray(tl.skills) ? tl.skills : []),
          ...(Array.isArray(tl.more) ? tl.more : []),
        ];
        const seenSk = new Set();
        mentionCache.skills = [];
        for (const sk of allSkills) {
          const nm = sk?.name || '';
          if (!nm || seenSk.has(nm.toLowerCase())) continue;
          seenSk.add(nm.toLowerCase());
          mentionCache.skills.push({ name: nm, desc: sk.description || 'Skill', insert: nm });
        }
      }
      mentionCache.at = Date.now();
    } catch {
      mentionCache.at = Date.now();
    } finally {
      mentionCache.loading = false;
      if (mentionDraftEl && document.contains(mentionDraftEl)) syncMentionMenu(mentionDraftEl);
    }
  }

  function closeMentionCard() {
    document.querySelectorAll('.rex-mention-card').forEach(el => {
      try { if (el.hasAttribute('popover')) el.hidePopover?.(); } catch {}
      el.remove();
    });
    mentionItems = [];
    mentionActiveIdx = 0;
  }

  function getMentionMatch(draft) {
    if (!draft) return null;
    const caret = Number.isInteger(draft.selectionStart) ? draft.selectionStart : draft.value.length;
    const before = draft.value.slice(0, caret);
    const m = MENTION_RE.exec(before);
    if (!m) return null;
    return { query: m[2] || '', from: caret - (m[2] || '').length - 1, to: caret };
  }

  function applyMentionInsert(draft, textToInsert) {
    const match = getMentionMatch(draft);
    if (!draft) return;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    const from = match ? match.from : draft.value.length;
    const to = match ? match.to : draft.value.length;
    const next = `${draft.value.slice(0, from)}${textToInsert} ${draft.value.slice(to)}`;
    const caret = from + textToInsert.length + 1;
    if (setter) setter.call(draft, next);
    else draft.value = next;
    closeMentionCard();
    mentionDismissed = false;
    draft.focus();
    try { draft.setSelectionRange(caret, caret); } catch {}
    draft.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function runMentionAction(draft, item) {
    if (item.kind === 'file') {
      closeMentionCard();
      const input = draft.closest('.box2')?.querySelector('input[type="file"]:not([webkitdirectory])');
      if (input) input.click();
      return;
    }
    if (item.kind === 'folder') {
      closeMentionCard();
      const input = draft.closest('.box2')?.querySelector('input[type="file"][webkitdirectory]');
      if (input) input.click();
      return;
    }
    if (item.kind === 'open-room') {
      closeMentionCard();
      if (typeof window.__rexCtx?.open === 'function') window.__rexCtx.open('room', item.id);
      else applyMentionInsert(draft, `@${item.name}`);
      return;
    }
    applyMentionInsert(draft, `@${item.insert || item.name}`);
  }

  function syncMentionPos(card, box) {
    const fileViewerOpen = Boolean(document.querySelector('body:not(.fw-alone) > section.fw:not(.hidden)'));
    const usePop = fileViewerOpen && typeof card.showPopover === 'function';
    if (usePop && box) {
      if (!card.hasAttribute('popover')) {
        card.setAttribute('popover', 'manual');
        try { card.showPopover(); } catch {}
      }
      const rect = box.getBoundingClientRect();
      const zoom = rect.width / (box.offsetWidth || 1) || 1;
      const px = v => `${Math.round(v / zoom)}px`;
      card.style.left = px(rect.left);
      card.style.bottom = px(window.innerHeight - rect.top);
      card.style.width = `min(460px, ${px(rect.width)})`;
      card.style.maxHeight = `min(360px, 52vh, ${px(Math.max(140, rect.top - 16))})`;
    } else if (card.hasAttribute('popover')) {
      try { card.hidePopover?.(); } catch {}
      card.removeAttribute('popover');
      card.removeAttribute('style');
    }
  }

  function syncMentionMenu(draft) {
    if (!draft || !document.contains(draft)) {
      closeMentionCard();
      return;
    }
    const box = draft.closest('.box2');
    const host = box?.querySelector('#menu, .menu-host');
    if (!box || !host) {
      closeMentionCard();
      return;
    }
    // Keep Rex Desk's native @ member picker untouched in meeting rooms
    const nativeMenu = host.querySelector(':scope > .menu');
    if (nativeMenu && !nativeMenu.classList.contains('rex-plus-native')) {
      closeMentionCard();
      return;
    }
    const match = getMentionMatch(draft);
    if (!match) {
      mentionDismissed = false;
      closeMentionCard();
      return;
    }
    if (mentionDismissed) {
      closeMentionCard();
      return;
    }

    mentionDraftEl = draft;
    const q = match.query.toLowerCase();
    if (q !== mentionQuery) {
      mentionQuery = q;
      mentionActiveIdx = 0;
    }
    if (!mentionCache.at || Date.now() - mentionCache.at > 30000) {
      ensureMentionData();
    }

    const hit = x => !q || `${x.name} ${x.desc || ''}`.toLowerCase().includes(q);
    const browseItems = [
      { kind: 'file', icon: CLIP_SVG, name: 'Files', desc: 'Attach a file or image' },
      { kind: 'folder', icon: FOLDER_SVG, name: 'Folder', desc: 'Attach a project folder' },
      ...mentionCache.rooms.slice(0, q ? 8 : 2).map(r => ({ kind: 'open-room', id: r.id, icon: CHAT_SVG, name: r.name, desc: r.desc })),
    ].filter(hit);

    const agentSrc = mentionCache.agents.length ? mentionCache.agents : readDomAgentsFallback();
    const agents = agentSrc.filter(hit).slice(0, 8).map(a => ({ kind: 'mention', icon: AGENT_SVG, name: a.name, desc: a.desc, insert: a.insert }));
    const projects = mentionCache.projects.filter(hit).slice(0, 6).map(p => ({ kind: 'mention', icon: FOLDER_SVG, name: p.name, desc: p.desc, insert: p.insert }));
    const plugins = mentionCache.plugins.filter(hit).slice(0, q ? 10 : 6).map(p => ({ kind: 'mention', icon: PLUG_SVG, name: p.name, desc: p.desc, insert: p.insert }));
    const skills = mentionCache.skills.filter(hit).slice(0, q ? 12 : 6).map(s => ({ kind: 'mention', icon: SPARK_SVG, name: s.name, desc: s.desc, insert: s.insert }));

    const sections = [
      { title: 'Browse', items: browseItems },
      { title: 'Agents', items: agents },
      { title: 'Projects', items: projects },
      { title: 'Plugins', items: plugins },
      { title: 'Skills', items: skills },
    ].filter(sec => sec.items.length > 0);

    let card = host.querySelector(':scope > .rex-mention-card');
    if (!card) {
      card = document.createElement('div');
      card.className = 'rex-mention-card';
      card.setAttribute('role', 'listbox');
      card.setAttribute('aria-label', 'Mentions');
      host.appendChild(card);
    }

    mentionItems = [];
    card.textContent = '';
    if (!sections.length) {
      const empty = document.createElement('div');
      empty.className = 'rex-m-empty';
      empty.textContent = mentionCache.loading ? 'Loading…' : `No matches for "@${match.query}"`;
      card.appendChild(empty);
      syncMentionPos(card, box);
      return;
    }

    for (const sec of sections) {
      const hdr = document.createElement('div');
      hdr.className = 'rex-m-sec';
      hdr.textContent = sec.title;
      card.appendChild(hdr);

      for (const item of sec.items) {
        const idx = mentionItems.length;
        mentionItems.push(item);
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'rex-m-row';
        row.setAttribute('role', 'option');
        row.dataset.midx = String(idx);
        row.innerHTML = `<span class="rex-m-ic">${item.icon}</span><span class="rex-m-name"></span><span class="rex-m-desc"></span>`;
        row.querySelector('.rex-m-name').textContent = item.name;
        row.querySelector('.rex-m-desc').textContent = item.desc || '';
        row.addEventListener('pointerenter', () => {
          mentionActiveIdx = idx;
          card.querySelectorAll('.rex-m-row.on').forEach(r => r.classList.remove('on'));
          row.classList.add('on');
        });
        row.addEventListener('mousedown', e => e.preventDefault());
        row.addEventListener('click', e => {
          e.preventDefault();
          e.stopPropagation();
          runMentionAction(draft, item);
        });
        card.appendChild(row);
      }
    }

    if (mentionActiveIdx >= mentionItems.length) mentionActiveIdx = 0;
    const activeRow = card.querySelector(`.rex-m-row[data-midx="${mentionActiveIdx}"]`);
    if (activeRow) activeRow.classList.add('on');
    syncMentionPos(card, box);
  }

  function wireMentionEvents() {
    document.addEventListener('input', e => {
      const ta = e.target;
      if (ta?.tagName !== 'TEXTAREA' || !ta.closest('.box2')) return;
      mentionDismissed = false;
      syncMentionMenu(ta);
    }, true);
    document.addEventListener('click', e => {
      const ta = e.target;
      if (ta?.tagName === 'TEXTAREA' && ta.closest('.box2')) {
        syncMentionMenu(ta);
        return;
      }
      if (!e.target?.closest?.('.rex-mention-card, .rex-plus-card')) {
        closeMentionCard();
      }
    }, true);
    document.addEventListener('keyup', e => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Backspace', 'Delete'].includes(e.key)) return;
      const ta = e.target;
      if (ta?.tagName !== 'TEXTAREA' || !ta.closest('.box2')) return;
      syncMentionMenu(ta);
    }, true);
    document.addEventListener('keydown', e => {
      const card = document.querySelector('.rex-mention-card');
      if (!card || !mentionDraftEl || e.target !== mentionDraftEl) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        mentionDismissed = true;
        closeMentionCard();
        return;
      }
      if (!mentionItems.length) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        mentionActiveIdx = (mentionActiveIdx + (e.key === 'ArrowDown' ? 1 : mentionItems.length - 1)) % mentionItems.length;
        card.querySelectorAll('.rex-m-row.on').forEach(r => r.classList.remove('on'));
        const active = card.querySelector(`.rex-m-row[data-midx="${mentionActiveIdx}"]`);
        if (active) {
          active.classList.add('on');
          active.scrollIntoView({ block: 'nearest' });
        }
        return;
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && !e.isComposing) {
        e.preventDefault();
        e.stopPropagation();
        runMentionAction(mentionDraftEl, mentionItems[Math.min(mentionActiveIdx, mentionItems.length - 1)]);
      }
    }, true);
  }

  let rafQueued = false;
  function scheduleSync() {
    if (rafQueued) return;
    rafQueued = true;
    requestAnimationFrame(() => {
      rafQueued = false;
      injectButtons();
      syncPlusMenus();
      const openMCard = document.querySelector('.rex-mention-card');
      if (openMCard && mentionDraftEl && document.contains(mentionDraftEl)) {
        syncMentionPos(openMCard, mentionDraftEl.closest('.box2'));
      }
      const panel = document.getElementById(PANEL_ID);
      if (panel && isOpen) {
        placePanel(panel);
        syncPanelMode();
        syncButtonStates();
      }
      cleanFileLinks();
      enhanceMdFileBadges();
      enhanceFileTabs();
      enhanceSteps();
      syncMediaViewers();
      positionSplitters();
    });
  }

  function isOwnNode(node) {
    if (!node || node.nodeType !== 1) return false;
    return node.id === PANEL_ID || node.id === 'rex-term-panel' || node.id === 'rex-term-toast' || node.classList?.contains('rex-ctx-chips') || node.classList?.contains('rxf-backdrop') || node.classList?.contains('rex-splitter') || node.classList?.contains('rex-file-chip') || node.classList?.contains('rex-plus-card') || node.classList?.contains('rex-mention-card') || node.classList?.contains('rex-top-tools') || node.classList?.contains('rex-top-rail-toggle') || node.classList?.contains('rex-img-bar') || node.classList?.contains('rex-img-draw') || node.classList?.contains('rex-img-info') || Boolean(node.closest?.(`#${PANEL_ID}, #rex-term-panel, #rex-term-toast, .rex-ctx-chips, .rxf-backdrop, .rex-splitter, .rex-file-chip, .rex-plus-card, .rex-mention-card, .rex-top-tools, .rex-top-rail-toggle, .rex-img-bar, .rex-img-draw, .rex-img-info`));
  }

  // ===== Antigravity-style Extension Badges, Activity Drawer, Code Tabs & Interactive Image Viewer =====
  const AG_EXT_LABEL = {
    js: 'JS', mjs: 'JS', cjs: 'JS', jsx: 'JX', ts: 'TS', tsx: 'TX',
    py: 'PY', java: 'JV', kt: 'KT', json: '{}', md: 'MD', css: 'CS',
    scss: 'CS', html: 'HT', htm: 'HT', sql: 'SQ', yml: 'YM', yaml: 'YM',
    xml: 'XM', sh: 'SH', ps1: 'PS', cmd: 'CM', bat: 'BT', txt: 'TX',
    png: 'IM', jpg: 'IM', jpeg: 'IM', webp: 'IM', gif: 'IM', svg: 'SV',
    pdf: 'PD', wav: 'AU', mp3: 'AU', m4a: 'AU', mp4: 'VD', webm: 'VD',
    csv: 'CV', env: 'EN', toml: 'TM', ini: 'IN',
  };

  function fileExtKey(pathOrName) {
    const clean = String(pathOrName || '').replace(/#L\d+(?:-L?\d+)?$/i, '').replace(/:\d+(?:-\d+)?$/, '').trim();
    const base = fileBasename(clean).toLowerCase();
    if (base === 'dockerfile') return 'sh';
    if (base.startsWith('.env')) return 'env';
    const dot = base.lastIndexOf('.');
    return dot > 0 ? base.slice(dot + 1) : '';
  }

  function badgeKeyFor(ext) {
    if (ext === 'mjs' || ext === 'cjs') return 'js';
    if (ext === 'htm') return 'html';
    if (ext === 'yaml') return 'yml';
    if (ext === 'jpeg' || ext === 'png' || ext === 'webp' || ext === 'gif') return 'img';
    if (ext === 'mp3' || ext === 'wav' || ext === 'm4a') return 'aud';
    if (ext === 'mp4' || ext === 'webm') return 'vid';
    return AG_EXT_LABEL[ext] ? ext : '';
  }

  function badgeLabelFor(ext) {
    return AG_EXT_LABEL[ext] || (ext && ext.length <= 3 ? ext.toUpperCase() : 'FI');
  }

  // ===== Clean ugly raw [name](file:///C:/...), [name](/E:/...), [name](E:/...), & bare file:///... URLs into compact clickable file pills =====
  const FILE_MD_RE = /\[([^\]\n]{1,120})\]\s*\(((?:file:\/\/\/?|\/?[a-zA-Z]:[\\/])[^\s)]+)\)/g;
  const FILE_BARE_RE = /(file:\/\/\/?[^\s<>)"']+)/g;
  const FILE_QUICK_RE = /(?:file:|\]\s*\(\/?[a-zA-Z]:[\\/])/i;

  function decodeFileUriToPath(uri) {
    try {
      let clean = String(uri || '').trim();
      let lineSuffix = '';
      const hashMatch = clean.match(/(#L\d+(?:-L?\d+)?)$/i);
      if (hashMatch) {
        lineSuffix = hashMatch[1];
        clean = clean.slice(0, -hashMatch[0].length);
      } else {
        const colonMatch = clean.match(/(:(\d+(?:-\d+)?))$/);
        if (colonMatch && !/^[a-zA-Z]:$/.test(clean.slice(0, -colonMatch[0].length))) {
          lineSuffix = colonMatch[1];
          clean = clean.slice(0, -colonMatch[0].length);
        }
      }
      clean = clean.split('#')[0].split('?')[0];
      clean = clean.replace(/^file:\/\/\/?/i, '');
      clean = decodeURIComponent(clean);
      clean = clean.replace(/^\/([a-zA-Z]:[\\/])/, '$1');
      if (/^[a-zA-Z]:\//.test(clean)) clean = clean.replace(/\//g, '\\');
      return `${clean}${lineSuffix}`;
    } catch {
      return String(uri || '').replace(/^file:\/\/\/?/i, '').replace(/^\/([a-zA-Z]:[\\/])/, '$1').split('#')[0];
    }
  }

  function fileBasename(fullPath) {
    const clean = String(fullPath || '').replace(/#L\d+(?:-L?\d+)?$/i, '').replace(/:\d+(?:-\d+)?$/, '');
    const parts = clean.replace(/\\/g, '/').split('/').filter(Boolean);
    return parts.pop() || clean;
  }

  function extractLineSuffix(fullPath) {
    const s = String(fullPath || '');
    const h = s.match(/#L(\d+(?:-L?\d+)?)$/i);
    if (h) return `#L${h[1].replace(/L/gi, '')}`;
    const c = s.match(/:(\d+(?:-\d+)?)$/);
    if (c && !/^[a-zA-Z]:$/.test(s.slice(0, -c[0].length))) return `:${c[1]}`;
    return '';
  }

  function makeFileChip(label, rawUri) {
    const fullPath = decodeFileUriToPath(rawUri);
    const suffix = extractLineSuffix(fullPath);
    const ext = fileExtKey(fullPath);
    const bKey = badgeKeyFor(ext);
    const base = fileBasename(fullPath);
    let shortName = (label && !/file:\/\//i.test(label) && !/[\\/].*[\\/]/.test(label))
      ? label.trim()
      : base;
    if (suffix && !/#L\d+|:\d+$/.test(shortName)) {
      shortName = `${shortName} ${suffix}`;
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'rex-file-chip';
    btn.dataset.fileOpen = fullPath;
    if (bKey) btn.dataset.agExt = bKey;
    btn.title = fullPath;
    btn.setAttribute('aria-label', `Open ${shortName}`);
    const badge = document.createElement('span');
    badge.className = 'rex-file-chip-badge';
    if (bKey) badge.dataset.agExt = bKey;
    badge.setAttribute('aria-hidden', 'true');
    badge.textContent = badgeLabelFor(ext);
    const txt = document.createElement('span');
    txt.className = 'rex-file-chip-name';
    txt.textContent = shortName;
    btn.append(badge, txt);
    return btn;
  }

  // Decorate native code.md-file pills (zero mutation of React text nodes!)
  function enhanceMdFileBadges() {
    document.querySelectorAll('.msg .md code.md-file, .bubble .md code.md-file').forEach(el => {
      const target = el.dataset.fileOpen || el.textContent || '';
      const ext = fileExtKey(target);
      const bKey = badgeKeyFor(ext);
      const wantLbl = badgeLabelFor(ext);
      if (el.dataset.agExt !== (bKey || 'file')) el.dataset.agExt = bKey || 'file';
      if (el.dataset.agBadge !== wantLbl) el.dataset.agBadge = wantLbl;
    });
  }

  // Decorate code viewer tabs (.fw-tab-name) with Antigravity extension badges
  function enhanceFileTabs() {
    document.querySelectorAll('.fw-tab-name').forEach(btn => {
      const pathStr = btn.getAttribute('title') || btn.textContent || '';
      const ext = fileExtKey(pathStr);
      const bKey = badgeKeyFor(ext);
      const wantLbl = badgeLabelFor(ext);
      if (btn.dataset.agExt !== (bKey || 'file')) btn.dataset.agExt = bKey || 'file';
      if (btn.dataset.agBadge !== wantLbl) btn.dataset.agBadge = wantLbl;
    });
  }

  // Parse "9:04" / "09:04:12" / "9:04 AM" into seconds-of-day for duration display
  function parseWhenSec(text) {
    const m = String(text || '').trim().match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/i);
    if (!m) return null;
    let h = Number(m[1]);
    const min = Number(m[2]);
    const sec = Number(m[3] || 0);
    const ap = (m[4] || '').toUpperCase();
    if (ap === 'PM' && h < 12) h += 12;
    if (ap === 'AM' && h === 12) h = 0;
    return h * 3600 + min * 60 + sec;
  }

  function formatDurationShort(totalSec) {
    const s = Math.max(0, Math.round(totalSec));
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return rem ? `${m}m ${rem}s` : `${m}m`;
  }

  function classifyStep(whatText, li) {
    if (li.classList.contains('bad') || li.querySelector('.tstate.bad') || /^something failed/i.test(whatText)) return 'fail';
    if (li.querySelector('.tstate.run')) return 'run';
    if (li.querySelector('.tstate.ok, button.linkish') || /^(runs?|ran|shell|bash|powershell|exec)\b/i.test(whatText)) return 'cmd';
    if (/^(reads?|read|analyzed?|checks?|checked|inspects?|views?|lists?|loads?)\b/i.test(whatText)) return 'read';
    if (/^(writes?|wrote|creates?|created|edits?|edited|saves?|saved|updates?|patches?)\b/i.test(whatText)) return 'edit';
    if (/^(searches?|searched|finds?|found|greps?|looks?\s+up)\b/i.test(whatText)) return 'search';
    if (/^(asks?|sends?|posts?|messages?|replies?)\b/i.test(whatText)) return 'msg';
    if (/^(sets?\s+progress|think|plan)/i.test(whatText)) return 'think';
    return 'step';
  }

  // Upgrade details.steps into Antigravity-style Thinking / Worked accordion (zero mutation of React children!)
  function enhanceSteps() {
    document.querySelectorAll('details.steps').forEach(det => {
      const items = [...det.querySelectorAll(':scope > ul > li.step')];
      let hasRun = false;
      let hasFail = false;
      let firstSec = null;
      let lastSec = null;
      for (const li of items) {
        const whatEl = li.querySelector('.what');
        const whatText = (whatEl?.textContent || '').trim();
        const kind = classifyStep(whatText, li);
        if (kind === 'run') hasRun = true;
        if (kind === 'fail') hasFail = true;
        if (li.dataset.agKind !== kind) li.dataset.agKind = kind;
        const fMatch = whatText.match(/([\w./\\-]+\.(?:js|mjs|cjs|jsx|ts|tsx|py|java|kt|json|md|css|scss|html|sql|yml|yaml|xml|sh|ps1|png|jpg|jpeg|webp|svg|pdf|mp3|wav|mp4|csv|txt))\b/i);
        if (fMatch) {
          const ext = fileExtKey(fMatch[1]);
          const bKey = badgeKeyFor(ext);
          const lbl = badgeLabelFor(ext);
          if (li.dataset.agExt !== (bKey || '')) li.dataset.agExt = bKey || '';
          if (li.dataset.agBadge !== lbl) li.dataset.agBadge = lbl;
        } else if (li.dataset.agExt) {
          delete li.dataset.agExt;
          delete li.dataset.agBadge;
        }
        const sec = parseWhenSec(li.querySelector('.when')?.textContent || '');
        if (sec !== null) {
          if (firstSec === null) firstSec = sec;
          lastSec = sec;
        }
      }
      const state = hasRun ? 'run' : hasFail ? 'fail' : 'done';
      if (det.dataset.agState !== state) det.dataset.agState = state;
      if (hasRun && !det.dataset.agStart) det.dataset.agStart = String(Date.now());
      let dur = '';
      if (hasRun && det.dataset.agStart) {
        dur = formatDurationShort((Date.now() - Number(det.dataset.agStart)) / 1000);
      } else if (firstSec !== null && lastSec !== null) {
        let diff = lastSec - firstSec;
        if (diff < 0) diff += 86400;
        if (diff > 0) dur = formatDurationShort(diff);
      }
      const summary = det.querySelector(':scope > summary');
      if (summary) {
        const label = hasRun
          ? (dur ? `Thinking  ${dur}` : 'Thinking…')
          : (dur ? `Worked for ${dur}` : 'Worked');
        if (summary.dataset.agLabel !== label) summary.dataset.agLabel = label;
      }
    });
  }

  // ===== Antigravity Interactive Image Preview Viewer inside .fw-media =====
  const IMG_COLORS = ['#ef4444', '#f59e0b', '#38bdf8', '#22c55e'];
  const imgViewerStates = new WeakMap();

  function applyImgTransform(st) {
    const { media, img, pctBtn } = st;
    if (!img) return;
    img.style.transform = `translate(${Math.round(st.x)}px, ${Math.round(st.y)}px) scale(${st.scale.toFixed(3)})`;
    if (pctBtn) pctBtn.textContent = `${Math.round(st.scale * 100)}%`;
    media.classList.toggle('rex-img-pan', st.panMode || st.scale > 1.01);
    media.classList.toggle('rex-img-annot', st.annotMode);
    media.classList.toggle('rex-img-grid', st.gridMode);
  }

  function fitCanvasToMedia(st) {
    const { media, canvas, ctx } = st;
    if (!canvas || !media) return;
    const rect = media.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    if (canvas.width !== w || canvas.height !== h) {
      let saved = null;
      if (st.hasStrokes && canvas.width > 0 && canvas.height > 0) {
        saved = document.createElement('canvas');
        saved.width = canvas.width;
        saved.height = canvas.height;
        saved.getContext('2d')?.drawImage(canvas, 0, 0);
      }
      canvas.width = w;
      canvas.height = h;
      if (saved && ctx) ctx.drawImage(saved, 0, 0, w, h);
    }
  }

  function updateImgDims(st) {
    const { img, dimEl } = st;
    if (!img || !dimEl) return;
    if (img.naturalWidth && img.naturalHeight) {
      dimEl.textContent = `${img.naturalWidth} × ${img.naturalHeight}`;
    } else {
      dimEl.textContent = '';
    }
  }

  function makeImgBtn(label, cls, onClick, title) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `rex-ibtn ${cls || ''}`.trim();
    b.textContent = label;
    if (title) b.title = title;
    b.addEventListener('click', e => { e.stopPropagation(); onClick(b); });
    return b;
  }

  function syncMediaViewers() {
    document.querySelectorAll('section.fw .fw-media').forEach(media => {
      const img = media.querySelector(':scope > img');
      if (!img) return;
      let st = imgViewerStates.get(media);
      if (st && st.img === img) {
        updateImgDims(st);
        return;
      }
      media.querySelectorAll('.rex-img-bar, .rex-img-draw').forEach(el => el.remove());

      const bar = document.createElement('div');
      bar.className = 'rex-img-bar';

      const canvas = document.createElement('canvas');
      canvas.className = 'rex-img-draw';

      const ctx = canvas.getContext('2d');
      st = {
        media, img, bar, canvas, ctx,
        scale: 1, x: 0, y: 0,
        panMode: false, annotMode: false, gridMode: false,
        colorIdx: 0, hasStrokes: false,
        pctBtn: null, dimEl: null,
      };
      imgViewerStates.set(media, st);
      media.classList.add('rex-img-enhanced');

      const btnAnnot = makeImgBtn('Annotate', '', () => {
        st.annotMode = !st.annotMode;
        if (st.annotMode) {
          st.panMode = false;
          fitCanvasToMedia(st);
        }
        btnAnnot.classList.toggle('on', st.annotMode);
        btnPan.classList.remove('on');
        btnColor.hidden = !st.annotMode;
        btnClear.hidden = !st.hasStrokes;
        applyImgTransform(st);
      }, 'Toggle freehand annotation');

      const btnColor = makeImgBtn('●', 'rex-ibtn-dot', () => {
        st.colorIdx = (st.colorIdx + 1) % IMG_COLORS.length;
        btnColor.dataset.cidx = String(st.colorIdx);
      }, 'Cycle pen color');
      btnColor.dataset.cidx = '0';
      btnColor.hidden = true;

      const btnClear = makeImgBtn('Clear', '', () => {
        if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
        st.hasStrokes = false;
        btnClear.hidden = true;
      }, 'Clear annotations');
      btnClear.hidden = true;

      const btnPan = makeImgBtn('Pan', '', () => {
        st.panMode = !st.panMode;
        if (st.panMode) st.annotMode = false;
        btnPan.classList.toggle('on', st.panMode);
        btnAnnot.classList.remove('on');
        btnColor.hidden = true;
        applyImgTransform(st);
      }, 'Toggle drag to pan');

      const btnGrid = makeImgBtn('Grid', '', () => {
        st.gridMode = !st.gridMode;
        btnGrid.classList.toggle('on', st.gridMode);
        applyImgTransform(st);
      }, 'Toggle transparency grid');

      const sep = () => {
        const s = document.createElement('span');
        s.className = 'rex-isep';
        return s;
      };

      const setZoom = next => {
        st.scale = Math.max(0.25, Math.min(5, next));
        if (st.scale <= 1.01) { st.x = 0; st.y = 0; }
        applyImgTransform(st);
      };

      const btnMinus = makeImgBtn('−', 'rex-ibtn-sq', () => setZoom(st.scale - 0.25), 'Zoom out');
      const pctBtn = makeImgBtn('100%', 'rex-ibtn-pct', () => { st.scale = 1; st.x = 0; st.y = 0; applyImgTransform(st); }, 'Reset zoom (100%)');
      const btnPlus = makeImgBtn('+', 'rex-ibtn-sq', () => setZoom(st.scale + 0.25), 'Zoom in');
      const btnFit = makeImgBtn('Fit', '', () => { st.scale = 1; st.x = 0; st.y = 0; applyImgTransform(st); }, 'Fit to pane');
      const btnOne = makeImgBtn('1:1', '', () => {
        const prevT = img.style.transform;
        img.style.transform = 'none';
        const rect = img.getBoundingClientRect();
        img.style.transform = prevT;
        if (rect.width > 0 && img.naturalWidth > 0) {
          setZoom(Math.min(5, Math.max(0.25, img.naturalWidth / rect.width)));
        } else {
          setZoom(1);
        }
      }, 'Actual pixel size');

      const dimEl = document.createElement('span');
      dimEl.className = 'rex-img-info';
      st.pctBtn = pctBtn;
      st.dimEl = dimEl;

      bar.append(btnAnnot, btnColor, btnClear, btnPan, btnGrid, sep(), btnMinus, pctBtn, btnPlus, sep(), btnFit, btnOne, dimEl);
      media.append(bar, canvas);

      img.addEventListener('load', () => updateImgDims(st));
      updateImgDims(st);
      applyImgTransform(st);

      // Wheel zoom
      media.addEventListener('wheel', e => {
        if (e.target?.closest?.('.rex-img-bar')) return;
        e.preventDefault();
        setZoom(st.scale + (e.deltaY < 0 ? 0.15 : -0.15));
      }, { passive: false });

      // Pan drag
      let panning = false, px = 0, py = 0, ox = 0, oy = 0;
      media.addEventListener('pointerdown', e => {
        if (st.annotMode || e.button !== 0 || e.target?.closest?.('.rex-img-bar')) return;
        if (!st.panMode && st.scale <= 1.01) return;
        panning = true;
        px = e.clientX; py = e.clientY; ox = st.x; oy = st.y;
        media.setPointerCapture?.(e.pointerId);
      });
      media.addEventListener('pointermove', e => {
        if (!panning) return;
        st.x = ox + (e.clientX - px);
        st.y = oy + (e.clientY - py);
        applyImgTransform(st);
      });
      const stopPan = () => { panning = false; };
      media.addEventListener('pointerup', stopPan);
      media.addEventListener('pointercancel', stopPan);

      // Freehand annotation canvas
      let drawing = false, lx = 0, ly = 0;
      canvas.addEventListener('pointerdown', e => {
        if (!st.annotMode || e.button !== 0) return;
        fitCanvasToMedia(st);
        const r = canvas.getBoundingClientRect();
        drawing = true;
        lx = e.clientX - r.left;
        ly = e.clientY - r.top;
        canvas.setPointerCapture?.(e.pointerId);
      });
      canvas.addEventListener('pointermove', e => {
        if (!drawing || !ctx) return;
        const r = canvas.getBoundingClientRect();
        const nx = e.clientX - r.left;
        const ny = e.clientY - r.top;
        ctx.strokeStyle = IMG_COLORS[st.colorIdx];
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(lx, ly);
        ctx.lineTo(nx, ny);
        ctx.stroke();
        lx = nx; ly = ny;
        if (!st.hasStrokes) { st.hasStrokes = true; btnClear.hidden = false; }
      });
      const stopDraw = () => { drawing = false; };
      canvas.addEventListener('pointerup', stopDraw);
      canvas.addEventListener('pointercancel', stopDraw);
    });
  }

  function replaceFileLinksInTextNode(textNode) {
    const raw = textNode.nodeValue;
    if (!raw || !FILE_QUICK_RE.test(raw)) return false;
    FILE_MD_RE.lastIndex = 0;
    FILE_BARE_RE.lastIndex = 0;
    const hasMd = FILE_MD_RE.test(raw);
    FILE_MD_RE.lastIndex = 0;
    if (!hasMd && !FILE_BARE_RE.test(raw)) return false;
    FILE_BARE_RE.lastIndex = 0;

    const frag = document.createDocumentFragment();
    let cursor = 0;
    const pushBare = chunk => {
      let c2 = 0;
      FILE_BARE_RE.lastIndex = 0;
      let m2;
      while ((m2 = FILE_BARE_RE.exec(chunk)) !== null) {
        if (m2.index > c2) frag.append(chunk.slice(c2, m2.index));
        frag.append(makeFileChip('', m2[1]));
        c2 = m2.index + m2[0].length;
      }
      if (c2 < chunk.length) frag.append(chunk.slice(c2));
    };

    let m;
    while ((m = FILE_MD_RE.exec(raw)) !== null) {
      if (m.index > cursor) pushBare(raw.slice(cursor, m.index));
      frag.append(makeFileChip(m[1], m[2]));
      cursor = m.index + m[0].length;
    }
    if (cursor < raw.length) pushBare(raw.slice(cursor));
    textNode.parentNode?.replaceChild(frag, textNode);
    return true;
  }

  function cleanFileLinks() {
    const containers = document.querySelectorAll('.msg .md, .bubble .md');
    for (const root of containers) {
      for (const a of root.querySelectorAll('a[href]')) {
        if (a.dataset.rexFileCleaned) continue;
        const href = a.getAttribute('href') || '';
        if (!/^(?:file:|\/?[a-zA-Z]:[\\/])/i.test(href)) continue;
        a.dataset.rexFileCleaned = '1';
        a.replaceWith(makeFileChip(a.textContent, href));
      }
      if (!root.textContent || !FILE_QUICK_RE.test(root.textContent)) continue;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode(n) {
          const p = n.parentElement;
          if (!p || p.closest('pre, code, script, style, .rex-file-chip, .rex-splitter, #' + PANEL_ID)) return NodeFilter.FILTER_REJECT;
          return n.nodeValue && FILE_QUICK_RE.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
        },
      });
      const hits = [];
      let cur;
      while ((cur = walker.nextNode())) hits.push(cur);
      for (const tn of hits) replaceFileLinksInTextNode(tn);
    }
  }

  function start() {
    wireTopbarRailIntercept();
    injectButtons();
    syncPlusMenus();
    wireMentionEvents();
    cleanFileLinks();
    enhanceMdFileBadges();
    enhanceFileTabs();
    enhanceSteps();
    syncMediaViewers();
    initSplitters();
    initAutoSave();
    // Refresh live "Thinking  Xs" timer without triggering React re-renders
    setInterval(() => {
      if (document.querySelector('details.steps[data-ag-state="run"]')) enhanceSteps();
    }, 1000);
    const obs = new MutationObserver(mutations => {
      for (const m of mutations) {
        if (isOwnNode(m.target)) continue;
        scheduleSync();
        break;
      }
    });
    obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] });
    window.addEventListener('resize', scheduleSync);
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && isOpen) setOpen(false);
    });
  }

  // ===== Safe Debounced Auto-Save for Code Viewer (1.2s after typing stops) =====
  // Reuses Rex Desk's native Save button (keeps mtime conflict protection + toast + works in EN/KM/KO).
  function initAutoSave() {
    let timer = 0;
    let paused = false;

    const findUnsavedButton = () => {
      const btn = document.querySelector('section.fw:not(.hidden) .fw-bar button.btn.small.primary[title*="Ctrl+S"]');
      return btn || null;
    };

    const hasModalOpen = () => Boolean(document.querySelector('dialog[open], .dialog-back'));

    const scheduleAutoSave = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = 0;
        if (paused || hasModalOpen()) return;
        const btn = findUnsavedButton();
        if (!btn || btn.disabled) return;
        btn.click();
        // If Rex Desk pops a disk-conflict confirm dialog, pause auto-save until user saves/closes it
        setTimeout(() => {
          if (hasModalOpen()) paused = true;
        }, 350);
      }, 1200);
    };

    const onEditorActivity = e => {
      const target = e.target;
      if (!target || !target.closest?.('section.fw .fw-editor')) return;
      if (e.type === 'keydown' && (e.ctrlKey || e.metaKey || e.altKey)) {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          if (timer) { clearTimeout(timer); timer = 0; }
          paused = false;
        }
        return;
      }
      if (paused && !hasModalOpen()) paused = false;
      scheduleAutoSave();
    };

    document.addEventListener('input', onEditorActivity, true);
    document.addEventListener('paste', onEditorActivity, true);
    document.addEventListener('cut', onEditorActivity, true);
    document.addEventListener('keydown', onEditorActivity, true);
    document.addEventListener('click', e => {
      if (e.target?.closest?.('section.fw .fw-bar button[title*="Ctrl+S"]')) paused = false;
    }, true);
  }

  // ===== Antigravity-style Drag-Resize Vertical Splitters (Left Rail | Right Panel | Files/Code) =====
  const SPLIT_KEYS = {
    rail: 'rexdesk.split.rail',
    fw: 'rexdesk.split.fw',
    rxf: 'rexdesk.split.rxf',
    side: 'rexdesk.split.side',
    rxfMid: 'rexdesk.split.rxfMid',
  };
  const clamp = (v, min, max) => Math.max(min, Math.min(max, Math.round(v)));
  const saveNum = (k, v) => { try { localStorage.setItem(k, String(v)); } catch {} };
  const loadNum = k => { try { const n = Number(localStorage.getItem(k)); return Number.isFinite(n) && n > 0 ? n : 0; } catch { return 0; } };
  const dropNum = k => { try { localStorage.removeItem(k); } catch {} };

  let splitLeft = null;
  let splitRight = null;
  let splitMid = null;
  let dragging = false;

  function applySavedSizes() {
    const html = document.documentElement;
    const rail = loadNum(SPLIT_KEYS.rail);
    const fw = loadNum(SPLIT_KEYS.fw);
    const rxf = loadNum(SPLIT_KEYS.rxf);
    const side = loadNum(SPLIT_KEYS.side);
    const rxfMid = loadNum(SPLIT_KEYS.rxfMid);
    if (rail) html.style.setProperty('--rex-rail-w', `${clamp(rail, 190, 520)}px`);
    if (fw) html.style.setProperty('--fw-dock-w', `${clamp(fw, 320, Math.round(window.innerWidth * 0.72))}px`);
    if (rxf) html.style.setProperty('--rxf-w', `${clamp(rxf, 200, 520)}px`);
    if (side) html.style.setProperty('--rex-side-w', `${clamp(side, 240, Math.round(window.innerWidth * 0.58))}px`);
    if (rxfMid) html.style.setProperty('--rxf-open-w', `${clamp(rxfMid, 180, 440)}px`);
  }

  function rightPaneState() {
    const fw = document.querySelector('body:not(.fw-alone) > section.fw:not(.hidden):not(.big)');
    const rxf = document.getElementById(PANEL_ID);
    const rxfVis = Boolean(rxf && !rxf.hidden && !rxf.classList.contains('rxf-inline'));
    const sideOff = document.documentElement.classList.contains('side-off') || document.documentElement.classList.contains('rex-side-mini');
    const side = !sideOff ? document.querySelector('#side.on, .stage > .side.on') : null;
    const sideVis = Boolean(side && !fw && !rxfVis && side.getBoundingClientRect().width > 20);
    return { fw, rxf: rxfVis ? rxf : null, side: sideVis ? side : null };
  }

  function topOffset() {
    if (document.documentElement.classList.contains('has-win-bar')) return 40;
    const note = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--note-h')) || 0;
    return note;
  }

  function positionSplitters() {
    if (!splitLeft || !splitRight || !splitMid) return;
    const overlayOpen = Boolean(document.querySelector('.dialog-back, .page-view, [role="dialog"], [role="alertdialog"]'));
    if (window.innerWidth < 761 || document.body.classList.contains('fw-alone') || overlayOpen) {
      setHidden(splitLeft, true);
      setHidden(splitRight, true);
      setHidden(splitMid, true);
      return;
    }
    const top = topOffset();

    // Left splitter (right edge of .rail)
    const rail = document.querySelector('.rail');
    const railOff = document.documentElement.classList.contains('rail-off') || document.documentElement.classList.contains('rex-rail-mini');
    if (rail && !railOff) {
      const r = rail.getBoundingClientRect();
      if (r.width > 40) {
        setHidden(splitLeft, false);
        const wantTop = `${top}px`;
        const wantLeft = `${Math.round(r.right - 5)}px`;
        if (splitLeft.style.top !== wantTop) splitLeft.style.top = wantTop;
        if (splitLeft.style.left !== wantLeft) splitLeft.style.left = wantLeft;
      } else setHidden(splitLeft, true);
    } else setHidden(splitLeft, true);

    // Right & Middle splitters
    const { fw, rxf, side } = rightPaneState();
    const wideBoth = Boolean(fw && rxf && window.innerWidth >= 1180);

    if (wideBoth) {
      const fr = fw.getBoundingClientRect();
      const rr = rxf.getBoundingClientRect();
      const wantTop = `${top}px`;
      const midLeft = `${Math.round(fr.left - 5)}px`;
      const rightLeft = `${Math.round(rr.left - 5)}px`;
      setHidden(splitMid, false);
      if (splitMid.style.top !== wantTop) splitMid.style.top = wantTop;
      if (splitMid.style.left !== midLeft) splitMid.style.left = midLeft;
      setHidden(splitRight, false);
      if (splitRight.style.top !== wantTop) splitRight.style.top = wantTop;
      if (splitRight.style.left !== rightLeft) splitRight.style.left = rightLeft;
      if (splitRight.dataset.mode !== 'rxfMid') splitRight.dataset.mode = 'rxfMid';
    } else {
      setHidden(splitMid, true);
      const active = fw || rxf || side;
      if (active) {
        const ar = active.getBoundingClientRect();
        const wantTop = `${top}px`;
        const wantLeft = `${Math.round(ar.left - 5)}px`;
        const wantMode = fw ? 'fw' : rxf ? 'rxf' : 'side';
        setHidden(splitRight, false);
        if (splitRight.style.top !== wantTop) splitRight.style.top = wantTop;
        if (splitRight.style.left !== wantLeft) splitRight.style.left = wantLeft;
        if (splitRight.dataset.mode !== wantMode) splitRight.dataset.mode = wantMode;
      } else {
        setHidden(splitRight, true);
        if (splitRight.dataset.mode !== '') splitRight.dataset.mode = '';
      }
    }
  }

  function wireDrag(el, { onMove, onReset, title }) {
    el.className = 'rex-splitter';
    el.title = title;
    el.setAttribute('role', 'separator');
    el.setAttribute('aria-orientation', 'vertical');
    el.hidden = true;

    el.addEventListener('dblclick', e => {
      e.preventDefault();
      onReset();
      positionSplitters();
    });

    el.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault();
      dragging = true;
      el.classList.add('active');
      document.body.classList.add('rex-resizing');
      el.setPointerCapture?.(e.pointerId);

      const move = ev => {
        if (!dragging) return;
        onMove(ev.clientX);
        positionSplitters();
      };
      const up = () => {
        dragging = false;
        el.classList.remove('active');
        document.body.classList.remove('rex-resizing');
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        positionSplitters();
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    });
    return el;
  }

  function initSplitters() {
    if (document.getElementById('rex-split-left')) return;
    applySavedSizes();
    const html = document.documentElement;

    splitLeft = wireDrag(document.createElement('div'), {
      title: 'Drag to resize sidebar (double-click to reset)',
      onMove: x => {
        const w = clamp(x, 190, Math.min(520, Math.round(window.innerWidth * 0.42)));
        html.style.setProperty('--rex-rail-w', `${w}px`);
        saveNum(SPLIT_KEYS.rail, w);
      },
      onReset: () => {
        html.style.removeProperty('--rex-rail-w');
        dropNum(SPLIT_KEYS.rail);
      },
    });
    splitLeft.id = 'rex-split-left';

    splitRight = wireDrag(document.createElement('div'), {
      title: 'Drag to resize right panel (double-click to reset)',
      onMove: x => {
        const mode = splitRight.dataset.mode;
        if (mode === 'fw') {
          const w = clamp(window.innerWidth - x, 320, Math.round(window.innerWidth * 0.72));
          html.style.setProperty('--fw-dock-w', `${w}px`);
          saveNum(SPLIT_KEYS.fw, w);
        } else if (mode === 'rxf') {
          const w = clamp(window.innerWidth - x, 200, Math.min(520, Math.round(window.innerWidth * 0.45)));
          html.style.setProperty('--rxf-w', `${w}px`);
          saveNum(SPLIT_KEYS.rxf, w);
        } else if (mode === 'rxfMid') {
          const fw = document.querySelector('body:not(.fw-alone) > section.fw:not(.hidden):not(.big)');
          const fwLeft = fw ? fw.getBoundingClientRect().left : window.innerWidth;
          const w = clamp(fwLeft - x, 180, 440);
          html.style.setProperty('--rxf-open-w', `${w}px`);
          saveNum(SPLIT_KEYS.rxfMid, w);
        } else if (mode === 'side') {
          const w = clamp(window.innerWidth - x, 240, Math.round(window.innerWidth * 0.58));
          html.style.setProperty('--rex-side-w', `${w}px`);
          saveNum(SPLIT_KEYS.side, w);
        }
      },
      onReset: () => {
        const mode = splitRight.dataset.mode;
        if (mode === 'fw') { html.style.removeProperty('--fw-dock-w'); dropNum(SPLIT_KEYS.fw); }
        else if (mode === 'rxf') { html.style.removeProperty('--rxf-w'); dropNum(SPLIT_KEYS.rxf); }
        else if (mode === 'rxfMid') { html.style.removeProperty('--rxf-open-w'); dropNum(SPLIT_KEYS.rxfMid); }
        else if (mode === 'side') { html.style.removeProperty('--rex-side-w'); dropNum(SPLIT_KEYS.side); }
      },
    });
    splitRight.id = 'rex-split-right';

    splitMid = wireDrag(document.createElement('div'), {
      title: 'Drag to resize code panel (double-click to reset)',
      onMove: x => {
        const w = clamp(window.innerWidth - x, 320, Math.round(window.innerWidth * 0.72));
        html.style.setProperty('--fw-dock-w', `${w}px`);
        saveNum(SPLIT_KEYS.fw, w);
      },
      onReset: () => {
        html.style.removeProperty('--fw-dock-w');
        dropNum(SPLIT_KEYS.fw);
      },
    });
    splitMid.id = 'rex-split-mid';

    document.body.append(splitLeft, splitRight, splitMid);
    positionSplitters();
    setTimeout(positionSplitters, 350);
    setTimeout(positionSplitters, 1200);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();

// Manage accounts: navigate once. Settings.close queues history.back() after the click.
(() => {
  const key = Symbol.for('rex.custom.manageAccounts');
  if (window[key]) return;
  window[key] = true;
  window.addEventListener('click', event => {
    const button = event.target.closest?.('.settings-pop button.btn');
    if (!button || button.disabled || !/^#\/settings(?:[/?]|$)/.test(location.hash)) return;
    if (!button.matches(".st-box > .st-tip + button:last-child") || !button.parentElement.nextElementSibling?.matches('[data-st-part-localai]') ||
        !button.closest('.settings-pop').querySelector('[data-st-part-accounts]')) return;
    // Leave the native handler intact if a future version removes the router bridge.
    if (typeof window.__rexCtx?.open !== 'function') return;
    window.__rexCtx.open('ais');
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
})();
