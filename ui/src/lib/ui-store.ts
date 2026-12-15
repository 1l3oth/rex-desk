import { create } from 'zustand';

export type Theme = 'light' | 'dark' | 'system';
const THEME_KEY = 'rex-desk-theme';
const system = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;

const readTheme = (): Theme => {
  try { const saved = localStorage.getItem(THEME_KEY); if (saved === 'light' || saved === 'dark' || saved === 'system') return saved; } catch { /* storage blocked */ }
  return 'system';
};
const applyTheme = (theme: Theme) => { document.documentElement.dataset.theme = theme === 'system' ? (system?.matches ? 'dark' : 'light') : theme; };

// action: one button in the toast, like Show in folder after a download.
export type ToastAction = { label: string; run: () => void };
type Toast = { text: string; bad?: boolean; action?: ToastAction } | null;

type UiState = {
  theme: Theme;
  toast: Toast;
  setTheme: (theme: Theme) => void;
  say: (text: string, bad?: boolean, action?: ToastAction) => void;
};

let toastTimer = 0;

// UI-only state (theme, toast). Server data lives in the Query cache, never here.
export const useUi = create<UiState>(set => ({
  theme: readTheme(),
  toast: null,
  setTheme: theme => { try { localStorage.setItem(THEME_KEY, theme); } catch { /* storage blocked */ } applyTheme(theme); set({ theme }); },
  say: (text, bad = false, action) => { clearTimeout(toastTimer); set({ toast: { text, bad, ...(action ? { action } : {}) } }); toastTimer = window.setTimeout(() => set({ toast: null }), action ? 8000 : bad ? 6000 : 3000); },
}));

system?.addEventListener('change', () => { if (useUi.getState().theme === 'system') applyTheme('system'); });
