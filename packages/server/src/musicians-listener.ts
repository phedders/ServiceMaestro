import type { FastifyInstance } from "fastify";
import type { Server as HttpsServer } from "node:https";
import type { Server as SocketServer } from "socket.io";
import type { MusiciansListenerProtocol, MusiciansListenerStatus } from "@sm/shared";
import { buildApp } from "./app.js";
import { DISPLAY_PORT, HOST, PORT } from "./config.js";
import { startHeartbeat } from "./heartbeat.js";
import { installHttpToHttpsRedirect } from "./https-redirect.js";
import { live } from "./live.js";
import { getAppSettings } from "./settings.js";
import { prepareControlTls } from "./tls.js";

interface ActiveListener {
  app: FastifyInstance;
  io: SocketServer;
  outputIo: SocketServer;
  port: number;
  protocol: MusiciansListenerProtocol;
  stopHeartbeat: () => void;
}

let active: ActiveListener | null = null;
let queue: Promise<unknown> = Promise.resolve();

function statusFor(
  settings: { enabled: boolean; port: number; protocol: MusiciansListenerProtocol },
  running: boolean,
  error: string | null = null,
): MusiciansListenerStatus {
  return {
    enabled: settings.enabled,
    port: settings.port,
    protocol: settings.protocol,
    running,
    error,
  };
}

async function closeActive(): Promise<void> {
  const current = active;
  active = null;
  if (!current) return;
  current.stopHeartbeat();
  current.io.close();
  current.outputIo.close();
  live.detach(current.io);
  try {
    await current.app.close();
  } catch {
    // The listener is already stopping; ignore close errors.
  }
}

async function syncNow(): Promise<MusiciansListenerStatus> {
  const settings = getAppSettings();
  const desired = {
    enabled: settings.musiciansListenerEnabled,
    port: settings.musiciansListenerPort,
    protocol: settings.musiciansListenerProtocol,
  };

  if (
    active &&
    active.port === desired.port &&
    active.protocol === desired.protocol
  ) {
    if (desired.enabled) return statusFor(desired, true);
    await closeActive();
    return statusFor(desired, false);
  }
  if (active) await closeActive();
  if (!desired.enabled) return statusFor(desired, false);

  if (desired.port === PORT || desired.port === DISPLAY_PORT) {
    const error = `Musicians listener port ${desired.port} conflicts with the control or display listener`;
    console.error(`[sm] ${error}`);
    return statusFor(desired, false, error);
  }

  let tls: { key: Buffer; cert: Buffer } | null = null;
  if (desired.protocol === "https") {
    try {
      const prepared = await prepareControlTls();
      tls = { key: prepared.key, cert: prepared.cert };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[sm] Musicians listener HTTPS unavailable: ${message}`);
      return statusFor(desired, false, message);
    }
  }

  let built: Awaited<ReturnType<typeof buildApp>>;
  try {
    built = await buildApp(tls, { musiciansOnly: true, initializeStorage: false });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[sm] Could not build musicians listener: ${message}`);
    return statusFor(desired, false, message);
  }
  if (tls) installHttpToHttpsRedirect(built.app.server as HttpsServer);

  try {
    await built.app.listen({ host: HOST, port: desired.port });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    built.io.close();
    built.outputIo.close();
    live.detach(built.io);
    await built.app.close().catch(() => undefined);
    console.error(`[sm] Musicians listener could not bind ${HOST}:${desired.port}: ${message}`);
    return statusFor(desired, false, message);
  }

  active = {
    app: built.app,
    io: built.io,
    outputIo: built.outputIo,
    port: desired.port,
    protocol: desired.protocol,
    stopHeartbeat: startHeartbeat(built.io),
  };
  built.app.log.info(
    `Service Maestro musicians listening on ${desired.protocol}://${HOST}:${desired.port}/musicians`,
  );
  return statusFor(desired, true);
}

/**
 * Apply the current musicians-listener settings. Serialised so rapid settings
 * saves cannot start two listeners on the same port.
 */
export function syncMusiciansListener(): Promise<MusiciansListenerStatus> {
  const run = () => syncNow();
  const next = queue.then(run, run);
  queue = next.catch(() => undefined);
  return next;
}

export function stopMusiciansListener(): Promise<void> {
  const run = async () => {
    await closeActive();
  };
  const next = queue.then(run, run);
  queue = next.catch(() => undefined);
  return next;
}

export function activeMusiciansListener():
  | { port: number; protocol: MusiciansListenerProtocol }
  | null {
  return active ? { port: active.port, protocol: active.protocol } : null;
}
