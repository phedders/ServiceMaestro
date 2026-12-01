import WebSocket from "ws";
import type { FastifyInstance } from "fastify";
import type {
  MidiDeviceInfo,
  MidiEvent,
  MidiMapping,
  MidiMatchValue,
  MidiStatus,
} from "@sm/shared";
import { COOKIE_NAME } from "./config.js";
import { createSession, destroySession, userForToken } from "./auth.js";
import { db } from "./db.js";
import { isMidiEnabled } from "./integrations.js";
import { getMidiRuntimeSettings } from "./midi-settings.js";

const BLOCKED_API_PREFIXES = [
  "/api/auth",
  "/api/users",
  "/api/integrations",
  "/api/mqtt",
  "/api/midi",
  "/api/ssl",
  "/api/activity",
  "/api/git",
  "/api/settings",
  "/api/transfer",
];

const MAX_EVENTS = 200;

let appRef: FastifyInstance | null = null;
let socket: WebSocket | null = null;
let connecting: Promise<void> | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let internalToken: string | null = null;
let generation = 0;
let sequence = 0;
let status: MidiStatus = emptyStatus(false);

function emptyStatus(enabled: boolean): MidiStatus {
  return {
    enabled,
    configured: false,
    connected: false,
    deviceConnected: false,
    bridgeUrl: "",
    deviceId: "",
    device: null,
    lastError: null,
    lastConnectedAt: null,
    lastEventAt: null,
    events: [],
  };
}

function now(): string {
  return new Date().toISOString();
}

function redact(message: string): string {
  return message.replace(/token=[^&\s]+/gi, "token=***");
}

function setError(error: unknown): void {
  status.lastError = redact(error instanceof Error ? error.message : String(error));
}

export function isAllowedMidiApiPath(path: string): boolean {
  const pathname = path.split("?")[0];
  if (!pathname.startsWith("/api/")) return false;
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return false;
  }
  if (decoded.split("/").some((segment) => segment === "..")) return false;
  return !BLOCKED_API_PREFIXES.some(
    (prefix) => decoded === prefix || decoded.startsWith(`${prefix}/`),
  );
}

