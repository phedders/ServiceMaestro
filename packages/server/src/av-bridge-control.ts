import WebSocket from "ws";
import type { AvBridgeCommand, AvBridgeState, AvBridgeStatus } from "@sm/shared";
import { getAvBridgeRuntimeSettings } from "./av-bridge-settings.js";

interface PendingRequest {
  resolve: () => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const emptyState = (): AvBridgeState => ({
  inputA: 0,
  inputB: 0,
  transformerA: false,
  transformerB: false,
  fader: 0,
  outputFade: 0,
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

function closeSocket(message?: string): void {
  if (message) lastError = redact(message);
  connected = false;
  socket = null;
  for (const [id, request] of pending) {
    clearTimeout(request.timer);
    request.reject(new Error(message ?? "Vision Mixer Bridge connection closed"));
    pending.delete(id);
  }
}

export function resetAvBridgeConnection(): void {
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
  const settings = getAvBridgeRuntimeSettings();
  const raw = settings.url.trim();
  if (!raw) throw new Error("Vision Mixer Bridge URL is not configured");
  const parsed = new URL(raw);
  if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") {
    throw new Error("Vision Mixer Bridge URL must use ws:// or wss://");
  }
  if (!parsed.pathname.endsWith("/ws")) {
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
      const value = next as Partial<AvBridgeState>;
      state = {
        inputA: Number(value.inputA) || 0,
        inputB: Number(value.inputB) || 0,
        transformerA: value.transformerA === true,
        transformerB: value.transformerB === true,
        fader: Number(value.fader) || 0,
        outputFade: Number(value.outputFade) || 0,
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
      new Error(typeof message.error === "string" ? message.error : "Vision Mixer Bridge error"),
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
      const error = new Error("Timed out connecting to the Vision Mixer Bridge");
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
        reason.toString().trim() || `Vision Mixer Bridge connection closed (${code})`;
      if (socket === ws) closeSocket(message);
      finish(new Error(message));
    });
  }).finally(() => {
    connecting = null;
  });
  return connecting;
}

export async function refreshAvBridgeStatus(): Promise<AvBridgeStatus> {
  const settings = getAvBridgeRuntimeSettings();
  if (!settings.url.trim()) return getAvBridgeStatus();
  try {
    await connect();
  } catch (error) {
    setError(error);
  }
  return getAvBridgeStatus();
}

function applyCommandState(command: AvBridgeCommand): void {
  if (command.command === "input" && command.input) {
    if (command.bank === "A") state = { ...state, inputA: command.input };
    if (command.bank === "B") state = { ...state, inputB: command.input };
  } else if (command.command === "transformer") {
    if (command.bank === "A") state = { ...state, transformerA: Boolean(command.active) };
    if (command.bank === "B") state = { ...state, transformerB: Boolean(command.active) };
  } else if (command.command === "fader" && command.value !== undefined) {
    state = { ...state, fader: command.value };
  } else if (command.command === "outputFade" && command.value !== undefined) {
    state = { ...state, outputFade: command.value };
  }
}

export async function sendAvBridgeCommand(command: AvBridgeCommand): Promise<void> {
  await connect();
  const ws = socket;
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    throw new Error("Vision Mixer Bridge is not connected");
  }
  const id = `sm-${++sequence}`;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error("Vision Mixer Bridge command timed out"));
    }, 6_000);
    pending.set(id, { resolve, reject, timer });
    ws.send(
      JSON.stringify({
        type: "command",
        id,
        command: command.command,
        bank: command.bank,
        input: command.input,
        active: command.active,
        value: command.value,
      }),
    );
  });
  applyCommandState(command);
}

export function getAvBridgeStatus(): AvBridgeStatus {
  const settings = getAvBridgeRuntimeSettings();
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
