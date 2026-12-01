import WebSocket from "ws";
import {
  x32ControlKey,
  type AvBridgeCommand,
  type AvBridgeDevice,
  type AvBridgeDeviceStatus,
  type AvBridgeSettingsInput,
  type AvBridgeState,
  type AvBridgeStatus,
  type MidiDeviceInfo,
  type MidiEvent,
  type X32State,
} from "@sm/shared";
import { getAvBridgeRuntimeSettings } from "./av-bridge-settings.js";
import { isAvBridgeEnabled } from "./integrations.js";
import {
  bridgeHttpBase,
  discoverBridgeDevices,
  normalizeMidiEvent,
  runMidiMappings,
} from "./midi-control.js";

interface ConnectionRuntime {
  id: string;
  url: string;
  token: string;
}

interface PendingRequest {
  resolve: () => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface DeviceRuntime {
  key: string;
  connection: ConnectionRuntime;
  device: AvBridgeDevice;
  socket: WebSocket | null;
  connecting: Promise<void> | null;
  connected: boolean;
  deviceConnected: boolean;
  midiSource: string;
  midiChannel: number | null;
  state: AvBridgeState | X32State | Record<string, unknown>;
  lastError: string | null;
  lastConnectedAt: string | null;
  lastEventAt: string | null;
  events: MidiEvent[];
  sequence: number;
  generation: number;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  pending: Map<string, PendingRequest>;
}

const MAX_EVENTS = 200;
const RECONNECT_MS = 5_000;

const runtimes = new Map<string, DeviceRuntime>();
let commandSequence = 0;

function now(): string {
  return new Date().toISOString();
}

function redact(message: string): string {
  return message.replace(/token=[^&\s]+/gi, "token=***");
}

function deviceKey(connectionId: string, deviceId: string): string {
  return `${connectionId}\u0000${deviceId}`;
}

function emptyState(model: string): AvBridgeState | X32State | Record<string, unknown> {
  if (model === "v1hd") {
    return {
      inputA: 0,
      inputB: 0,
      transformerA: false,
      transformerB: false,
      fader: 0,
      outputFade: 0,
    };
  }
  if (model === "x32") {
    return { faders: {}, mutes: {}, pans: {} };
  }
  return {};
}

function numberRecord(value: unknown): Record<string, number> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Record<string, number> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry === "number" && Number.isFinite(entry)) {
      result[key] = Math.max(0, Math.min(16383, Math.round(entry)));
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

function v1hdState(value: Record<string, unknown>): AvBridgeState {
  return {
    inputA: Number(value.inputA) || 0,
    inputB: Number(value.inputB) || 0,
    transformerA: value.transformerA === true,
    transformerB: value.transformerB === true,
    fader: Number(value.fader) || 0,
    outputFade: Number(value.outputFade) || 0,
  };
}

function x32State(value: Record<string, unknown>): X32State {
  return {
    faders: numberRecord(value.faders),
    mutes: booleanRecord(value.mutes),
    pans: numberRecord(value.pans),
  };
}

function deviceWebSocketUrl(connection: ConnectionRuntime, deviceId: string): string {
  const base = bridgeHttpBase(connection.url);
  base.protocol = base.protocol === "https:" ? "wss:" : "ws:";
  const hasDevicePath = /\/ws\/[^/]+/.test(connection.url);
  const suffix =
    deviceId === "default" && !hasDevicePath
      ? "/ws"
      : `/ws/${encodeURIComponent(deviceId)}`;
  base.pathname = `${base.pathname.replace(/\/$/, "")}${suffix}`;
  if (connection.token) base.searchParams.set("token", connection.token);
  return base.toString();
}

function runtimeFor(connectionId: string, deviceId: string): DeviceRuntime | null {
  return runtimes.get(deviceKey(connectionId, deviceId)) ?? null;
}

function runtimeStatus(runtime: DeviceRuntime): AvBridgeDeviceStatus {
  return {
    connectionId: runtime.connection.id,
    id: runtime.device.id,
    enabled: runtime.device.enabled,
    model: runtime.device.model,
    modelDescription: runtime.device.modelDescription,
    connected: runtime.connected,
    deviceConnected: runtime.deviceConnected,
    midiSource: runtime.midiSource,
    midiChannel: runtime.midiChannel,
    state: runtime.state,
    lastError: runtime.lastError,
    lastConnectedAt: runtime.lastConnectedAt,
    lastEventAt: runtime.lastEventAt,
    events: [...runtime.events],
    x32Sliders: runtime.device.x32Sliders,
    mappings: runtime.device.mappings,
  };
}

function syntheticStatus(device: AvBridgeDevice): AvBridgeDeviceStatus {
  return {
    connectionId: device.connectionId,
    id: device.id,
    enabled: device.enabled,
    model: device.model,
    modelDescription: device.modelDescription,
    connected: false,
    deviceConnected: false,
    midiSource: "",
    midiChannel: null,
    state: emptyState(device.model),
    lastError: null,
    lastConnectedAt: null,
    lastEventAt: null,
    events: [],
    x32Sliders: device.x32Sliders,
    mappings: device.mappings,
  };
}

function applyCommandState(runtime: DeviceRuntime, command: AvBridgeCommand): void {
  const model = runtime.device.model;
  if (model === "v1hd") {
    const state = runtime.state as AvBridgeState;
    if (command.command === "input" && command.input) {
      if (command.bank === "A") runtime.state = { ...state, inputA: command.input };
      if (command.bank === "B") runtime.state = { ...state, inputB: command.input };
    } else if (command.command === "transformer") {
      if (command.bank === "A") {
        runtime.state = { ...state, transformerA: Boolean(command.active) };
      }
      if (command.bank === "B") {
        runtime.state = { ...state, transformerB: Boolean(command.active) };
      }
    } else if (command.command === "fader" && command.value !== undefined) {
      runtime.state = { ...state, fader: command.value };
    } else if (command.command === "outputFade" && command.value !== undefined) {
      runtime.state = { ...state, outputFade: command.value };
    }
    return;
  }
  if (model === "x32" && command.target) {
    const state = runtime.state as X32State;
    const key = x32ControlKey(command.target, command.number);
    if (command.command === "fader" && command.value !== undefined) {
      runtime.state = { ...state, faders: { ...state.faders, [key]: command.value } };
    } else if (command.command === "mute" && command.active !== undefined) {
      runtime.state = { ...state, mutes: { ...state.mutes, [key]: command.active } };
    } else if (command.command === "pan" && command.value !== undefined) {
      runtime.state = { ...state, pans: { ...state.pans, [key]: command.value } };
    }
  }
}

function handleMessage(runtime: DeviceRuntime, raw: WebSocket.RawData): void {
  let message: Record<string, unknown>;
  try {
    message = JSON.parse(raw.toString()) as Record<string, unknown>;
  } catch {
    return;
  }
  if (message.type === "hello") {
    runtime.connected = true;
    runtime.deviceConnected = message.connected !== false;
    runtime.lastError = null;
    runtime.lastConnectedAt = now();
    if (typeof message.model === "string" && message.model) {
      runtime.device = { ...runtime.device, model: message.model };
      runtime.state = emptyState(message.model);
    }
    if (typeof message.modelDescription === "string") {
      runtime.device = { ...runtime.device, modelDescription: message.modelDescription };
    }
    runtime.midiSource = typeof message.midiSource === "string" ? message.midiSource : "";
    runtime.midiChannel = typeof message.midiChannel === "number" ? message.midiChannel : null;
    return;
  }
  if (message.type === "connection") {
    runtime.deviceConnected = message.connected === true;
    if (typeof message.error === "string" && message.error) runtime.lastError = message.error;
    return;
  }
  if (message.type === "state") {
    const value = message.state;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      if (runtime.device.model === "v1hd") {
        runtime.state = v1hdState(value as Record<string, unknown>);
      } else if (runtime.device.model === "x32") {
        runtime.state = x32State(value as Record<string, unknown>);
      } else {
        runtime.state = value as Record<string, unknown>;
      }
    }
    return;
  }
  if (message.type === "midi") {
    if (!Array.isArray(message.events)) return;
    for (const rawEvent of message.events) {
      const event = normalizeMidiEvent(rawEvent);
      if (!event) continue;
      if (event.sequence === undefined) event.sequence = ++runtime.sequence;
      else runtime.sequence = Math.max(runtime.sequence, event.sequence);
      runtime.events = [...runtime.events, event].slice(-MAX_EVENTS);
      runtime.lastEventAt = now();
      runMidiMappings(runtime.device.mappings, event);
    }
    return;
  }
  const id = typeof message.id === "string" ? message.id : "";
  const request = runtime.pending.get(id);
  if (message.type === "ack" && request) {
    runtime.pending.delete(id);
    clearTimeout(request.timer);
    request.resolve();
    return;
  }
  if (message.type === "error" && request) {
    runtime.pending.delete(id);
    clearTimeout(request.timer);
    request.reject(
      new Error(typeof message.error === "string" ? message.error : "AV-WS-Bridge error"),
    );
  }
}

