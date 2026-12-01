import WebSocket from "ws";
import {
  x32ControlKey,
  type X32Command,
  type X32State,
  type X32Status,
} from "@sm/shared";
import { getX32RuntimeSettings } from "./x32-settings.js";

interface PendingRequest {
  resolve: () => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const emptyState = (): X32State => ({
  faders: {},
  mutes: {},
  pans: {},
});

let socket: WebSocket | null = null;
let connecting: Promise<void> | null = null;
let connected = false;
let lastError: string | null = null;
let lastConnectedAt: string | null = null;
let model: string | null = null;
let modelDescription: string | null = null;
let midiSource: string | null = null;
let midiChannel: number | null = null;
let state = emptyState();
let sequence = 0;
const pending = new Map<string, PendingRequest>();

function redact(message: string): string {
  return message.replace(/token=[^&\s]+/gi, "token=***");
}

function setError(error: unknown): void {
  lastError = redact(error instanceof Error ? error.message : String(error));
}

function numberRecord(value: unknown): Record<string, number> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Record<string, number> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry === "number" && Number.isFinite(entry)) {
      result[key] = Math.max(0, Math.min(127, Math.round(entry)));
    }
  }
  return result;
}

function booleanRecord(value: unknown): Record<string, boolean> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Record<string, boolean> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry === "boolean") result[key] = entry;
  }
  return result;
}

function closeSocket(message?: string): void {
  if (message) lastError = redact(message);
  connected = false;
  socket = null;
  for (const [id, request] of pending) {
    clearTimeout(request.timer);
    request.reject(new Error(message ?? "AV-WS-Bridge connection closed"));
    pending.delete(id);
  }
}

export function resetX32Connection(): void {
  if (socket) {
    try {
      socket.close();
    } catch {
      // Ignore a socket that is already closing.
    }
  }
  closeSocket();
  lastError = null;
  model = null;
  modelDescription = null;
  midiSource = null;
  midiChannel = null;
  state = emptyState();
}

function bridgeUrl(): string {
  const settings = getX32RuntimeSettings();
  const raw = settings.url.trim();
  if (!raw) throw new Error("AV-WS-Bridge URL is not configured");
  const parsed = new URL(raw);
  if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") {
    throw new Error("AV-WS-Bridge URL must use ws:// or wss://");
  }
  if (!/\/ws(?:\/|$)/.test(parsed.pathname)) {
    parsed.pathname = `${parsed.pathname.replace(/\/$/, "")}/ws`;
  }
  if (settings.token) parsed.searchParams.set("token", settings.token);
  return parsed.toString();
}

function handleMessage(raw: WebSocket.RawData): void {
  let message: Record<string, unknown>;
  try {
    message = JSON.parse(raw.toString()) as Record<string, unknown>;
  } catch {
    return;
  }
  const type = message.type;
  if (type === "hello") {
    connected = true;
    lastError = null;
    lastConnectedAt = new Date().toISOString();
    if (typeof message.model === "string") model = message.model;
    if (typeof message.modelDescription === "string") {
      modelDescription = message.modelDescription;
    }
    if (typeof message.midiSource === "string") midiSource = message.midiSource;
    if (typeof message.midiChannel === "number") midiChannel = message.midiChannel;
    return;
  }
  if (type === "state") {
    const next = message.state;
    if (next && typeof next === "object" && !Array.isArray(next)) {
      const value = next as Record<string, unknown>;
      state = {
        faders: numberRecord(value.faders),
        mutes: booleanRecord(value.mutes),
        pans: numberRecord(value.pans),
      };
    }
    connected = true;
    lastError = null;
    return;
  }
  const id = typeof message.id === "string" ? message.id : "";
  const request = pending.get(id);
  if (type === "ack") {
    if (!request) return;
    pending.delete(id);
    clearTimeout(request.timer);
    connected = true;
    lastError = null;
    request.resolve();
    return;
  }
  if (type === "error") {
    if (!request) return;
    pending.delete(id);
    clearTimeout(request.timer);
    request.reject(
      new Error(typeof message.error === "string" ? message.error : "AV-WS-Bridge error"),
    );
  }
}

async function connect(): Promise<void> {
  if (socket && connected) return;
  if (connecting) return connecting;
  const url = bridgeUrl();
  connecting = new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) {
        setError(error);
        reject(error);
      } else {
        resolve();
      }
    };
    const timer = setTimeout(() => {
      const error = new Error("Timed out connecting to the AV-WS-Bridge");
      try {
        ws.terminate();
      } catch {
        // Ignore a socket that is already closed.
      }
      finish(error);
    }, 6_000);
    const ws = new WebSocket(url);
    socket = ws;
    const identified = () => {
      if (connected) finish();
    };
    ws.on("message", (data) => {
      handleMessage(data);
      identified();
    });
    ws.on("error", (error) => {
      if (socket === ws) setError(error);
      finish(error instanceof Error ? error : new Error(String(error)));
    });
    ws.on("close", (code, reason) => {
      const message =
        reason.toString().trim() || `AV-WS-Bridge connection closed (${code})`;
      if (socket === ws) closeSocket(message);
      finish(new Error(message));
    });
  }).finally(() => {
    connecting = null;
  });
  return connecting;
}

export async function refreshX32Status(): Promise<X32Status> {
  const settings = getX32RuntimeSettings();
  if (!settings.url.trim()) return getX32Status();
  try {
    await connect();
  } catch (error) {
    setError(error);
  }
  return getX32Status();
}

function applyCommandState(command: X32Command): void {
  const key = x32ControlKey(command.target, command.number);
  if (command.command === "fader" && command.value !== undefined) {
    state = { ...state, faders: { ...state.faders, [key]: command.value } };
  } else if (command.command === "mute" && command.active !== undefined) {
    state = { ...state, mutes: { ...state.mutes, [key]: command.active } };
  } else if (command.command === "pan" && command.value !== undefined) {
    state = { ...state, pans: { ...state.pans, [key]: command.value } };
  }
}

export async function sendX32Command(command: X32Command): Promise<void> {
  await connect();
  const ws = socket;
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    throw new Error("AV-WS-Bridge is not connected");
  }
  const id = `sm-${++sequence}`;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error("AV-WS-Bridge command timed out"));
    }, 6_000);
    pending.set(id, { resolve, reject, timer });
    ws.send(
      JSON.stringify({
        type: "command",
        id,
        command: command.command,
        target: command.target,
        number: command.number,
        active: command.active,
        value: command.value,
      }),
    );
  });
  applyCommandState(command);
}

export function getX32Status(): X32Status {
  const settings = getX32RuntimeSettings();
  return {
    configured: Boolean(settings.url.trim()),
    connected,
    url: settings.url,
    lastError,
    lastConnectedAt,
    model,
    modelDescription,
    midiSource,
    midiChannel,
    state,
  };
}
