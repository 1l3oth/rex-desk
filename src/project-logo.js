// Logos over 60 KB are skipped (an avatar travels to other computers); the agent gets a robot avatar instead.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const LIMIT = 60 * 1024;
const TYPES = { '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
const FOLDERS = ['', 'public', 'assets', 'src/assets', 'static', 'images', 'img', 'public/images', 'public/img', 'src/images', 'resources', '.github', 'docs'];
const NAMES = ['logo.svg', 'logo.png', 'logo.webp', 'logo-mark.svg', 'mark.svg', 'icon.svg', 'favicon.svg', 'apple-touch-icon.png', 'icon.png', 'logo.jpg', 'favicon.png', 'icon-192.png', 'icon-512.png', 'android-chrome-192x192.png'];
const APP_ICONS = ['app/icon.svg', 'app/icon.png', 'src/app/icon.svg', 'src/app/icon.png', 'app/apple-icon.png', 'src/app/apple-icon.png', // Next.js
  'src-tauri/icons/128x128.png', 'src-tauri/icons/icon.png', 'desktop/src-tauri/icons/128x128.png', 'build/icon.png', 'electron/icon.png', 'resources/icon.png', 'app/src/main/res/mipmap-xxhdpi/ic_launcher.png', 'app/src/main/res/mipmap-xhdpi/ic_launcher.png', 'ios/Runner/Assets.xcassets/AppIcon.appiconset/Icon-App-60x60@3x.png'];

const usable = file => {
  try {
    if (!existsSync(file) || !statSync(file).isFile()) return false;
    const size = statSync(file).size;
    return size > 0 && size <= LIMIT && Boolean(TYPES[path.extname(file).toLowerCase()]);
  } catch { return false; }
};
// An SVG that carries a script or loads something from elsewhere is left alone.
const safeSvg = text => !/<script|on[a-z]+\s*=|javascript:|<foreignObject|xlink:href\s*=\s*["']?https?:|href\s*=\s*["']?https?:/i.test(text);

export function logoCandidates(root) {
  const found = [];
  for (const folder of FOLDERS) for (const name of NAMES) found.push(path.join(root, folder, name));
  for (const icon of APP_ICONS) found.push(path.join(root, icon));
  for (const folder of ['', 'public', 'assets', 'src/assets', 'static', 'images']) {
    try { for (const name of readdirSync(path.join(root, folder))) if (/logo/i.test(name) && TYPES[path.extname(name).toLowerCase()]) found.push(path.join(root, folder, name)); } catch { /* no such folder */ }
  }
  return [...new Set(found)];
}

export function findProjectLogo(root) {
  if (!root || !existsSync(root)) return null;
  for (const file of logoCandidates(root)) {
    if (!usable(file)) continue;
    const type = TYPES[path.extname(file).toLowerCase()], bytes = readFileSync(file);
    if (type === 'image/svg+xml' && !safeSvg(bytes.toString('utf8'))) continue;
    return { file, dataUrl: `data:${type};base64,${bytes.toString('base64')}` };
  }
  return null;
}
