import { db } from "./db.js";
import { decryptSecret, encryptSecret } from "./secrets.js";

const URL_KEY = "openlp_remote_url";
const USERNAME_KEY = "openlp_remote_username";
const PASSWORD_KEY = "openlp_remote_password";

export interface OpenLpRemoteInfo {
  url: string | null;
  username: string;
  hasPassword: boolean;
}

export interface OpenLpRemoteCredentials {
  url: string | null;
  username: string;
  password: string;
}

export interface OpenLpRemoteInput {
  url: string | null;
  username?: string | null;
  password?: string;
  clearPassword?: boolean;
}

interface PasswordSecret {
  password?: string;
}

function readValue(key: string): string | null {
  const row = db
    .prepare("SELECT value FROM app_settings WHERE key = ?")
    .get(key) as { value: string } | undefined;
  const value = row?.value?.trim();
  return value ? value : null;
}

function writeValue(key: string, value: string): void {
  db.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(key, value, new Date().toISOString());
}

function deleteValue(key: string): void {
  db.prepare("DELETE FROM app_settings WHERE key = ?").run(key);
}

function decodeCredential(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export interface ParsedRemoteUrl {
  url: string | null;
  username: string;
  password: string;
}

export function parseRemoteCredentials(
  value: string | null | undefined,
): ParsedRemoteUrl {
  const trimmed = value?.trim();
  if (!trimmed) return { url: null, username: "", password: "" };
  try {
    const parsed = new URL(trimmed);
    const username = decodeCredential(parsed.username);
    const password = decodeCredential(parsed.password);
    parsed.username = "";
    parsed.password = "";
    return { url: parsed.toString(), username, password };
  } catch {
    return { url: trimmed, username: "", password: "" };
  }
}

export function sanitizeRemoteUrl(value: string | null | undefined): string | null {
  return parseRemoteCredentials(value).url;
}

function storedPassword(): string {
  const value = readValue(PASSWORD_KEY);
  if (!value) return "";
  return decryptSecret<PasswordSecret>(value)?.password ?? "";
}

export function getOpenLpRemoteSettings(): OpenLpRemoteInfo {
  const url = sanitizeRemoteUrl(readValue(URL_KEY));
  const username = readValue(USERNAME_KEY) ?? "";
  return { url, username, hasPassword: Boolean(storedPassword()) };
}

export function getOpenLpRemoteCredentials(): OpenLpRemoteCredentials {
  const info = getOpenLpRemoteSettings();
  return { url: info.url, username: info.username, password: storedPassword() };
}

export function saveOpenLpRemoteSettings(input: OpenLpRemoteInput): OpenLpRemoteInfo {
  const parsed = parseRemoteCredentials(input.url);
  const url = parsed.url;
  if (!url) {
    deleteValue(URL_KEY);
    deleteValue(USERNAME_KEY);
    deleteValue(PASSWORD_KEY);
    return { url: null, username: "", hasPassword: false };
  }
  const username = (input.username ?? parsed.username).trim();
  const password = input.password?.trim() || parsed.password;
  writeValue(URL_KEY, url);
  if (username) writeValue(USERNAME_KEY, username);
  else deleteValue(USERNAME_KEY);
  if (input.clearPassword) deleteValue(PASSWORD_KEY);
  else if (password) writeValue(PASSWORD_KEY, encryptSecret({ password }));
  return {
    url,
    username,
    hasPassword: input.clearPassword
      ? false
      : Boolean(password || storedPassword()),
  };
}

/**
 * Older builds stored the remote URL verbatim in the shared app settings.
 * Move any inline credentials into the local encrypted credential store and
 * keep only the sanitized URL in the shared setting.
 */
export function migrateOpenLpRemoteCredentials(): void {
  const raw = readValue(URL_KEY);
  if (!raw) return;
  const parsed = parseRemoteCredentials(raw);
  if (!parsed.url) return;
  if (parsed.username && !readValue(USERNAME_KEY)) {
    writeValue(USERNAME_KEY, parsed.username);
  }
  if (parsed.password && !readValue(PASSWORD_KEY)) {
    writeValue(PASSWORD_KEY, encryptSecret({ password: parsed.password }));
  }
  if (parsed.url !== raw) writeValue(URL_KEY, parsed.url);
}

migrateOpenLpRemoteCredentials();
