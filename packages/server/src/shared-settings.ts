import fs from "node:fs";
import path from "node:path";
import {
  appSettingsSchema,
  backgroundColorsSchema,
  displayConfigSchema,
  displayOutputSchema,
  sharedAdapterSettingsSchema,
  type AppSettings,
  type BackgroundColors,
  type DisplayConfig,
  type DisplayOutput,
  type FontOption,
  type SharedAdapterSettings,
  type SharedFontOption,
} from "@sm/shared";
import { db } from "./db.js";
import { GIT_REPOS } from "./config.js";
import { getAppSettings, saveAppSettings } from "./settings.js";
import { getDisplayConfig, saveDisplayConfig } from "./display-config.js";
import { getBackgroundColors, saveBackgroundColors } from "./backgrounds.js";
import {
  applyTemplateDefaultsToFileOutputs,
  replaceSharedDisplayOutputs,
  sharedDisplayOutputs,
} from "./display-outputs.js";
import { getIntegrationSettings } from "./integrations.js";
import { getMqttSettings, saveMqttSettings } from "./mqtt-settings.js";
import { getObsSettings, saveObsSettings } from "./obs-settings.js";
import { resetObsConnection } from "./obs-control.js";
import { getAvBridgeSettings, saveAvBridgeSettings } from "./av-bridge-settings.js";
import { reloadAvBridgeConnections } from "./av-bridge-control.js";
import { getX32Settings, saveX32Settings } from "./x32-settings.js";
import { resetX32Connection } from "./x32-control.js";
import { getMidiSettings, saveMidiSettings } from "./midi-settings.js";
import { resetMidiConnection } from "./midi-control.js";
import { syncMusiciansListener } from "./musicians-lifecycle.js";

export const SHARED_SETTINGS_RELATIVE_PATH = path.join("settings", "shared.json");
export const LEGACY_FONT_SETTINGS_RELATIVE_PATH = path.join("settings", "fonts.json");
export const SHARED_SETTINGS_SCHEMA_VERSION = 1;

export interface SharedSettings {
  schemaVersion: number;
  updatedAt: string | null;
  fonts: SharedFontOption[];
  appSettings: AppSettings | null;
  displayConfig: DisplayConfig | null;
  backgroundColors: BackgroundColors | null;
  outputs: DisplayOutput[] | null;
  adapters: SharedAdapterSettings | null;
}

interface SharedFontRow {
  id: string;
  label: string;
  family: string;
  source_url: string | null;
  created_at: string;
}

interface SharedSettingsPayload {
  schemaVersion: number;
  fonts: SharedFontOption[];
  appSettings: AppSettings;
  displayConfig: DisplayConfig;
  backgroundColors: BackgroundColors;
  outputs: DisplayOutput[];
  adapters: SharedAdapterSettings;
}

function sharedPath(repoPath: string, relative: string): string {
  return path.join(repoPath, relative);
}

export function sharedSettingsPath(repoPath = GIT_REPOS.setlists.path): string {
  return sharedPath(repoPath, SHARED_SETTINGS_RELATIVE_PATH);
}

export function localSharedAdapterSettings(): SharedAdapterSettings {
  const modes = getIntegrationSettings();
  const mqtt = getMqttSettings();
  const {
    hasPassword: _hasPassword,
    clientId: _clientId,
    ...mqttSettings
  } = mqtt;
  const obs = getObsSettings();
  const { hasPassword: _obsHasPassword, ...obsSettings } = obs;
  const avBridge = getAvBridgeSettings();
  const avBridgeSettings = {
    connections: avBridge.connections.map(({ hasToken: _hasToken, ...connection }) => connection),
    devices: avBridge.devices,
    placements: avBridge.placements,
  };
  const x32 = getX32Settings();
  const { hasToken: _x32HasToken, ...x32Settings } = x32;
  const midi = getMidiSettings();
  const { hasToken: _midiHasToken, ...midiSettings } = midi;
  return {
    ...(modes.songSelect === "shared" ? { songSelect: true } : {}),
    ...(modes.churchSuite === "shared" ? { churchSuite: true } : {}),
    ...(modes.mqtt === "shared" ? { mqtt: mqttSettings } : {}),
    ...(modes.obs === "shared" ? { obs: obsSettings } : {}),
    ...(modes.avBridge === "shared" ? { avBridge: avBridgeSettings } : {}),
    ...(modes.x32 === "shared" ? { x32: x32Settings } : {}),
    ...(modes.midi === "shared" ? { midi: midiSettings } : {}),
  };
}

