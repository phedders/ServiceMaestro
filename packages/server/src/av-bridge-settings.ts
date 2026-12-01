import {
  avBridgeSettingsInputSchema,
  type AvBridgeSettings,
  type AvBridgeSettingsInput,
} from "@sm/shared";
import { db } from "./db.js";
import { decryptSecret, encryptSecret } from "./secrets.js";

const SETTINGS_KEY = "avBridge_settings";
const TOKEN_KEY = "avBridge_token";

interface TokenSecret {
  token?: string;
}

function readStored(): AvBridgeSettingsInput {
  const row = db
    .prepare("SELECT value FROM app_settings WHERE key = ?")
    .get(SETTINGS_KEY) as { value: string } | undefined;
  if (!row) return avBridgeSettingsInputSchema.parse({});
  try {
    const parsed = avBridgeSettingsInputSchema.safeParse(JSON.parse(row.value));
    return parsed.success ? parsed.data : avBridgeSettingsInputSchema.parse({});
  } catch {
    return avBridgeSettingsInputSchema.parse({});
  }
}

function storedToken(): string {
  const row = db
    .prepare("SELECT value FROM app_settings WHERE key = ?")
    .get(TOKEN_KEY) as { value: string } | undefined;
  if (!row) return "";
  return decryptSecret<TokenSecret>(row.value)?.token ?? "";
}

export function getAvBridgeSettings(): AvBridgeSettings {
  const stored = readStored();
  const { token: _token, clearToken: _clearToken, ...settings } = stored;
  return { ...settings, hasToken: Boolean(storedToken()) };
}

export function getAvBridgeRuntimeSettings(): AvBridgeSettingsInput {
  const stored = readStored();
  const { token: _token, clearToken: _clearToken, ...settings } = stored;
  return { ...settings, token: storedToken() };
}

export function saveAvBridgeSettings(input: AvBridgeSettingsInput): AvBridgeSettings {
  const parsed = avBridgeSettingsInputSchema.parse(input);
  const { token, clearToken, ...stored } = parsed;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(SETTINGS_KEY, JSON.stringify(stored), now);
  if (clearToken) {
    db.prepare("DELETE FROM app_settings WHERE key = ?").run(TOKEN_KEY);
  } else if (token?.trim()) {
    db.prepare(
      `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).run(TOKEN_KEY, encryptSecret({ token }), now);
  }
  return getAvBridgeSettings();
}
