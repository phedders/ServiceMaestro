import { listDisplayOutputs } from "./display-outputs.js";
import { DISPLAY_PORT, OUTPUT_TOKEN } from "./config.js";

const STREAMER_URL = (process.env.SM_STREAMER_URL ?? "http://127.0.0.1:47990").replace(
  /\/+$/,
  "",
);
const STREAMER_TOKEN = process.env.SM_STREAMER_TOKEN ?? "";
const DISPLAY_BASE_URL = (
  process.env.SM_STREAMER_DISPLAY_URL ?? `http://127.0.0.1:${DISPLAY_PORT}`
).replace(/\/+$/, "");
const DISPLAY_TOKEN = process.env.SM_STREAMER_DISPLAY_TOKEN ?? OUTPUT_TOKEN;

export interface StreamerStatus {
  available: boolean;
  error?: string;
  version?: string;
  ndi?: boolean;
  workers?: unknown[];
}

export function streamerConfigPayload() {
  const outputs = listDisplayOutputs()
    .filter(
      (output) =>
        output.enabled &&
        (output.stream.ndi.enabled || output.stream.teleport.enabled),
    )
    .map((output) => ({
      id: output.id,
      label: output.friendlyName || output.label,
      stream: output.stream,
    }));
  return {
    displayBaseUrl: DISPLAY_BASE_URL,
    displayToken: DISPLAY_TOKEN,
    outputs,
  };
}

function headers(): Record<string, string> {
  const value: Record<string, string> = { "content-type": "application/json" };
  if (STREAMER_TOKEN) value["x-streamer-token"] = STREAMER_TOKEN;
  return value;
}

let lastPushOk: boolean | null = null;

export async function pushStreamerConfig(): Promise<boolean> {
  try {
    const response = await fetch(`${STREAMER_URL}/v1/config`, {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify(streamerConfigPayload()),
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) throw new Error(`streamer responded ${response.status}`);
    if (lastPushOk === false) {
      console.info(`[streamer] connected to ${STREAMER_URL}`);
    }
    lastPushOk = true;
    return true;
  } catch (error) {
    if (lastPushOk !== false) {
      console.warn(
        `[streamer] cannot reach ${STREAMER_URL}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
    lastPushOk = false;
    return false;
  }
}

export async function streamerStatus(): Promise<StreamerStatus> {
  try {
    const response = await fetch(`${STREAMER_URL}/v1/status`, {
      headers: headers(),
      signal: AbortSignal.timeout(700),
    });
    if (!response.ok) {
      return { available: false, error: `Streamer responded ${response.status}` };
    }
    return { available: true, ...(await response.json()) };
  } catch {
    return { available: false };
  }
}

let syncStarted = false;

export function startStreamerSync(): void {
  if (syncStarted) return;
  syncStarted = true;
  void pushStreamerConfig();
  const timer = setInterval(() => void pushStreamerConfig(), 30_000);
  timer.unref?.();
}
