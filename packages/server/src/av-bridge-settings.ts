import {
  avBridgeSettingsInputSchema,
  DEFAULT_INTEGRATION_PLACEMENTS,
  type AvBridgeConnection,
  type AvBridgeDevice,
  type AvBridgeSettings,
  type AvBridgeSettingsInput,
  type IntegrationPlacement,
} from "@sm/shared";
import { db } from "./db.js";
import { decryptSecret, encryptSecret } from "./secrets.js";

const SETTINGS_KEY = "avBridge_settings";
const TOKENS_KEY = "avBridge_tokens";
const LEGACY_TOKEN_KEY = "avBridge_token";

interface TokenSecret {
  token?: string;
}

interface TokenMapSecret {
  tokens?: Record<string, string>;
}

interface StoredSettings {
  connections: Array<{ id: string; url: string }>;
  devices: AvBridgeDevice[];
  placements: IntegrationPlacement[];
}

function emptySettings(): StoredSettings {
  return {
    connections: [],
    devices: [],
    placements: [...DEFAULT_INTEGRATION_PLACEMENTS],
  };
}

function legacyDeviceId(url: string): string {
  try {
    const match = new URL(url).pathname.match(/\/ws\/([^/]+)/);
    if (match?.[1]) return decodeURIComponent(match[1]);
  } catch {
    // Fall through to the legacy single-device id.
  }
  return "default";
}

function migrateLegacy(raw: Record<string, unknown>): StoredSettings {
  const url = typeof raw.url === "string" ? raw.url.trim() : "";
  if (!url) return emptySettings();
  const deviceId = legacyDeviceId(url);
  return {
    connections: [{ id: "default", url }],
    devices: [
      {
        connectionId: "default",
        id: deviceId,
        enabled: true,
        model: "v1hd",
        modelDescription: "Roland V-1HD (MIDI)",
        x32Sliders: [],
        mappings: [],
      },
    ],
    placements: [...DEFAULT_INTEGRATION_PLACEMENTS],
  };
}

function readStored(): StoredSettings {
  const row = db
    .prepare("SELECT value FROM app_settings WHERE key = ?")
    .get(SETTINGS_KEY) as { value: string } | undefined;
  if (!row) return emptySettings();
  try {
    const raw = JSON.parse(row.value) as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return emptySettings();
    const record = raw as Record<string, unknown>;
    if (!("connections" in record) && typeof record.url === "string") {
      return migrateLegacy(record);
    }
    const parsed = avBridgeSettingsInputSchema.safeParse(record);
    if (!parsed.success) return emptySettings();
    return {
      connections: parsed.data.connections.map((connection) => ({
        id: connection.id,
        url: connection.url,
      })),
      devices: parsed.data.devices,
      placements: parsed.data.placements,
    };
  } catch {
    return emptySettings();
  }
}

function readTokenMap(): Record<string, string> {
  const row = db
    .prepare("SELECT value FROM app_settings WHERE key = ?")
    .get(TOKENS_KEY) as { value: string } | undefined;
  if (row) {
    const stored = decryptSecret<TokenMapSecret>(row.value)?.tokens;
    if (stored && typeof stored === "object") {
      const result: Record<string, string> = {};
      for (const [id, token] of Object.entries(stored)) {
        if (typeof token === "string" && token) result[id] = token;
      }
      return result;
    }
  }
  const legacy = db
    .prepare("SELECT value FROM app_settings WHERE key = ?")
    .get(LEGACY_TOKEN_KEY) as { value: string } | undefined;
  const token = legacy ? decryptSecret<TokenSecret>(legacy.value)?.token : "";
  return token ? { default: token } : {};
}

function writeStored(settings: StoredSettings, tokens: Record<string, string>): void {
  const now = new Date().toISOString();
  const write = db.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  );
  write.run(SETTINGS_KEY, JSON.stringify(settings), now);
  if (Object.keys(tokens).length) {
    write.run(TOKENS_KEY, encryptSecret({ tokens }), now);
  } else {
    db.prepare("DELETE FROM app_settings WHERE key = ?").run(TOKENS_KEY);
  }
  // Tokens now live in the encrypted per-connection map.
  db.prepare("DELETE FROM app_settings WHERE key = ?").run(LEGACY_TOKEN_KEY);
}

export function getAvBridgeSettings(): AvBridgeSettings {
  const stored = readStored();
  const tokens = readTokenMap();
  const connections: AvBridgeConnection[] = stored.connections.map((connection) => ({
    ...connection,
    hasToken: Boolean(tokens[connection.id]),
  }));
  return { connections, devices: stored.devices, placements: stored.placements };
}

export function getAvBridgeRuntimeSettings(): AvBridgeSettingsInput {
  const stored = readStored();
  const tokens = readTokenMap();
  return {
    connections: stored.connections.map((connection) => ({
      ...connection,
      token: tokens[connection.id] ?? "",
    })),
    devices: stored.devices,
    placements: stored.placements,
  };
}

export function saveAvBridgeSettings(input: AvBridgeSettingsInput): AvBridgeSettings {
  const parsed = avBridgeSettingsInputSchema.parse(input);
  const tokens = readTokenMap();
  const ids = new Set(parsed.connections.map((connection) => connection.id));
  for (const id of Object.keys(tokens)) {
    if (!ids.has(id)) delete tokens[id];
  }
  for (const connection of parsed.connections) {
    if (connection.clearToken) {
      delete tokens[connection.id];
    } else if (connection.token?.trim()) {
      tokens[connection.id] = connection.token;
    }
  }
  const stored: StoredSettings = {
    connections: parsed.connections.map((connection) => ({
      id: connection.id,
      url: connection.url,
    })),
    devices: parsed.devices,
    placements: parsed.placements,
  };
  writeStored(stored, tokens);
  return getAvBridgeSettings();
}