export function mergeSharedAdapterSettings(
  existing: SharedAdapterSettings | null,
  local: SharedAdapterSettings,
): SharedAdapterSettings {
  return {
    ...(existing ?? {}),
    ...local,
  };
}

export function legacyFontSettingsPath(repoPath = GIT_REPOS.setlists.path): string {
  return sharedPath(repoPath, LEGACY_FONT_SETTINGS_RELATIVE_PATH);
}

function normaliseFont(value: unknown): SharedFontOption | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const font = value as Record<string, unknown>;
  if (
    typeof font.id !== "string" ||
    !font.id.trim() ||
    typeof font.label !== "string" ||
    !font.label.trim() ||
    typeof font.family !== "string" ||
    !font.family.trim()
  ) {
    return null;
  }
  return {
    id: font.id.trim(),
    label: font.label.trim(),
    family: font.family.trim(),
    cssUrl: typeof font.cssUrl === "string" && font.cssUrl.trim() ? font.cssUrl.trim() : null,
    importedAt:
      typeof font.importedAt === "string" && font.importedAt.trim()
        ? font.importedAt.trim()
        : null,
  };
}

export function sortSharedFonts(fonts: SharedFontOption[]): SharedFontOption[] {
  return [...fonts].sort(
    (a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id),
  );
}

function readFonts(value: unknown): SharedFontOption[] {
  const settings = value as Record<string, unknown>;
  return Array.isArray(settings.fonts)
    ? settings.fonts
        .map(normaliseFont)
        .filter((font): font is SharedFontOption => font !== null)
        .slice(0, 2000)
    : [];
}

export function readSharedSettings(repoPath = GIT_REPOS.setlists.path): SharedSettings {
  const file = sharedSettingsPath(repoPath);
  const legacyFile = legacyFontSettingsPath(repoPath);
  const source = fs.existsSync(file) ? file : fs.existsSync(legacyFile) ? legacyFile : null;
  if (!source) {
    return {
      schemaVersion: SHARED_SETTINGS_SCHEMA_VERSION,
      updatedAt: null,
      fonts: [],
      appSettings: null,
      displayConfig: null,
      backgroundColors: null,
      outputs: null,
      adapters: null,
    };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(source, "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {
        schemaVersion: SHARED_SETTINGS_SCHEMA_VERSION,
        updatedAt: null,
        fonts: [],
        appSettings: null,
        displayConfig: null,
        backgroundColors: null,
        outputs: null,
        adapters: null,
      };
    }
    const value = parsed as Record<string, unknown>;
    const appSettings = appSettingsSchema.safeParse(value.appSettings);
    const displayConfig = displayConfigSchema.safeParse(value.displayConfig);
    const backgroundColors = backgroundColorsSchema.safeParse(value.backgroundColors);
    const outputs = Array.isArray(value.outputs)
      ? displayOutputSchema.array().safeParse(
          value.outputs.map((entry) => {
            if (!entry || typeof entry !== "object" || Array.isArray(entry)) return entry;
            const output = entry as Record<string, unknown>;
            const video = output.video;
            if (
              output.id === "full" &&
              output.template === "full" &&
              video &&
              typeof video === "object" &&
              !Array.isArray(video) &&
              !("backingTrackAudio" in video)
            ) {
              return { ...output, video: { ...video, backingTrackAudio: true } };
            }
            return entry;
          }),
        )
      : null;
    const adapters = value.adapters
      ? sharedAdapterSettingsSchema.safeParse(value.adapters)
      : null;
    return {
      schemaVersion:
        typeof value.schemaVersion === "number"
          ? value.schemaVersion
          : SHARED_SETTINGS_SCHEMA_VERSION,
      updatedAt:
        typeof value.updatedAt === "string" && value.updatedAt.trim()
          ? value.updatedAt.trim()
          : null,
      fonts: sortSharedFonts(readFonts(value)),
      appSettings: appSettings.success ? appSettings.data : null,
      displayConfig: displayConfig.success ? displayConfig.data : null,
      backgroundColors: backgroundColors.success ? backgroundColors.data : null,
      outputs: outputs?.success ? outputs.data : null,
      adapters: adapters?.success ? adapters.data : null,
    };
  } catch {
    return {
      schemaVersion: SHARED_SETTINGS_SCHEMA_VERSION,
      updatedAt: null,
      fonts: [],
      appSettings: null,
      displayConfig: null,
      backgroundColors: null,
      outputs: null,
      adapters: null,
    };
  }
}

