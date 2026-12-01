import {
  obsSettingsInputSchema,
  type ObsSettings,
  type ObsSettingsInput,
} from "@sm/shared";
import { db } from "./db.js";
import { decryptSecret, encryptSecret } from "./secrets.js";

const SETTINGS_KEY = "obs_settings";
const PASSWORD_KEY = "obs_password";

interface PasswordSecret {
  password?: string;
}

function readStored(): ObsSettingsInput {
  const row = db
    .prepare("SELECT value FROM app_settings WHERE key = ?")
    .get(SETTINGS_KEY) as { value: string } | undefined;
  if (!row) return obsSettingsInputSchema.parse({});
  try {
    const parsed = obsSettingsInputSchema.safeParse(JSON.parse(row.value));
    return parsed.success ? parsed.data : obsSettingsInputSchema.parse({});
  } catch {
    return obsSettingsInputSchema.parse({});
  }
}

function storedPassword(): string {
  const row = db
    .prepare("SELECT value FROM app_settings WHERE key = ?")
    .get(PASSWORD_KEY) as { value: string } | undefined;
  if (!row) return "";
  return decryptSecret<PasswordSecret>(row.value)?.password ?? "";
}

export function getObsSettings(): ObsSettings {
  const stored = readStored();
  const { password: _password, clearPassword: _clearPassword, ...settings } = stored;
  return {
    ...settings,
    hasPassword: Boolean(storedPassword()),
  };
}

export function getObsRuntimeSettings(): ObsSettingsInput {
  const stored = readStored();
  const { password: _password, clearPassword: _clearPassword, ...settings } = stored;
  return {
    ...settings,
    password: storedPassword(),
  };
}

export function saveObsSourceName(sourceName: string): ObsSettings {
  const current = getObsSettings();
  const { hasPassword: _hasPassword, ...settings } = current;
  return saveObsSettings({
    ...settings,
    sourceName: sourceName.trim(),
    password: undefined,
    clearPassword: false,
  });
}

export function saveObsSettings(input: ObsSettingsInput): ObsSettings {
  const parsed = obsSettingsInputSchema.parse(input);
  const { password, clearPassword, ...stored } = parsed;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(SETTINGS_KEY, JSON.stringify(stored), now);

  if (clearPassword) {
    db.prepare("DELETE FROM app_settings WHERE key = ?").run(PASSWORD_KEY);
  } else if (password?.trim()) {
    db.prepare(
      `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).run(PASSWORD_KEY, encryptSecret({ password }), now);
  }
  return getObsSettings();
}
