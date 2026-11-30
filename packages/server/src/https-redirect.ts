import type { Server as HttpsServer } from "node:https";
import type { Socket } from "node:net";

const MAX_HTTP_HEADER_BYTES = 32 * 1024;
const SNIFF_TIMEOUT_MS = 15_000;

/**
 * Build a redirect for a plain HTTP request that arrived on the HTTPS port.
 * Returns null when the request line or host cannot be used safely.
 */
export function httpsRedirectResponse(requestHead: string): string | null {
  const [requestLine, ...headerLines] = requestHead.split("\r\n");
  const match = requestLine?.match(/^([A-Z]+)\s+(\S+)\s+HTTP\/1\.[01]$/);
  if (!match) return null;

  let target = match[2];
  if (!target.startsWith("/")) {
    try {
      const absolute = new URL(target);
      target = `${absolute.pathname}${absolute.search}`;
    } catch {
      target = "/";
    }
  }

  const hostLine = headerLines.find((line) => /^host:/i.test(line));
  const host = hostLine?.slice(hostLine.indexOf(":") + 1).trim() ?? "";
  if (!host || !/^[A-Za-z0-9.[\]:-]+$/.test(host)) return null;

  return [
    "HTTP/1.1 308 Permanent Redirect",
    `Location: https://${host}${target}`,
    "Connection: close",
    "Content-Length: 0",
    "",
    "",
  ].join("\r\n");
}

/**
 * Detect a plain HTTP request on the TLS listener and answer with a redirect
 * to HTTPS. Genuine TLS handshakes are replayed into the original listener on
 * the same socket, so client addresses and all normal HTTPS behaviour remain
 * unchanged.
 */
export function installHttpToHttpsRedirect(server: HttpsServer): void {
  const tlsListeners = server.listeners("connection") as Array<
    (socket: Socket) => void
  >;
  server.removeAllListeners("connection");

  server.on("connection", (socket: Socket) => {
    socket.pause();
    let buffer = Buffer.alloc(0);
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) socket.destroy();
    }, SNIFF_TIMEOUT_MS);
    timer.unref?.();

    const cleanup = () => {
      settled = true;
      clearTimeout(timer);
      socket.removeListener("data", onData);
    };

    const forwardTls = () => {
      cleanup();
      socket.pause();
      socket.unshift(buffer);
      for (const listener of tlsListeners) listener.call(server, socket);
    };

    const onData = (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      const first = buffer[0];
      if (first === undefined) return;

      // TLS handshakes start with a handshake record (0x16). Anything that
      // does not look like an HTTP method is forwarded as TLS too.
      if (first !== 0x16 && !(first >= 0x41 && first <= 0x5a)) {
        forwardTls();
        return;
      }
      if (first === 0x16) {
        forwardTls();
        return;
      }

      const headerEnd = buffer.indexOf("\r\n\r\n");
      if (headerEnd < 0 && buffer.length < MAX_HTTP_HEADER_BYTES) return;
      cleanup();
      const response =
        headerEnd >= 0
          ? httpsRedirectResponse(buffer.toString("latin1", 0, headerEnd + 4))
          : null;
      if (response) {
        socket.end(response);
      } else {
        socket.destroy();
      }
    };

    socket.on("error", () => {
      cleanup();
    });
    socket.on("data", onData);
    socket.resume();
  });
}