export function applySharedSettings(shared: SharedSettings): void {
  if (shared.appSettings) {
    saveAppSettings(shared.appSettings);
    void syncMusiciansListener();
  }
  if (shared.displayConfig) saveDisplayConfig(shared.displayConfig);
  if (shared.backgroundColors) saveBackgroundColors(shared.backgroundColors);
  if (shared.outputs) {
    replaceSharedDisplayOutputs(shared.outputs);
    // Older shared settings may still contain file outputs created from the
    // full-screen design. Re-apply the named template defaults after every
    // Git import so pulling shared settings cannot undo the fix.
    applyTemplateDefaultsToFileOutputs();
  }
  if (
    shared.adapters?.mqtt &&
    getIntegrationSettings().mqtt === "shared"
  ) {
    saveMqttSettings({
      ...shared.adapters.mqtt,
      clientId: getMqttSettings().clientId,
      password: undefined,
    });
  }
  if (shared.adapters?.obs && getIntegrationSettings().obs === "shared") {
    saveObsSettings({
      ...shared.adapters.obs,
      password: undefined,
    });
    resetObsConnection();
  }
  if (shared.adapters?.avBridge && getIntegrationSettings().avBridge === "shared") {
    saveAvBridgeSettings(shared.adapters.avBridge);
    reloadAvBridgeConnections();
  }
  if (shared.adapters?.x32 && getIntegrationSettings().x32 === "shared") {
    saveX32Settings({
      ...shared.adapters.x32,
      token: undefined,
    });
    resetX32Connection();
  }
  if (shared.adapters?.midi && getIntegrationSettings().midi === "shared") {
    saveMidiSettings({
      ...shared.adapters.midi,
      token: undefined,
    });
    resetMidiConnection();
  }
}

export function localDownloadedFonts(): SharedFontOption[] {
  const rows = db
    .prepare(
      `SELECT id, label, family, source_url, created_at FROM fonts
       WHERE source_url IS NOT NULL ORDER BY label COLLATE NOCASE`,
    )
    .all() as SharedFontRow[];
  return rows.map((row) => ({
    id: row.id,
    label: row.label,
    family: row.family,
    cssUrl: row.source_url,
    importedAt: row.created_at,
  }));
}

export function mergeSharedFonts(
  existing: SharedFontOption[],
  local: SharedFontOption[],
): SharedFontOption[] {
  const merged = new Map<string, SharedFontOption>();
  for (const font of existing) merged.set(font.id, font);
  for (const font of local) merged.set(font.id, font);
  return sortSharedFonts([...merged.values()]);
}

export function sharedSettingsPayload(
  fonts: SharedFontOption[],
  appSettings = getAppSettings(),
  displayConfig = getDisplayConfig(),
  backgroundColors = getBackgroundColors(),
  outputs = sharedDisplayOutputs(),
  adapters = localSharedAdapterSettings(),
): SharedSettingsPayload {
  return {
    schemaVersion: SHARED_SETTINGS_SCHEMA_VERSION,
    fonts: sortSharedFonts(fonts),
    appSettings,
    displayConfig,
    backgroundColors,
    outputs,
    adapters,
  };
}

export function sharedSettingsEqual(
  left: SharedSettingsPayload,
  right: SharedSettingsPayload,
): boolean {
  return JSON.stringify({
    ...left,
    fonts: sortSharedFonts(left.fonts),
  }) ===
    JSON.stringify({
      ...right,
      fonts: sortSharedFonts(right.fonts),
    });
}

export function sharedSettingsJson(
  fonts: SharedFontOption[],
  updatedAt = new Date().toISOString(),
): string {
  return JSON.stringify(
    {
      updatedAt,
      ...sharedSettingsPayload(fonts),
    },
    null,
    2,
  );
}

export function missingSharedFonts(
  local: FontOption[],
  shared: SharedFontOption[],
): SharedFontOption[] {
  const ids = new Set(local.map((font) => font.id));
  const families = new Set(local.map((font) => font.family));
  return shared.filter((font) => !ids.has(font.id) && !families.has(font.family));
}