function connectInBackground(runtime: DeviceRuntime): void {
  void connectDevice(runtime).catch((error) => {
    runtime.lastError = redact(error instanceof Error ? error.message : String(error));
  });
}

function scheduleReconnect(runtime: DeviceRuntime): void {
  if (runtime.reconnectTimer || !runtime.device.enabled) return;
  const generation = runtime.generation;
  runtime.reconnectTimer = setTimeout(() => {
    runtime.reconnectTimer = null;
    if (runtime.generation !== generation || !runtimes.has(runtime.key)) return;
    connectInBackground(runtime);
  }, RECONNECT_MS);
}

function connectDevice(runtime: DeviceRuntime): Promise<void> {
  if (!runtime.device.enabled) return Promise.resolve();
  if (runtime.socket && runtime.connected) return Promise.resolve();
  if (runtime.connecting) return runtime.connecting;
  const generation = runtime.generation;
  const url = deviceWebSocketUrl(runtime.connection, runtime.device.id);
  runtime.connecting = new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve();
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
    runtime.socket = ws;
    ws.on("message", (data) => {
      try {
        handleMessage(runtime, data);
      } catch (error) {
        runtime.lastError = error instanceof Error ? error.message : String(error);
      }
      if (runtime.connected) finish();
    });
    ws.on("error", (error) => {
      if (runtime.socket === ws) {
        runtime.lastError = redact(error.message);
      }
      finish(error instanceof Error ? error : new Error(String(error)));
    });
    ws.on("close", (code, reason) => {
      if (runtime.socket !== ws) {
        finish(new Error("AV-WS-Bridge connection closed"));
        return;
      }
      const message =
        reason.toString().trim() || `AV-WS-Bridge connection closed (${code})`;
      runtime.connected = false;
      runtime.deviceConnected = false;
      runtime.lastError = redact(message);
      runtime.socket = null;
      for (const [id, request] of runtime.pending) {
        clearTimeout(request.timer);
        request.reject(new Error(message));
        runtime.pending.delete(id);
      }
      finish(new Error(message));
      if (runtime.generation === generation) scheduleReconnect(runtime);
    });
  }).finally(() => {
    runtime.connecting = null;
  });
  return runtime.connecting;
}

