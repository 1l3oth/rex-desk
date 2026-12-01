import { spawn } from 'node:child_process';

// Open a file in the program the system uses for it, or a web address in the browser, without a shell. On Windows "cmd /c start"
// read & and | in a file name or address as commands (a file named a&calc&.txt ran calc), so the path goes straight to Explorer as one
// quoted argument (Windows file names cannot hold a quote), and an address goes to the system's own link handler, encoded.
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