export function bridgeHttpBase(rawUrl: string): URL {
  const raw = rawUrl.trim();
  if (!raw) throw new Error("Bridge URL is not configured");
  const parsed = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`);
  if (parsed.protocol === "ws:") parsed.protocol = "http:";
  if (parsed.protocol === "wss:") parsed.protocol = "https:";
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("MIDI controller bridge URL must use http, https, ws or wss");
  }
  const wsIndex = parsed.pathname.indexOf("/ws");
  if (wsIndex >= 0) parsed.pathname = parsed.pathname.slice(0, wsIndex) || "/";
  parsed.search = "";
  parsed.hash = "";
  return parsed;
}

function bridgeHttpUrl(settings: ReturnType<typeof getMidiRuntimeSettings>): URL {
  return bridgeHttpBase(settings.bridgeUrl);
}

function bridgeWebSocketUrl(settings: ReturnType<typeof getMidiRuntimeSettings>): string {
  const base = bridgeHttpUrl(settings);
  base.protocol = base.protocol === "https:" ? "wss:" : "ws:";
  base.pathname = `${base.pathname.replace(/\/$/, "")}/ws/${encodeURIComponent(settings.deviceId)}`;
  if (settings.token) base.searchParams.set("token", settings.token);
  return base.toString();
}

function normalizeDevice(raw: unknown): MidiDeviceInfo | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  const id = typeof value.device === "string" ? value.device : value.id;
  if (typeof id !== "string" || !id.trim()) return null;
  return {
    id,
    model: typeof value.model === "string" ? value.model : "",
    modelDescription:
      typeof value.modelDescription === "string"
        ? value.modelDescription
        : typeof value.model === "string"
          ? value.model
          : "MIDI device",
    connected: value.connected === true,
    midiSource: typeof value.midiSource === "string" ? value.midiSource : "",
    midiChannel: typeof value.midiChannel === "number" ? value.midiChannel : null,
    state:
      value.state && typeof value.state === "object" && !Array.isArray(value.state)
        ? (value.state as Record<string, unknown>)
        : {},
  };
}

export async function discoverBridgeDevices(
  rawUrl: string,
  token: string,
): Promise<MidiDeviceInfo[]> {
  const target = bridgeHttpBase(rawUrl);
  target.pathname = `${target.pathname.replace(/\/$/, "")}/devices`;
  if (token) target.searchParams.set("token", token);
  const response = await fetch(target, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) {
    throw new Error(`Bridge device discovery failed (${response.status})`);
  }
  const data = (await response.json()) as { devices?: unknown[] };
  return (data.devices ?? [])
    .map(normalizeDevice)
    .filter((device): device is MidiDeviceInfo => device !== null);
}

export async function discoverMidiDevices(): Promise<MidiDeviceInfo[]> {
  const settings = getMidiRuntimeSettings();
  return discoverBridgeDevices(settings.bridgeUrl, settings.token ?? "");
}

export function normalizeMidiEvent(raw: unknown): MidiEvent | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.type !== "string" || !value.type) return null;
  return {
    sequence: typeof value.sequence === "number" && value.sequence > 0 ? value.sequence : undefined,
    type: value.type as MidiEvent["type"],
    channel: typeof value.channel === "number" ? value.channel : undefined,
    status: typeof value.status === "number" ? value.status : undefined,
    number: typeof value.number === "number" ? value.number : undefined,
    value: typeof value.value === "number" ? value.value : undefined,
    data: Array.isArray(value.data) ? (value.data as number[]) : undefined,
    raw: Array.isArray(value.raw) ? (value.raw as number[]) : undefined,
    chord: Array.isArray(value.chord) ? (value.chord as string[]) : undefined,
    chordName: typeof value.chordName === "string" ? value.chordName : undefined,
    timestamp: typeof value.timestamp === "string" ? value.timestamp : undefined,
  };
}

function matchesMidiMatchValue(
  expected: MidiMatchValue | undefined,
  actual: number | undefined,
): boolean {
  if (expected === null || expected === undefined) return true;
  if (expected === "none") return actual === undefined;
  return expected === actual;
}

export function matchesMidiMapping(mapping: MidiMapping, event: MidiEvent): boolean {
  if (!mapping.enabled) return false;
  if (mapping.eventType !== "any" && mapping.eventType !== event.type) return false;
  if (!matchesMidiMatchValue(mapping.channel, event.channel)) return false;
  if (!matchesMidiMatchValue(mapping.number, event.number)) return false;
  if (!matchesMidiMatchValue(mapping.value, event.value)) return false;
  if (mapping.chordName && mapping.chordName !== event.chordName) return false;
  return true;
}

function templateValues(event: MidiEvent): Record<string, string> {
  return {
    event: JSON.stringify(event),
    json: JSON.stringify(event),
    type: event.type,
    channel: event.channel === undefined ? "" : String(event.channel),
    number: event.number === undefined ? "" : String(event.number),
    value: event.value === undefined ? "" : String(event.value),
    chord: (event.chord ?? []).join("+"),
    chordName: event.chordName ?? "",
    raw: JSON.stringify(event.raw ?? []),
    timestamp: event.timestamp ?? "",
  };
}

function renderTemplate(
  template: string,
  values: Record<string, string>,
  encode = false,
): string {
  return template.replace(
    /\{\{\s*(event|json|type|channel|number|value|chord|chordName|raw|timestamp)\s*\}\}/g,
    (_match, key: string) => {
      const value = values[key] ?? "";
      return encode ? encodeURIComponent(value) : value;
    },
  );
}

function internalCookie(): string | null {
  if (!appRef) return null;
  if (internalToken && userForToken(internalToken)) {
    return `${COOKIE_NAME}=${internalToken}`;
  }
  const admin = db
    .prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1")
    .get() as { id: string } | undefined;
  if (!admin) return null;
  const session = createSession(admin.id);
  internalToken = session.token;
  return `${COOKIE_NAME}=${session.token}`;
}

async function invokeMapping(mapping: MidiMapping, event: MidiEvent): Promise<void> {
  if (!appRef) return;
  const values = templateValues(event);
  const url = renderTemplate(mapping.path, values, true);
  if (!isAllowedMidiApiPath(url)) {
    appRef.log.warn({ midi: true, path: url }, "Rejected MIDI mapping targeting a protected API path");
    return;
  }
  let body: unknown;
  if (mapping.bodyTemplate.trim()) {
    const rendered = renderTemplate(mapping.bodyTemplate, values);
    try {
      body = JSON.parse(rendered) as unknown;
    } catch {
      body = rendered;
    }
  } else if (mapping.method !== "GET") {
    body = event;
  }
  const headers: Record<string, string> = {
    "user-agent": "Service Maestro MIDI controller",
    "x-sm-source": "midi",
  };
  const cookie = internalCookie();
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers["content-type"] = "application/json";
  try {
    const response = await appRef.inject({
      method: mapping.method,
      url,
      headers,
      ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
    });
    if (response.statusCode >= 400) {
      appRef.log.warn(
        {
          midi: true,
          mapping: mapping.label,
          event: event.type,
          status: response.statusCode,
          response: response.body.slice(0, 500),
        },
        "MIDI mapping API endpoint returned an error",
      );
    }
  } catch (error) {
    appRef.log.warn(
      { midi: true, mapping: mapping.label, event: event.type, err: error },
      "MIDI mapping failed",
    );
  }
}

export function runMidiMappings(mappings: MidiMapping[], event: MidiEvent): void {
  for (const mapping of mappings) {
    if (matchesMidiMapping(mapping, event)) {
      void invokeMapping(mapping, event);
    }
  }
}

function handleMidiEvents(rawEvents: unknown): void {
  if (!Array.isArray(rawEvents)) return;
  const settings = getMidiRuntimeSettings();
  for (const raw of rawEvents) {
    const event = normalizeMidiEvent(raw);
    if (!event) continue;
    if (event.sequence === undefined) event.sequence = ++sequence;
    else sequence = Math.max(sequence, event.sequence);
    status.events = [...status.events, event].slice(-MAX_EVENTS);
    status.lastEventAt = now();
    runMidiMappings(settings.mappings, event);
  }
}

function handleMessage(raw: WebSocket.RawData): void {
  let message: Record<string, unknown>;
  try {
    message = JSON.parse(raw.toString()) as Record<string, unknown>;
  } catch {
    return;
  }
  if (message.type === "hello") {
    status.connected = true;
    status.deviceConnected = message.connected !== false;
    status.lastError = null;
    status.lastConnectedAt = now();
    const settings = getMidiRuntimeSettings();
    status.device = {
      id: settings.deviceId,
      model: typeof message.model === "string" ? message.model : "",
      modelDescription:
        typeof message.modelDescription === "string"
          ? message.modelDescription
          : typeof message.model === "string"
            ? message.model
            : "MIDI device",
      connected: message.connected !== false,
      midiSource: typeof message.midiSource === "string" ? message.midiSource : "",
      midiChannel: typeof message.midiChannel === "number" ? message.midiChannel : null,
      state: {},
    };
    return;
  }
  if (message.type === "connection") {
    status.deviceConnected = message.connected === true;
    if (typeof message.error === "string" && message.error) {
      status.lastError = message.error;
    }
    return;
  }
  if (message.type === "state") {
    if (
      status.device &&
      message.state &&
      typeof message.state === "object" &&
      !Array.isArray(message.state)
    ) {
      status.device = {
        ...status.device,
        state: message.state as Record<string, unknown>,
      };
    }
    return;
  }
  if (message.type === "midi") {
    handleMidiEvents(message.events);
  }
}

function clearReconnect(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function scheduleReconnect(): void {
  if (reconnectTimer || !appRef || !isMidiEnabled()) return;
  const settings = getMidiRuntimeSettings();
  if (!settings.bridgeUrl.trim() || !settings.deviceId.trim()) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void refreshMidiStatus();
  }, 3_000);
}

function closeSocket(message?: string): void {
  if (message) setError(message);
  status.connected = false;
  status.deviceConnected = false;
  socket = null;
}

export function resetMidiConnection(): void {
  generation++;
  clearReconnect();
  const current = socket;
  socket = null;
  if (current) {
    try {
      current.close();
    } catch {
      // Ignore a socket that is already closing.
    }
  }
  status = emptyStatus(isMidiEnabled());
}

export function getMidiStatus(): MidiStatus {
  return {
    ...status,
    events: [...status.events],
    device: status.device ? { ...status.device } : null,
  };
}

async function ensureConnected(): Promise<void> {
  if (!isMidiEnabled()) return;
  if (socket && status.connected) return;
  if (connecting) return connecting;
  const settings = getMidiRuntimeSettings();
  if (!settings.bridgeUrl.trim() || !settings.deviceId.trim()) return;
  const url = bridgeWebSocketUrl(settings);
  const currentGeneration = generation;
  connecting = new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve();
    };
    const timer = setTimeout(() => {
      const error = new Error("Timed out connecting to the MIDI controller bridge");
      try {
        ws.terminate();
      } catch {
        // Ignore a socket that is already closed.
      }
      finish(error);
    }, 6_000);
    const ws = new WebSocket(url);
    socket = ws;
    ws.on("message", (data) => {
      handleMessage(data);
      if (status.connected) finish();
    });
    ws.on("error", (error) => {
      if (socket === ws) setError(error);
      finish(error instanceof Error ? error : new Error(String(error)));
    });
    ws.on("close", (code, reason) => {
      if (socket !== ws) {
        finish(new Error("MIDI controller bridge connection closed"));
        return;
      }
      const message =
        reason.toString().trim() || `MIDI controller bridge closed (${code})`;
      closeSocket(message);
      finish(new Error(message));
      if (currentGeneration === generation) scheduleReconnect();
    });
  }).finally(() => {
    connecting = null;
  });
  return connecting;
}

export async function refreshMidiStatus(): Promise<MidiStatus> {
  status.enabled = isMidiEnabled();
  const settings = getMidiRuntimeSettings();
  status.bridgeUrl = settings.bridgeUrl;
  status.deviceId = settings.deviceId;
  status.configured = Boolean(settings.bridgeUrl.trim() && settings.deviceId.trim());
  if (!status.enabled || !status.configured) {
    return getMidiStatus();
  }
  try {
    await ensureConnected();
  } catch (error) {
    setError(error);
  }
  return getMidiStatus();
}

export function startMidiController(app: FastifyInstance): void {
  appRef = app;
  void refreshMidiStatus();
}

export function stopMidiController(): void {
  resetMidiConnection();
  if (internalToken) {
    destroySession(internalToken);
    internalToken = null;
  }
  appRef = null;
  status = emptyStatus(false);
}
