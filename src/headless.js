// Node's detached start gives no console (PowerShell skips its script, children open windows); conhost --headless fixes it.
export const headless = (command, args = []) => ['cmd.exe', ['/d', '/c', 'start', '""', 'conhost.exe', '--headless', command, ...args]];
