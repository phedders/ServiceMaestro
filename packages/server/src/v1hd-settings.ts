import {
  v1hdSettingsInputSchema,
  type V1HdSettings,
  type V1HdSettingsInput,
} from "@sm/shared";
import { db } from "./db.js";
import { decryptSecret, encryptSecret } from "./secrets.js";

const SETTINGS_KEY = "v1hd_settings";
const TOKEN_KEY = "v1hd_token";

interface TokenSecret {
  token?: string;
}

function readStored(): V1HdSettingsInput {
  const row = db
    .prepare("SELECT value FROM app_settings WHERE key = ?")
    .get(SETTINGS_KEY) as { value: string } | undefined;
  if (!row) return v1hdSettingsInputSchema.parse({});
  try {
    const parsed = v1hdSettingsInputSchema.safeParse(JSON.parse(row.value));
    return parsed.success ? parsed.data : v1hdSettingsInputSchema.parse({});
  } catch {
    return v1hdSettingsInputSchema.parse({});
  }
}

function storedToken(): string {
  const row = db
    .prepare("SELECT value FROM app_settings WHERE key = ?")
    .get(TOKEN_KEY) as { value: string } | undefined;
  if (!row) return "";
  return decryptSecret<TokenSecret>(row.value)?.token ?? "";
}

export function getV1HdSettings(): V1HdSettings {
  const stored = readStored();
  const { token: _token, clearToken: _clearToken, ...settings } = stored;
  return { ...settings, hasToken: Boolean(storedToken()) };
}

export function getV1HdRuntimeSettings(): V1HdSettingsInput {
  const stored = readStored();
  const { token: _token, clearToken: _clearToken, ...settings } = stored;
  return { ...settings, token: storedToken() };
}

export function saveV1HdSettings(input: V1HdSettingsInput): V1HdSettings {
  const parsed = v1hdSettingsInputSchema.parse(input);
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
  return getV1HdSettings();
}
