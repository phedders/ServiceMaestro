import type { AdapterMode, IntegrationSettings } from "@sm/shared";
import { db } from "./db.js";

const SONG_SELECT_KEY = "adapter_songselect_mode";
const CHURCH_SUITE_KEY = "adapter_churchsuite_mode";
const MQTT_KEY = "adapter_mqtt_mode";
const OBS_KEY = "adapter_obs_mode";
const AV_BRIDGE_KEY = "adapter_av_bridge_mode";
const X32_KEY = "adapter_x32_mode";
const MIDI_KEY = "adapter_midi_mode";
const LEGACY_SONG_SELECT_KEY = "adapter_songselect_enabled";
const LEGACY_CHURCH_SUITE_KEY = "adapter_churchsuite_enabled";
const LEGACY_MQTT_KEY = "adapter_mqtt_enabled";
const LEGACY_OBS_KEY = "adapter_obs_enabled";
const LEGACY_AV_BRIDGE_KEYS = [
  "adapter_av_bridge_enabled",
  "adapter_avBridge_enabled",
  "adapter_avBridge_mode",
  "adapter_v1hd_enabled",
  "adapter_v1hd_mode",
];

const DEFAULTS: IntegrationSettings = {
  songSelect: "local",
  churchSuite: "local",
  mqtt: "off",
  obs: "off",
  avBridge: "off",
  x32: "off",
  midi: "off",
};

function readValue(key: string): string | undefined {
  return (
    db.prepare("SELECT value FROM app_settings WHERE key = ?").get(key) as
      | { value: string }
      | undefined
  )?.value;
}

function asMode(value: string | undefined): AdapterMode | null {
  const normalized = value?.trim().toLowerCase();
  if (normalized === "off" || normalized === "local" || normalized === "shared") {
    return normalized;
  }
  return null;
}

function readMode(
  key: string,
  fallback: AdapterMode,
  legacyKeys: string[] = [],
): AdapterMode {
  const current = asMode(readValue(key));
  if (current) return current;
  for (const legacyKey of legacyKeys) {
    const legacy = readValue(legacyKey);
    if (legacy === undefined) continue;
    const mode = asMode(legacy);
    if (mode) return mode;
    const normalized = legacy.trim().toLowerCase();
    return ["0", "false", "no", "off"].includes(normalized) ? "off" : "local";
  }
  return fallback;
}

export function getIntegrationSettings(): IntegrationSettings {
  return {
    songSelect: readMode(SONG_SELECT_KEY, DEFAULTS.songSelect, [LEGACY_SONG_SELECT_KEY]),
    churchSuite: readMode(CHURCH_SUITE_KEY, DEFAULTS.churchSuite, [
      LEGACY_CHURCH_SUITE_KEY,
    ]),
    mqtt: readMode(MQTT_KEY, DEFAULTS.mqtt, [LEGACY_MQTT_KEY]),
    obs: readMode(OBS_KEY, DEFAULTS.obs, [LEGACY_OBS_KEY]),
    avBridge: readMode(AV_BRIDGE_KEY, DEFAULTS.avBridge, LEGACY_AV_BRIDGE_KEYS),
    x32: readMode(X32_KEY, DEFAULTS.x32),
    midi: readMode(MIDI_KEY, DEFAULTS.midi),
  };
}

export function saveIntegrationSettings(settings: IntegrationSettings): IntegrationSettings {
  const now = new Date().toISOString();
  const write = db.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  );
  const apply = db.transaction(() => {
    write.run(SONG_SELECT_KEY, settings.songSelect, now);
    write.run(CHURCH_SUITE_KEY, settings.churchSuite, now);
    write.run(MQTT_KEY, settings.mqtt, now);
    write.run(OBS_KEY, settings.obs ?? DEFAULTS.obs, now);
    write.run(AV_BRIDGE_KEY, settings.avBridge ?? DEFAULTS.avBridge, now);
    write.run(X32_KEY, settings.x32 ?? DEFAULTS.x32, now);
    write.run(MIDI_KEY, settings.midi ?? DEFAULTS.midi, now);
  });
  apply();
  return getIntegrationSettings();
}

export function isSongSelectEnabled(): boolean {
  return getIntegrationSettings().songSelect !== "off";
}

export function isChurchSuiteEnabled(): boolean {
  return getIntegrationSettings().churchSuite !== "off";
}

export function isMqttEnabled(): boolean {
  return getIntegrationSettings().mqtt !== "off";
}

export function isObsEnabled(): boolean {
  return getIntegrationSettings().obs !== "off";
}

export function isAvBridgeEnabled(): boolean {
  return getIntegrationSettings().avBridge !== "off";
}

export function isX32Enabled(): boolean {
  return getIntegrationSettings().x32 !== "off";
}

export function isMidiEnabled(): boolean {
  return getIntegrationSettings().midi !== "off";
}

export function isAdapterShared(adapter: keyof IntegrationSettings): boolean {
  return getIntegrationSettings()[adapter] === "shared";
}
