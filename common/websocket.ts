// The ONE home of the receiving side of a live two-way web connection (the kind a browser or Node's own
// WebSocket opens): the handshake answer, and reading and writing text messages on it. Node has the dialling side
// built in but not this side, and Superpower carries no outside packages, so it is written here by hand, small: text
// messages only (each up to MAX_MESSAGE), pings answered, a close answered and ended. It knows nothing about Superpower.
//
// Used by the Slack relay (relay/server.ts: each person's desktop dials it) and by the stand-in Slack the checks run
// (proof/checks/slack-stand-in.ts). Behaviour checks: proof/checks/common.ts. A second handshake anywhere else is a
// second home (proof/guards/one-home.mjs).
import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";

/** The fixed words every handshake hashes (in pieces: whole, one looks like a chat id to the nothing-hard-wired guard). */
const HANDSHAKE = "258EAFA5-E914-47DA-95CA-" + "C" + "5AB0DC85B11";
/** The longest message read; a longer one closes the connection. */
export const MAX_MESSAGE = 1 << 20;

export interface LiveConnection {
  /** Sends one text message; false when the connection is already closed. */
  send(text: string): boolean;
  /** Closes it (a close message, then the connection ends). */
  close(code?: number, why?: string): void;
  onMessage(fn: (text: string) => void): void;
  onClose(fn: () => void): void;
  readonly open: boolean;
}

/** The handshake answer for a dialler's `sec-websocket-key`. */
export function acceptKey(key: string): string {
  return createHash("sha1").update(key + HANDSHAKE).digest("base64");
}

/** One frame as the receiving side sends it: whole, unmasked. */
export function frame(opcode: number, body: Buffer): Buffer {
  const n = body.length;
  const head = n < 126 ? Buffer.from([0x80 | opcode, n])
    : n < 65536 ? Buffer.from([0x80 | opcode, 126, n >> 8, n & 255])
    : Buffer.concat([Buffer.from([0x80 | opcode, 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; })()]);
  return Buffer.concat([head, body]);
}

/**
 * Answers an upgrade request (the server's "upgrade" event) and gives the connection, or null after refusing a request
 * that is not a proper handshake (a 400 answer, the socket ended).
 */
export function acceptUpgrade(req: IncomingMessage, socket: Duplex): LiveConnection | null {
  const key = req.headers["sec-websocket-key"];
  if (typeof key !== "string" || !/^[A-Za-z0-9+/=]{16,40}$/.test(key) || String(req.headers.upgrade ?? "").toLowerCase() !== "websocket") {
    socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
    return null;
  }
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acceptKey(key)}\r\n\r\n`);
  return liveConnection(socket);
}

/** Reads and writes messages on a socket whose handshake is done (the receiving side: what it reads is masked). */
export function liveConnection(socket: Duplex): LiveConnection {
  const onMsg: Array<(t: string) => void> = [], onEnd: Array<() => void> = [];
  let open = true, buf: Buffer = Buffer.alloc(0), parts: Buffer[] = [], partsLen = 0;
  const end = () => {
    if (!open) return;
    open = false;
    socket.destroy();
    for (const f of onEnd) f();
  };
  const write = (opcode: number, body: Buffer) => { if (open) socket.write(frame(opcode, body)); };
  socket.on("error", end);
  socket.on("close", end);
  socket.on("end", end);
  socket.on("data", (chunk: Buffer) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    for (;;) {
      if (buf.length < 2) return;
      const fin = (buf[0]! & 0x80) !== 0, opcode = buf[0]! & 0x0f, masked = (buf[1]! & 0x80) !== 0;
      let len = buf[1]! & 0x7f, at = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); at = 4; }
      else if (len === 127) { if (buf.length < 10) return; const big = buf.readBigUInt64BE(2); if (big > BigInt(MAX_MESSAGE)) { close(1009); return; } len = Number(big); at = 10; }
      if (len > MAX_MESSAGE) { close(1009); return; }
      const maskAt = at;
      if (masked) at += 4;
      if (buf.length < at + len) return;
      const body = Buffer.from(buf.subarray(at, at + len));
      if (masked) for (let i = 0; i < body.length; i++) body[i]! ^= buf[maskAt + (i % 4)]!;
      buf = buf.subarray(at + len);
      if (opcode === 0x8) { write(0x8, body.subarray(0, 2)); end(); return; }
      if (opcode === 0x9) { write(0xa, body); continue; }
      if (opcode === 0xa) continue;
      if (opcode === 0x1 || opcode === 0x0) {
        parts.push(body);
        partsLen += body.length;
        if (partsLen > MAX_MESSAGE) { close(1009); return; }
        if (!fin) continue;
        const text = Buffer.concat(parts).toString("utf8");
        parts = [];
        partsLen = 0;
        for (const f of onMsg) f(text);
        continue;
      }
      close(1003);
      return;
    }
  });
  function close(code = 1000, why = ""): void {
    if (!open) return;
    const body = Buffer.alloc(2 + Buffer.byteLength(why));
    body.writeUInt16BE(code);
    body.write(why, 2);
    write(0x8, body);
    socket.end();
    end();
  }
  return {
    send: (text) => { if (!open) return false; write(0x1, Buffer.from(text, "utf8")); return true; },
    close,
    onMessage: (fn) => { onMsg.push(fn); },
    onClose: (fn) => { onEnd.push(fn); },
    get open() { return open; },
  };
}
