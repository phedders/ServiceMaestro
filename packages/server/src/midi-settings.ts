import {
  midiSettingsInputSchema,
  type MidiSettings,
  type MidiSettingsInput,
} from "@sm/shared";
import { db } from "./db.js";
import { decryptSecret, encryptSecret } from "./secrets.js";

const SETTINGS_KEY = "midi_settings";
const TOKEN_KEY = "midi_token";

interface TokenSecret {
  token?: string;
}

function readStored(): MidiSettingsInput {
  const row = db
    .prepare("SELECT value FROM app_settings WHERE key = ?")
    .get(SETTINGS_KEY) as { value: string } | undefined;
  if (!row) return midiSettingsInputSchema.parse({});
  try {
    const parsed = midiSettingsInputSchema.safeParse(JSON.parse(row.value));
    return parsed.success ? parsed.data : midiSettingsInputSchema.parse({});
  } catch {
    return midiSettingsInputSchema.parse({});
  }
}

function storedToken(): string {
  const row = db
    .prepare("SELECT value FROM app_settings WHERE key = ?")
    .get(TOKEN_KEY) as { value: string } | undefined;
  if (!row) return "";
  return decryptSecret<TokenSecret>(row.value)?.token ?? "";
}

export function getMidiSettings(): MidiSettings {
  const stored = readStored();
  const { token: _token, clearToken: _clearToken, ...settings } = stored;
  return { ...settings, hasToken: Boolean(storedToken()) };
}

export function getMidiRuntimeSettings(): MidiSettingsInput {
  const stored = readStored();
  const { token: _token, clearToken: _clearToken, ...settings } = stored;
  return { ...settings, token: storedToken() };
}

export function saveMidiSettings(input: MidiSettingsInput): MidiSettings {
  const parsed = midiSettingsInputSchema.parse(input);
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
  return getMidiSettings();
}