function stopRuntime(runtime: DeviceRuntime): void {
  runtime.generation++;
  if (runtime.reconnectTimer) {
    clearTimeout(runtime.reconnectTimer);
    runtime.reconnectTimer = null;
  }
  const socket = runtime.socket;
  runtime.socket = null;
  runtime.connected = false;
  runtime.deviceConnected = false;
  for (const [id, request] of runtime.pending) {
    clearTimeout(request.timer);
    request.reject(new Error("AV-WS-Bridge connection reset"));
    runtime.pending.delete(id);
  }
  if (socket) {
    try {
      socket.close();
    } catch {
      // Ignore a socket that is already closing.
    }
  }
}

export function resetAvBridgeConnection(): void {
  for (const runtime of runtimes.values()) stopRuntime(runtime);
  runtimes.clear();
}

export function reloadAvBridgeConnections(): AvBridgeStatus {
  resetAvBridgeConnection();
  if (!isAvBridgeEnabled()) return getAvBridgeStatus();
  const settings = getAvBridgeRuntimeSettings();
  const connections = new Map<string, ConnectionRuntime>();
  for (const connection of settings.connections) {
    connections.set(connection.id, {
      id: connection.id,
      url: connection.url,
      token: connection.token ?? "",
    });
  }
  for (const device of settings.devices) {
    if (!device.enabled) continue;
    const connection = connections.get(device.connectionId);
    if (!connection) continue;
    const runtime: DeviceRuntime = {
      key: deviceKey(device.connectionId, device.id),
      connection,
      device,
      socket: null,
      connecting: null,
      connected: false,
      deviceConnected: false,
      midiSource: "",
      midiChannel: null,
      state: emptyState(device.model),
      lastError: null,
      lastConnectedAt: null,
      lastEventAt: null,
      events: [],
      sequence: 0,
      generation: 1,
      reconnectTimer: null,
      pending: new Map(),
    };
    runtimes.set(runtime.key, runtime);
    connectInBackground(runtime);
  }
  return getAvBridgeStatus();
}

