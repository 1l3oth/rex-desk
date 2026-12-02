import { createInterface } from 'node:readline';
import { stopTree } from './processes.js';

// A JSON-RPC connection to a program over its stdin and stdout, one message per line: Codex's app-server and Antigravity's
// acp both talk this way. A subclass starts the program and calls listen(child); everything after that is shared.
//   label: the program's name in errors ("Codex request failed.").
//   jsonrpc: true adds jsonrpc: "2.0" to every message (Antigravity wants it, Codex does not).
//   strict: true ends the connection on a line that is not JSON (Codex); false skips it (Antigravity prints other lines).
//   interactiveOnly: the error a request from the program gets when this run cannot answer it (no onRequest).
export class LineRpcClient {
  constructor({ label, jsonrpc = false, strict = false, interactiveOnly, env = process.env, cwd, onNotification = () => {}, onRequest, onError = () => {}, timeoutMs }) {
    Object.assign(this, { label, envelope: jsonrpc ? { jsonrpc: '2.0' } : {}, strict, interactiveOnly, env, cwd, onNotification, onRequest, onError, timeoutMs });
    this.pending = new Map(); this.nextId = 0; this.closed = false;
  }
  listen(child) {
    this.child = child;
    child.stdin.on('error', error => { if (!this.closed) this.fail(error); });
    // stderr may contain account or MCP details; errors shown to the person come from protocol responses.
    child.stderr.resume();
    this.lines = createInterface({ input: child.stdout });
    this.lines.on('line', line => {
      let message;
      try { message = JSON.parse(line); } catch { if (this.strict) this.fail(new Error(`${this.label} returned an invalid protocol message.`)); return; }
      if (message.method && message.id !== undefined) {
        Promise.resolve().then(() => {
          if (!this.onRequest) throw new Error(this.interactiveOnly);
          return this.onRequest(message.method, message.params || {});
        }).then(result => this.send({ ...this.envelope, id: message.id, result }), error => this.send({ ...this.envelope, id: message.id, error: { code: -32603, message: error.message } })).catch(() => {});
      } else if (message.method) {
        try { this.onNotification(message.method, message.params || {}); } catch (error) { this.fail(error); }
      } else {
        const pending = this.pending.get(message.id); if (!pending) return;
        this.pending.delete(message.id); clearTimeout(pending.timer);
        if (message.error) pending.reject(new Error(message.error.message || `${this.label} request failed.`)); else pending.resolve(message.result);
      }
    });
  }
  send(message) { if (this.closed) throw new Error(`${this.label} connection closed.`); this.child.stdin.write(`${JSON.stringify(message)}\n`); }
  notify(method, params = {}) { try { this.send({ ...this.envelope, method, params }); } catch {} }
  // timeoutMs 0: no time limit (a prompt turn runs for as long as the agent works).
  request(method, params = {}, timeoutMs = this.timeoutMs) {
    return new Promise((resolve, reject) => {
      const id = ++this.nextId;
      const timer = timeoutMs ? setTimeout(() => { this.pending.delete(id); reject(new Error(`${this.label} ${method} timed out.`)); }, timeoutMs) : null;
      this.pending.set(id, { resolve, reject, timer });
      try { this.send({ ...this.envelope, id, method, params }); } catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error); }
    });
  }
  fail(error) { if (this.closed) return; this.onError(error); this.close(error); }
  close(error = new Error(`${this.label} connection closed.`)) {
    if (this.closed) return;
    this.closed = true;
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(error); }
    this.pending.clear(); this.lines?.close(); this.child?.stdin.end(); stopTree(this.child);
  }
}
