// Every connection the server cuts, or that ends before its answer was sent, is written to the error log with its reason,
// so an agent's ECONNRESET can be matched to what the server saw. At most `perMinute` lines a minute, then one count.
export function cutLog({ write = line => console.error(line), perMinute = 30, now = Date.now } = {}) {
  let minute = 0, told = 0, more = 0;
  const say = text => {
    const at = now(), slot = Math.floor(at / 60000);
    if (slot !== minute) { if (more) write(`${new Date(at).toISOString()} Rex Desk server: ${more} more cut connections last minute`); minute = slot; told = 0; more = 0; }
    if (told >= perMinute) { more++; return; }
    told++; write(`${new Date(at).toISOString()} Rex Desk server ${text}`);
  };
  return {
    // Node's own answer to a broken request, with the cause logged first.
    clientError(error, socket) {
      say(`cut a connection: ${error.code || 'error'} ${String(error.message || '').slice(0, 120)}`);
      if (error.code === 'ECONNRESET' || !socket.writable) { socket.destroy(); return; }
      socket.end(`HTTP/1.1 ${error.code === 'HPE_HEADER_OVERFLOW' ? '431 Request Header Fields Too Large' : '400 Bad Request'}\r\nConnection: close\r\n\r\n`);
    },
    // A response closed before it finished: the caller hung up, or the socket broke under it.
    closed(request, response, what, at) {
      if (response.writableFinished) return;
      if (/event-stream/.test(String(response.getHeader?.('content-type') || ''))) return;
      const socket = request.socket, reason = socket?.errored?.code || (request.destroyed && !request.complete ? 'the caller closed it before sending it all' : 'the caller closed it before the answer');
      say(`ended ${what} after ${now() - at} ms without its answer (${reason})`);
    },
  };
}
