import {
  x32SettingsInputSchema,
  type X32Settings,
  type X32SettingsInput,
} from "@sm/shared";
import { db } from "./db.js";
import { decryptSecret, encryptSecret } from "./secrets.js";

const SETTINGS_KEY = "x32_settings";
const TOKEN_KEY = "x32_token";

interface TokenSecret {
  token?: string;
}

function readStored(): X32SettingsInput {
  const row = db
    .prepare("SELECT value FROM app_settings WHERE key = ?")
    .get(SETTINGS_KEY) as { value: string } | undefined;
  if (!row) return x32SettingsInputSchema.parse({});
  try {
    const parsed = x32SettingsInputSchema.safeParse(JSON.parse(row.value));
    return parsed.success ? parsed.data : x32SettingsInputSchema.parse({});
  } catch {
    return x32SettingsInputSchema.parse({});
  }
}

function storedToken(): string {
  const row = db
    .prepare("SELECT value FROM app_settings WHERE key = ?")
    .get(TOKEN_KEY) as { value: string } | undefined;
  if (!row) return "";
  return decryptSecret<TokenSecret>(row.value)?.token ?? "";
}

export function getX32Settings(): X32Settings {
  const stored = readStored();
  const { token: _token, clearToken: _clearToken, ...settings } = stored;
  return { ...settings, hasToken: Boolean(storedToken()) };
}

export function getX32RuntimeSettings(): X32SettingsInput {
  const stored = readStored();
  const { token: _token, clearToken: _clearToken, ...settings } = stored;
  return { ...settings, token: storedToken() };
}

export function saveX32Settings(input: X32SettingsInput): X32Settings {
  const parsed = x32SettingsInputSchema.parse(input);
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
  return getX32Settings();
}
