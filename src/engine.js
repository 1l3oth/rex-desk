// What runs our server and agents: on Windows, in the installed app, Node under our own name (desktop/engine.mjs), else plain Node.
export const ENGINE = 'rex-desk-engine.exe';
/** Whether a program of this name can be running a script: every Node, and ours. Versions up to 0.1.8 brought a node.exe. */
export const isNode = name => /^(?:node|rex-desk-engine)(?:\.exe)?$/i.test(name);
