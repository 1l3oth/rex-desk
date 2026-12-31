// The list of all pages (ui/src/routeTree.gen.ts) is made by the page build and stands in no commit. The type check needs it too, so it is made here, as the build does it.
import { mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { Generator, getConfig } from '@tanstack/router-generator';

const root = path.resolve(import.meta.dirname, '..'), ui = path.join(root, 'ui'), made = path.join(ui, 'src', 'routeTree.gen.ts'), tmpDir = path.join(root, '.local', 'routes');
mkdirSync(tmpDir, { recursive: true });
const config = getConfig({ target: 'react', autoCodeSplitting: true, routesDirectory: path.join(ui, 'src', 'routes'), generatedRouteTree: made, tmpDir, disableLogging: true }, ui);
await new Generator({ config, root: ui }).run();
if (!statSync(made, { throwIfNoEntry: false })) { console.error(`Could not make ${made}. Run npm run build:ui once.`); process.exitCode = 1; }
