'use strict';
// ============================================================================
// vnc.js — carries a machine's screen to the browser. The page's viewer
// (noVNC, in public/novnc) speaks VNC over a WebSocket; QEMU speaks VNC on a
// socket only this app can reach. This file is the small WebSocket server in
// between (RFC 6455, binary frames only), so the screen is reachable only
// through the app's own sign-in, never directly on the network.
// ============================================================================
const net = require('net');
const crypto = require('crypto');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';   // fixed by the WebSocket standard
const MAX_FRAME = 16 * 1024 * 1024;

// One WebSocket frame from the server (never masked).
function frame(payload, opcode = 0x2) {
  const len = payload.length;
  let head;
  if (len < 126) head = Buffer.from([0x80 | opcode, len]);
  else if (len < 65536) { head = Buffer.alloc(4); head[0] = 0x80 | opcode; head[1] = 126; head.writeUInt16BE(len, 2); }
  else { head = Buffer.alloc(10); head[0] = 0x80 | opcode; head[1] = 127; head.writeUInt32BE(0, 2); head.writeUInt32BE(len, 6); }
  return Buffer.concat([head, payload]);
}

// Refuse an upgrade request with a plain HTTP answer.
function refuse(socket, status, text) {
  socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}`);
}

// Turn the browser's upgrade request into a WebSocket and connect it to the
// VNC socket at `sockPath`. onClose() is called when either side closes;
// onInput() when the person uses the keyboard or mouse (VNC messages 4 and 5,
// clipboard 6, and QEMU's own key message 255), for the idle shutdown.
function bridge(req, socket, head, sockPath, onClose, onInput) {
  const key = String(req.headers['sec-websocket-key'] || '');
  if (String(req.headers.upgrade || '').toLowerCase() !== 'websocket' || !/^[A-Za-z0-9+/=]{16,40}$/.test(key)) return refuse(socket, 400, 'Bad Request');
  const offered = String(req.headers['sec-websocket-protocol'] || '').split(',').map((s) => s.trim()).filter(Boolean);
  const vnc = net.createConnection(sockPath);
  let open = false;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    try { if (open) socket.end(frame(Buffer.from([0x03, 0xe8]), 0x8)); else refuse(socket, 502, 'The machine\u2019s screen isn\u2019t available.'); } catch { /* gone */ }
    vnc.destroy();
    setTimeout(() => socket.destroy(), 1000).unref();
    if (onClose) onClose();
  };
  vnc.once('connect', () => {
    open = true;
    const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
    socket.write([
      'HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade', `Sec-WebSocket-Accept: ${accept}`,
      ...(offered.includes('binary') ? ['Sec-WebSocket-Protocol: binary'] : []), '', '',
    ].join('\r\n'));
    socket.setNoDelay(true);
    // Screen updates: QEMU → browser.
    vnc.on('data', (d) => { if (!socket.write(frame(d))) vnc.pause(); });
    socket.on('drain', () => vnc.resume());
    // Keys and mouse: browser → QEMU.
    let buf = head && head.length ? Buffer.from(head) : Buffer.alloc(0);
    socket.on('data', (d) => {
      buf = buf.length ? Buffer.concat([buf, d]) : d;
      while (buf.length >= 2) {
        const op = buf[0] & 0x0f;
        const masked = buf[1] & 0x80;
        let len = buf[1] & 0x7f;
        let off = 2;
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
        else if (len === 127) { if (buf.length < 10) return; if (buf.readUInt32BE(2)) return close(); len = buf.readUInt32BE(6); off = 10; }
        if (!masked || len > MAX_FRAME) return close();          // browsers always mask; nothing is that big
        if (buf.length < off + 4 + len) return;                   // wait for the rest of the frame
        const mask = buf.subarray(off, off + 4);
        const data = Buffer.from(buf.subarray(off + 4, off + 4 + len));
        for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
        buf = buf.subarray(off + 4 + len);
        if (op === 0x8) return close();                           // close
        if (op === 0x9) { socket.write(frame(data, 0xA)); continue; }   // ping → pong
        if (op === 0xA) continue;                                 // pong
        if (onInput && data.length && (data[0] === 4 || data[0] === 5 || data[0] === 6 || data[0] === 255)) onInput();
        if (data.length && !vnc.write(data)) socket.pause();      // data (and continuations)
      }
    });
    vnc.on('drain', () => socket.resume());
  });
  vnc.on('error', close);
  vnc.on('close', close);
  socket.on('error', close);
  socket.on('close', close);
}

module.exports = { bridge, refuse };