export function startAvBridgeControl(): AvBridgeStatus {
  return reloadAvBridgeConnections();
}

export function getAvBridgeStatus(): AvBridgeStatus {
  const settings = getAvBridgeRuntimeSettings();
  const devices: AvBridgeDeviceStatus[] = [];
  for (const device of settings.devices) {
    const runtime = runtimeFor(device.connectionId, device.id);
    devices.push(runtime ? runtimeStatus(runtime) : syntheticStatus(device));
  }
  const connections = settings.connections.map((connection) => {
    const connectionDevices = devices.filter(
      (device) => device.connectionId === connection.id,
    );
    const enabled = connectionDevices.filter((device) => device.enabled);
    const connected = enabled.filter((device) => device.connected);
    const lastConnectedAt = enabled
      .map((device) => device.lastConnectedAt)
      .filter((value): value is string => Boolean(value))
      .sort()
      .at(-1) ?? null;
    return {
      id: connection.id,
      url: connection.url,
      connected: connected.length > 0,
      deviceCount: enabled.length,
      connectedDevices: connected.length,
      lastError: enabled.find((device) => device.lastError)?.lastError ?? null,
      lastConnectedAt,
    };
  });
  return {
    configured: connections.length > 0 && devices.some((device) => device.enabled),
    connections,
    devices,
  };
}

export async function refreshAvBridgeStatus(): Promise<AvBridgeStatus> {
  if (isAvBridgeEnabled()) {
    const settings = getAvBridgeRuntimeSettings();
    for (const device of settings.devices) {
      if (!device.enabled) continue;
      const runtime = runtimeFor(device.connectionId, device.id);
      if (runtime && !runtime.socket && !runtime.connecting) {
        connectInBackground(runtime);
      }
    }
    if (runtimes.size === 0 && settings.devices.some((device) => device.enabled)) {
      return reloadAvBridgeConnections();
    }
  }
  return getAvBridgeStatus();
}

export async function sendAvBridgeCommand(command: AvBridgeCommand): Promise<void> {
  const runtime = runtimeFor(command.connectionId, command.deviceId);
  if (!runtime) throw new Error("AV-WS-Bridge device is not configured");
  const ws = runtime.socket;
  if (!ws || ws.readyState !== WebSocket.OPEN || !runtime.connected) {
    throw new Error("AV-WS-Bridge device is not connected");
  }
  const id = `av-${++commandSequence}`;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      runtime.pending.delete(id);
      reject(new Error("AV-WS-Bridge command timed out"));
    }, 6_000);
    runtime.pending.set(id, { resolve, reject, timer });
    ws.send(
      JSON.stringify({
        type: "command",
        id,
        command: command.command,
        bank: command.bank,
        input: command.input,
        target: command.target,
        number: command.number,
        active: command.active,
        value: command.value,
      }),
    );
  });
  applyCommandState(runtime, command);
}

export async function discoverAvBridgeDevices(input: {
  connectionId?: string;
  url?: string;
  token?: string;
}): Promise<MidiDeviceInfo[]> {
  const settings = getAvBridgeRuntimeSettings();
  const connection = input.connectionId
    ? settings.connections.find((entry) => entry.id === input.connectionId)
    : undefined;
  const url = (input.url ?? connection?.url ?? "").trim();
  if (!url) throw new Error("AV-WS-Bridge connection URL is not configured");
  const token = (input.token ?? connection?.token ?? "").trim();
  return discoverBridgeDevices(url, token);
}
