// Windows: how to start a console program that must keep running after Rex Desk closes, without any window.
// Node's own detached start gives a program no console at all: PowerShell then ends without running its script, and every
// console program such a process starts opens a new window of its own. `start` lets it outlive this server, and
// `conhost --headless` gives it a console that is never shown, which its own programs share.
export const headless = (command, args = []) => ['cmd.exe', ['/d', '/c', 'start', '""', 'conhost.exe', '--headless', command, ...args]];
