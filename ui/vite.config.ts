import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { xtermStyles } from './xterm-styles.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const publicDir = fileURLToPath(new URL('../public/', import.meta.url));

// The classic page's modules import each other by site path ('/chat-rooms.js'); in the React build those are the files in public/.
const classicModules = {
  name: 'classic-modules',
  enforce: 'pre' as const,
  resolveId(id: string, importer?: string) {
    if (!importer) return null;
    // Big vendor files and guides stay on the server and load when needed, as in the classic page.
    if (/^\/(vendor|guides)\/.*\.m?js$/.test(id)) return { id, external: true };
    if (!/^\/[\w.-]+\.js$/.test(id) || !existsSync(`${publicDir}${id.slice(1)}`)) return null;
    return `${publicDir}${id.slice(1)}`;
  },
};

// nextstepjs names only its whole in "exports", and that also loads its Next.js half: its two files for React are taken by their place.
const nextstep = createRequire(import.meta.url).resolve.paths('nextstepjs')!.map(folder => `${folder}/nextstepjs/dist`).find(folder => existsSync(folder)) || '';

export default defineConfig({
  root: here,
  base: '/app/',
  resolve: { alias: { nextstep } },
  plugins: [
    classicModules,
    xtermStyles,
    tanstackRouter({ target: 'react', autoCodeSplitting: true, routesDirectory: `${here}src/routes`, generatedRouteTree: `${here}src/routeTree.gen.ts` }),
    react(),
  ],
  build: {
    outDir: fileURLToPath(new URL('../public/app', import.meta.url)),
    emptyOutDir: true,
    target: 'es2022',
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
  },
  optimizeDeps: { exclude: ['@xterm/xterm'] },
  server: {
    port: 5173,
    proxy: { '/api': 'http://127.0.0.1:4317', '/i18n': 'http://127.0.0.1:4317', '/door': 'http://127.0.0.1:4317', '/fonts': 'http://127.0.0.1:4317', '/connectors': 'http://127.0.0.1:4317' },
  },
});
