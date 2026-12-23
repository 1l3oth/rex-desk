// Reaching our own servers from networks where a browser works but Node's defaults do not.
import net from 'node:net';
import tls from 'node:tls';

const UNSENT = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT']);

// Node gives each address 250 ms to connect and then drops it, so a slow line with half-working IPv6 fails on every address.
// Node also trusts only its own certificate list, so an antivirus or office network that checks traffic blocks it.
export function prepareNetwork({ system } = {}) {
  net.setDefaultAutoSelectFamilyAttemptTimeout(5000);
  try { tls.setDefaultCACertificates([...new Set([...tls.getCACertificates('default'), ...(system || tls.getCACertificates('system'))])]); }
  catch (error) { console.error(`This computer's own certificates were not added: ${error.message}`); }
}

export function failReason(error) {
  const cause = error?.cause || error;
  if (error?.name === 'TimeoutError') return 'TIMEOUT';
  return String(cause?.code || cause?.errors?.find(item => item.code)?.code || '').replace(/[^A-Z0-9_]/g, '') || 'UNKNOWN';
}
// True only when no connection was made, so the request can be sent again without doing anything twice.
const unsent = error => UNSENT.has(failReason(error)) && !['read', 'write'].includes(error?.cause?.syscall);

export async function reach(send, { wait = 700 } = {}) {
  try { return await send(); }
  catch (error) { if (!unsent(error)) throw error; await new Promise(resolve => setTimeout(resolve, wait)); return send(); }
}
