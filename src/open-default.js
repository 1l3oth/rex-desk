import { spawn } from 'node:child_process';
import path from 'node:path';

// No shell: "cmd /c start" reads & and | in names as commands, so the path goes to Explorer as one quoted argument.
export function openCommand(target, { platform = process.platform, url = false } = {}) {
  const value = String(target || '');
  if (!value) throw new Error('Nothing to open.');
  if (platform === 'win32') {
    if (url) {
      const address = new URL(value);
      if (!['http:', 'https:'].includes(address.protocol)) throw new Error('Only web addresses open this way.');
      return ['rundll32.exe', ['url.dll,FileProtocolHandler', address.href], {}];
    }
    if (/["\0\r\n]/.test(value)) throw new Error('That file name cannot be opened.');
    return ['explorer.exe', [`"${value}"`], { windowsVerbatimArguments: true }];
  }
  return [platform === 'darwin' ? 'open' : 'xdg-open', [value], {}];
}
export function openDefault(target, { platform = process.platform, url = false, spawner = spawn } = {}) {
  const [command, args, options] = openCommand(target, { platform, url });
  const child = spawner(command, args, { detached: true, stdio: 'ignore', windowsHide: true, ...options });
  child.on?.('error', error => console.error('open:', error.message)); child.unref();
  return { opened: true };
}
// Explorer takes /select and the path in quotes as one word, passed as written: quotes around all of it lose a path with a space.
export function selectCommand(file, { platform = process.platform } = {}) {
  const value = String(file || '');
  if (!value) throw new Error('Nothing to show.');
  if (platform === 'win32') {
    if (/["\0\r\n]/.test(value)) throw new Error('That file name cannot be opened.');
    return ['explorer.exe', [`/select,"${value}"`], { windowsVerbatimArguments: true }];
  }
  return platform === 'darwin' ? ['open', ['-R', value], {}] : ['xdg-open', [path.dirname(value)], {}];
}
// Shows a file selected in its folder. The window must not start hidden, so there is no windowsHide here.
export function showInFolder(file, { platform = process.platform, spawner = spawn } = {}) {
  const [command, args, options] = selectCommand(file, { platform });
  const child = spawner(command, args, { detached: true, stdio: 'ignore', ...options });
  child.on('error', error => console.error('show in folder:', error.message)); child.unref();
  return { opened: true };
}
