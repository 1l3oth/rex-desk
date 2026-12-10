import { makeRuntime } from './hosts.js';

const result = await makeRuntime(JSON.parse(process.argv[2])).catch(error => ({ error: error.message }));
process.stdout.write(`${JSON.stringify(result)}\n`);
