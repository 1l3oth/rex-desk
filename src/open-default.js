import { spawn } from 'node:child_process';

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
  spawner(command, args, { detached: true, stdio: 'ignore', windowsHide: true, ...options }).unref();
  return { opened: true };
}
