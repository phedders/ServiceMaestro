import { createHash } from "node:crypto";
import WebSocket, { type RawData } from "ws";
import type {
  ObsControl,
  ObsControlTargetState,
  ObsPublicControl,
  ObsSceneList,
  ObsSettingsInput,
  ObsStatus,
  ObsStreamAction,
} from "@sm/shared";
import { getObsRuntimeSettings, getObsSettings } from "./obs-settings.js";
import { isObsEnabled } from "./integrations.js";

interface PendingRequest {
  resolve: (value: Record<string, unknown>) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface ObsHello {
  obsWebSocketVersion?: string;
  rpcVersion?: number;
  authentication?: { challenge?: string; salt?: string };
}

let socket: WebSocket | null = null;
let connecting: Promise<void> | null = null;
let connected = false;
let lastError: string | null = null;
let lastConnectedAt: string | null = null;
let webSocketVersion: string | null = null;
let obsVersion: string | null = null;
let streaming = false;
let recording = false;
let virtualCamera = false;
let replayBuffer = false;
let studioMode = false;
let programScene: string | null = null;
let previewScene: string | null = null;
let sceneStateKnown = false;
let sequence = 0;
let retryAfter = 0;
const pending = new Map<string, PendingRequest>();
const CONNECT_TIMEOUT_MS = 4_000;
const RECONNECT_BACKOFF_MS = 15_000;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function setError(error: unknown): void {
  lastError = errorText(error);
}

function closeSocket(message?: string): void {
  if (message) lastError = message;
  connected = false;
  streaming = false;
  recording = false;
  virtualCamera = false;
  replayBuffer = false;
  studioMode = false;
  programScene = null;
  previewScene = null;
  sceneStateKnown = false;
  socket = null;
  for (const [id, request] of pending) {
    clearTimeout(request.timer);
    request.reject(new Error(message ?? "OBS WebSocket connection closed"));
    pending.delete(id);
  }
}

export function resetObsConnection(): void {
  if (socket) {
    try {
      socket.close();
    } catch {
      // Ignore a socket that is already closing.
    }
  }
  closeSocket();
  retryAfter = 0;
  lastError = null;
  webSocketVersion = null;
  obsVersion = null;
  streaming = false;
  recording = false;
  virtualCamera = false;
  replayBuffer = false;
}

function authString(password: string, challenge: string, salt: string): string {
  const secret = createHash("sha256").update(password + salt).digest("base64");
  return createHash("sha256").update(secret + challenge).digest("base64");
}

function socketUrl(settings: ObsSettingsInput): string {
  const host = settings.host.trim();
  if (!host) throw new Error("OBS host is not configured");
  const protocol = settings.protocol === "wss" ? "wss:" : "ws:";
  if (/^wss?:\/\//i.test(host)) {
    const parsed = new URL(host);
    parsed.protocol = protocol;
    return parsed.toString();
  }
  return `${protocol}//${host}`;
}

function responseError(data: Record<string, unknown>): string | null {
  const direct = data.error;
  if (typeof direct === "string" && direct.trim()) return direct;
  const nested = data.responseData;
  if (nested && typeof nested === "object" && !Array.isArray(nested)) {
    const error = (nested as Record<string, unknown>).error;
    if (typeof error === "string" && error.trim()) return error;
  }
  return null;
}

function handleMessage(raw: RawData, ws: WebSocket): void {
  let frame: { op?: number; d?: Record<string, unknown> };
  try {
    frame = JSON.parse(raw.toString()) as typeof frame;
  } catch {
    return;
  }
  const data = frame.d ?? {};
  if (frame.op === 0) {
    const hello = data as ObsHello;
    if (typeof hello.obsWebSocketVersion === "string") {
      webSocketVersion = hello.obsWebSocketVersion;
    }
    const settings = getObsRuntimeSettings();
    // Omitting eventSubscriptions uses EventSubscription.All. Explicitly
    // sending 0 disables events, which would leave scene/stream state stale.
    const identify: Record<string, unknown> = { rpcVersion: 1 };
    const auth = hello.authentication;
    if (auth?.challenge && auth.salt) {
      if (!settings.password) {
        const error = "OBS requires a WebSocket password";
        setError(error);
        ws.close(4009, error);
        return;
      }
      identify.authentication = authString(
        settings.password,
        auth.challenge,
        auth.salt,
      );
    }
    ws.send(JSON.stringify({ op: 1, d: identify }));
    return;
  }
  if (frame.op === 2) {
    connected = true;
    retryAfter = 0;
    lastError = null;
    lastConnectedAt = new Date().toISOString();
    return;
  }
  if (frame.op === 5) {
    const eventData =
      data.eventData && typeof data.eventData === "object"
        ? (data.eventData as Record<string, unknown>)
        : {};
    if (data.eventType === "StreamStateChanged") {
      if (typeof eventData.outputActive === "boolean") {
        streaming = eventData.outputActive;
      }
    } else if (data.eventType === "CurrentProgramSceneChanged") {
      if (typeof eventData.sceneName === "string") {
        programScene = eventData.sceneName;
      }
    } else if (data.eventType === "CurrentPreviewSceneChanged") {
      if (typeof eventData.sceneName === "string") {
        previewScene = eventData.sceneName;
      }
    } else if (data.eventType === "StudioModeStateChanged") {
      if (typeof eventData.studioModeEnabled === "boolean") {
        studioMode = eventData.studioModeEnabled;
        if (!studioMode) previewScene = null;
      }
    }
    return;
  }
  if (frame.op !== 7) return;

  const requestId = typeof data.requestId === "string" ? data.requestId : "";
  const request = pending.get(requestId);
  if (!request) return;
  pending.delete(requestId);
  clearTimeout(request.timer);
  const status = data.requestStatus as
    | { result?: boolean; comment?: string }
    | undefined;
  if (status && status.result === false) {
    request.reject(new Error(status.comment || "OBS request failed"));
    return;
  }
  const responseData =
    data.responseData && typeof data.responseData === "object"
      ? (data.responseData as Record<string, unknown>)
      : {};
  const error = responseError(responseData);
  if (error) {
    request.reject(new Error(error));
    return;
  }
  request.resolve(responseData);
}

async function connect(): Promise<void> {
  if (socket && connected) return;
  if (connecting) return connecting;
  if (Date.now() < retryAfter) {
    throw new Error(lastError ?? "OBS WebSocket is not connected");
  }
  const settings = getObsRuntimeSettings();
  const url = socketUrl(settings);

  connecting = new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) {
        retryAfter = Date.now() + RECONNECT_BACKOFF_MS;
        setError(error);
        reject(error);
      } else {
        retryAfter = 0;
        resolve();
      }
    };
    const timer = setTimeout(() => {
      const error = new Error("Timed out connecting to OBS WebSocket");
      try {
        ws.terminate();
      } catch {
        // Ignore a socket that is already closed.
      }
      finish(error);
    }, CONNECT_TIMEOUT_MS);

    const ws = new WebSocket(url);
    socket = ws;
    const identified = () => {
      if (connected) finish();
    };

    ws.on("message", (data) => {
      handleMessage(data, ws);
      identified();
    });
    ws.on("error", (error) => {
      if (socket === ws) setError(error);
      finish(error instanceof Error ? error : new Error(String(error)));
    });
    ws.on("close", (code, reason) => {
      const message = reason.toString().trim() || `OBS WebSocket closed (${code})`;
      if (socket === ws) closeSocket(message);
      finish(new Error(message));
    });
  }).finally(() => {
    connecting = null;
  });
  return connecting;
}

async function callObs(
  requestType: string,
  requestData: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  await connect();
  const ws = socket;
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    throw new Error("OBS WebSocket is not connected");
  }
  const requestId = `sm-${++sequence}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(requestId);
      reject(new Error(`OBS request ${requestType} timed out`));
    }, 10_000);
    pending.set(requestId, { resolve, reject, timer });
    try {
      ws.send(
        JSON.stringify({
          op: 6,
          d: { requestType, requestId, requestData },
        }),
      );
    } catch (error) {
      pending.delete(requestId);
      clearTimeout(timer);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

function commandObject(value: string, label: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error();
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new Error(`${label} is not a valid JSON command object`);
  }
}

function requestFor(
  stanza: Record<string, unknown>,
  sourceName: string | null,
): { requestType: string; requestData: Record<string, unknown> } {
  const vendorName = stanza.vendorName;
  if (typeof vendorName === "string" && vendorName.trim()) {
    const inner =
      stanza.requestData &&
      typeof stanza.requestData === "object" &&
      !Array.isArray(stanza.requestData)
        ? { ...(stanza.requestData as Record<string, unknown>) }
        : {};
    if (sourceName && (inner.sourceName === undefined || inner.sourceName === "current")) {
      inner.sourceName = sourceName;
    }
    return {
      requestType: "CallVendorRequest",
      requestData: {
        vendorName: vendorName.trim(),
        requestType:
          typeof stanza.requestType === "string" ? stanza.requestType : "SendKey",
        requestData: inner,
      },
    };
  }
  if (typeof stanza.requestType === "string" && stanza.requestType.trim()) {
    return {
      requestType: stanza.requestType.trim(),
      requestData:
        stanza.requestData &&
        typeof stanza.requestData === "object" &&
        !Array.isArray(stanza.requestData)
          ? (stanza.requestData as Record<string, unknown>)
          : {},
    };
  }
  throw new Error("Command must include vendorName or requestType");
}

function sourceOverride(settings: ObsSettingsInput): string | null {
  const value = settings.sourceName.trim();
  return settings.sourceNameOverride && value ? value : null;
}

async function sendStanza(
  command: string,
  label: string,
  settings: ObsSettingsInput,
): Promise<Record<string, unknown>> {
  const request = requestFor(commandObject(command, label), sourceOverride(settings));
  return callObs(request.requestType, request.requestData);
}

export async function listObsBrowserSources(): Promise<string[]> {
  const result = await callObs("GetInputList", {
    inputKind: "browser_source",
  });
  const inputs = Array.isArray(result.inputs) ? result.inputs : [];
  const names = inputs
    .map((input) =>
      input && typeof input === "object"
        ? (input as Record<string, unknown>).inputName
        : null,
    )
    .filter((name): name is string => typeof name === "string" && Boolean(name.trim()))
    .map((name) => name.trim());
  return [...new Set(names)].sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: "base" }),
  );
}

function streamActionFor(command: string): ObsStreamAction | null {
  try {
    const parsed = JSON.parse(command) as Record<string, unknown>;
    if (parsed.requestType === "ToggleStream") return "toggle";
    if (parsed.requestType === "StartStream") return "start";
    if (parsed.requestType === "StopStream") return "stop";
  } catch {
    // Invalid commands are rejected when saved/sent rather than listed.
  }
  return null;
}

function commandTargetState(command: string): ObsControlTargetState {
  try {
    const parsed = JSON.parse(command) as Record<string, unknown>;
    const requestType =
      typeof parsed.requestType === "string" ? parsed.requestType : "";
    const requestData =
      parsed.requestData && typeof parsed.requestData === "object"
        ? (parsed.requestData as Record<string, unknown>)
        : {};
    switch (requestType) {
      case "StartStream":
      case "StartRecord":
      case "StartVirtualCam":
      case "StartReplayBuffer":
      case "SetCurrentProgramScene":
      case "SetCurrentPreviewScene":
        return "on";
      case "StopStream":
      case "StopRecord":
      case "StopVirtualCam":
      case "StopReplayBuffer":
        return "off";
      case "ToggleStream":
        return connected ? (streaming ? "off" : "on") : "unknown";
      case "ToggleRecord":
        return connected ? (recording ? "off" : "on") : "unknown";
      case "ToggleVirtualCam":
        return connected ? (virtualCamera ? "off" : "on") : "unknown";
      case "ToggleReplayBuffer":
        return connected ? (replayBuffer ? "off" : "on") : "unknown";
      case "SetSceneItemEnabled":
        return requestData.sceneItemEnabled === true
          ? "on"
          : requestData.sceneItemEnabled === false
            ? "off"
            : "unknown";
      case "SetInputMute":
        return requestData.inputMuted === true
          ? "on"
          : requestData.inputMuted === false
            ? "off"
            : "unknown";
      case "SetSourceFilterEnabled":
        return requestData.filterEnabled === true
          ? "on"
          : requestData.filterEnabled === false
            ? "off"
            : "unknown";
      default:
        return "unknown";
    }
  } catch {
    return "unknown";
  }
}

function controlTargetState(control: ObsControl): ObsControlTargetState {
  if (control.action === "scene") return "on";
  return commandTargetState(control.command);
}

export function listObsPublicControls(): ObsPublicControl[] {
  if (!isObsEnabled()) return [];
  return getObsSettings().commands
    .filter((control) => control.enabled)
    .map((control) => ({
      id: control.id,
      label: control.label,
      placement: control.placement,
      streamAction: streamActionFor(control.command),
      sceneName: control.action === "scene" ? control.sceneName : null,
      group: control.group ?? "",
      confirm: control.confirm ?? "never",
      targetState: controlTargetState(control),
    }));
}

export async function refreshObsStatus(): Promise<ObsStatus> {
  const settings = getObsRuntimeSettings();
  if (!settings.host.trim()) return getObsStatus();
  try {
    await connect();
  } catch (error) {
    setError(error);
    return getObsStatus();
  }
  try {
    const result = await callObs("GetStreamStatus");
    if (typeof result.outputActive === "boolean") streaming = result.outputActive;
    if (!sceneStateKnown) {
      await listObsScenes().catch(() => undefined);
    }
  } catch (error) {
    setError(error);
    return getObsStatus();
  }
  const [record, virtualCam, replay] = await Promise.allSettled([
    callObs("GetRecordStatus"),
    callObs("GetVirtualCamStatus"),
    callObs("GetReplayBufferStatus"),
  ]);
  if (record.status === "fulfilled" && typeof record.value.outputActive === "boolean") {
    recording = record.value.outputActive;
  }
  if (
    virtualCam.status === "fulfilled" &&
    typeof virtualCam.value.outputActive === "boolean"
  ) {
    virtualCamera = virtualCam.value.outputActive;
  }
  if (replay.status === "fulfilled" && typeof replay.value.outputActive === "boolean") {
    replayBuffer = replay.value.outputActive;
  }
  return getObsStatus();
}

export async function listObsScenes(): Promise<ObsSceneList> {
  const [list, studio] = await Promise.all([
    callObs("GetSceneList"),
    callObs("GetStudioModeEnabled"),
  ]);
  const scenes = Array.isArray(list.scenes)
    ? list.scenes
        .map((scene) =>
          scene && typeof scene === "object"
            ? (scene as Record<string, unknown>).sceneName
            : null,
        )
        .filter((name): name is string => typeof name === "string" && Boolean(name.trim()))
        .map((name) => name.trim())
    : [];
  studioMode = studio.studioModeEnabled === true;
  programScene =
    typeof list.currentProgramSceneName === "string"
      ? list.currentProgramSceneName
      : null;
  previewScene =
    typeof list.currentPreviewSceneName === "string"
      ? list.currentPreviewSceneName
      : null;
  sceneStateKnown = true;
  return { scenes, studioMode, programScene, previewScene };
}

export async function selectObsScene(sceneName: string): Promise<void> {
  const studio = await callObs("GetStudioModeEnabled");
  studioMode = studio.studioModeEnabled === true;
  if (studioMode) {
    await callObs("SetCurrentPreviewScene", { sceneName });
    previewScene = sceneName;
    return;
  }
  await callObs("SetCurrentProgramScene", { sceneName });
  programScene = sceneName;
  previewScene = null;
}

export async function sendObsPage(direction: -1 | 1): Promise<void> {
  const settings = getObsRuntimeSettings();
  const label = direction < 0 ? "Page Previous" : "Page Next";
  const command = direction < 0 ? settings.pagePrevious : settings.pageNext;
  await sendStanza(command, label, settings);
}

export async function sendObsControl(id: string): Promise<void> {
  const settings = getObsRuntimeSettings();
  const control = settings.commands.find((entry) => entry.id === id && entry.enabled);
  if (!control) throw new Error("Unknown or disabled OBS control");
  if (control.action === "scene") {
    if (!control.sceneName?.trim()) throw new Error("OBS scene button has no scene");
    await selectObsScene(control.sceneName);
    return;
  }
  await sendStanza(control.command, `OBS control “${control.label}”`, settings);
}

export async function testObsConnection(): Promise<ObsStatus> {
  resetObsConnection();
  await connect();
  const result = await callObs("GetVersion");
  if (typeof result.obsVersion === "string") obsVersion = result.obsVersion;
  if (typeof result.obsWebSocketVersion === "string") {
    webSocketVersion = result.obsWebSocketVersion;
  }
  return getObsStatus();
}

export function getObsStatus(): ObsStatus {
  const settings = getObsRuntimeSettings();
  return {
    configured: Boolean(settings.host.trim()),
    connected,
    streaming,
    recording,
    virtualCamera,
    replayBuffer,
    studioMode,
    programScene,
    previewScene,
    host: settings.host,
    protocol: settings.protocol,
    lastError,
    lastConnectedAt,
    webSocketVersion,
    obsVersion,
  };
}
