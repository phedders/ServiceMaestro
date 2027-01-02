import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import type {
  AdapterMode,
  SystemInfo,
  SystemInfoObs,
  SystemInfoOption,
} from "@sm/shared";
import {
  ADMIN_PASSWORD,
  CHURCHSUITE_CLIENT_ID,
  CHURCHSUITE_CLIENT_SECRET,
  DATA_DIR,
  DISPLAY_PORT,
  DISPLAY_REQUIRE_TOKEN,
  GIT_AUTO_PUSH,
  GIT_AUTO_SAVE,
  GIT_ENABLED,
  GIT_REPOS,
  LOG_LEVEL,
  OUTPUT_TOKEN,
  PORT,
  SECRET_KEY,
  SECURE_COOKIES,
  SONG_SCRAPING_COOKIE,
  SONG_SCRAPING_PASSWORD,
  SONG_SCRAPING_USERNAME,
  SONGSELECT_WATCH_ENABLED,
  SSL_ENABLED,
  TRUST_PROXY,
  WEBAUTHN_ORIGIN,
  WEBAUTHN_RP_ID,
} from "./config.js";
import { getIntegrationSettings } from "./integrations.js";
import { getMqttSettings } from "./mqtt-settings.js";
import { getObsSettings } from "./obs-settings.js";
import { getAvBridgeSettings } from "./av-bridge-settings.js";
import { getX32Settings } from "./x32-settings.js";
import { getMidiSettings } from "./midi-settings.js";
import { getObsStatus } from "./obs-control.js";
import { getAppSettings } from "./settings.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, "..");
const appRoot = path.resolve(serverRoot, "../..");

function readJson(file: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function appRootCandidates(): string[] {
  const candidates = [
    process.env.SM_APP_ROOT?.trim(),
    process.cwd(),
    appRoot,
    serverRoot,
  ].filter((value): value is string => Boolean(value));
  return [...new Set(candidates.map((value) => path.resolve(value)))];
}

function readAppFile(name: string): Record<string, unknown> | null {
  for (const root of appRootCandidates()) {
    const value = readJson(path.join(root, name));
    if (value) return value;
  }
  return null;
}

function readVersion(): string {
  for (const root of appRootCandidates()) {
    const value = stringValue(readJson(path.join(root, "package.json"))?.version);
    if (value) return value;
  }
  for (const root of appRootCandidates()) {
    try {
      const value = fs.readFileSync(path.join(root, "version.txt"), "utf8").trim();
      if (value) return value;
    } catch {
      // Try the next candidate root.
    }
  }
  return "unknown";
}

function gitValue(args: string[]): string | null {
  const root = appRootCandidates().find((candidate) =>
    fs.existsSync(path.join(candidate, ".git")),
  );
  if (!root) return null;
  try {
    return (
      execFileSync("git", args, {
        cwd: root,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim() || null
    );
  } catch {
    return null;
  }
}

function buildInfo(): SystemInfo["build"] {
  const file = readAppFile("build-info.json");
  const envCommit = stringValue(process.env.SM_BUILD_COMMIT);
  const envRef = stringValue(process.env.SM_BUILD_REF);
  const envBranch = stringValue(process.env.SM_BUILD_BRANCH);
  const envBuiltAt = stringValue(process.env.SM_BUILD_TIME);
  const fileSource = stringValue(file?.source);
  const commit =
    stringValue(file?.commit) ?? envCommit ?? gitValue(["rev-parse", "HEAD"]);
  const ref =
    stringValue(file?.ref) ??
    envRef ??
    gitValue(["describe", "--tags", "--always", "--dirty"]);
  const branch =
    stringValue(file?.branch) ??
    envBranch ??
    gitValue(["rev-parse", "--abbrev-ref", "HEAD"]);
  const builtAt = stringValue(file?.builtAt) ?? envBuiltAt;
  const source =
    fileSource === "env" || fileSource === "git" || fileSource === "build"
      ? fileSource
      : envCommit
        ? "env"
        : commit
          ? "git"
          : "unknown";
  return {
    commit,
    shortCommit: commit ? commit.slice(0, 8) : null,
    ref,
    branch,
    builtAt,
    source,
  };
}

function readText(file: string): string {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

function osName(): string {
  if (process.platform === "win32") return `Windows ${os.release()}`;
  if (process.platform === "darwin") return `macOS ${os.release()}`;
  const osRelease = readText("/etc/os-release");
  const match = osRelease.match(/^PRETTY_NAME=(?:"([^"]+)"|'([^']+)'|(.+))$/m);
  const pretty = (match?.[1] ?? match?.[2] ?? match?.[3] ?? "").trim();
  return pretty || `${os.type()} ${os.release()}`;
}

let containerKind: string | null | undefined;
function detectContainer(): string | null {
  if (containerKind !== undefined) return containerKind;
  const override = process.env.SM_RUNNING_METHOD?.trim();
  if (override) {
    containerKind = /container|docker|podman|kubernetes|containerd/i.test(override)
      ? override
      : null;
    return containerKind;
  }
  if (fs.existsSync("/.dockerenv")) {
    containerKind = "Docker container";
  } else if (fs.existsSync("/run/.containerenv")) {
    containerKind = "Podman container";
  } else if (process.env.container === "podman") {
    containerKind = "Podman container";
  } else if (process.env.container) {
    containerKind = "Container";
  } else {
    const cgroup = readText("/proc/1/cgroup");
    containerKind = /kubepods/i.test(cgroup)
      ? "Kubernetes container"
      : /docker/i.test(cgroup)
        ? "Docker container"
        : /containerd/i.test(cgroup)
          ? "containerd container"
          : /podman/i.test(cgroup)
            ? "Podman container"
            : null;
  }
  return containerKind;
}

let detectedPackageType: "deb" | "rpm" | null | undefined;
function packageType(): "deb" | "rpm" | null {
  if (detectedPackageType !== undefined) return detectedPackageType;
  detectedPackageType = null;
  if (process.platform !== "linux" || detectContainer()) return detectedPackageType;
  const probe = path.join(appRoot, "package.json");
  if (!fs.existsSync(probe)) return detectedPackageType;
  try {
    const output = execFileSync("dpkg-query", ["-S", probe], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    if (output.trim()) detectedPackageType = "deb";
  } catch {
    // Not a Debian package.
  }
  if (!detectedPackageType) {
    try {
      const output = execFileSync("rpm", ["-qf", probe], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
      if (output.trim() && !/not owned/i.test(output)) detectedPackageType = "rpm";
    } catch {
      // Not an RPM package.
    }
  }
  return detectedPackageType;
}

function runningMethod(): string {
  const override = process.env.SM_RUNNING_METHOD?.trim();
  if (override) return override;
  const container = detectContainer();
  if (container) return container;
  if (process.platform === "win32") return "Windows native";
  if (process.platform === "darwin") return "macOS native";
  const kind = packageType();
  if (kind === "deb") return "Linux native (Debian package)";
  if (kind === "rpm") return "Linux native (RPM package)";
  return "Linux native";
}

function adapterOption(
  label: string,
  mode: AdapterMode,
): SystemInfoOption {
  return {
    label,
    value: mode === "off" ? "Off" : mode === "shared" ? "Shared" : "Local",
    state: mode === "off" ? "off" : "on",
  };
}

function obsConnection(): SystemInfoObs | null {
  const mode = getIntegrationSettings().obs;
  if (mode === "off") return null;
  const status = getObsStatus();
  return {
    mode,
    host: status.host,
    protocol: status.protocol,
    connected: status.connected,
    streaming: status.streaming,
    webSocketVersion: status.webSocketVersion,
    obsVersion: status.obsVersion,
    lastError: status.lastError,
    lastConnectedAt: status.lastConnectedAt,
  };
}

function options(): SystemInfoOption[] {
  const adapters = getIntegrationSettings();
  const mqtt = getMqttSettings();
  const obs = getObsSettings();
  const avBridge = getAvBridgeSettings();
  const x32 = getX32Settings();
  const midi = getMidiSettings();
  const settings = getAppSettings();
  const gitRemotes = Object.values(GIT_REPOS).filter((repo) => repo.remote).length;
  const encryption = SECRET_KEY.trim()
    ? "Environment"
    : fs.existsSync(path.join(DATA_DIR, "secret.key"))
      ? "Data file"
      : "Automatic";
  const list: SystemInfoOption[] = [
    {
      label: "HTTPS",
      value: SSL_ENABLED ? "Enabled" : "Disabled",
      state: SSL_ENABLED ? "on" : "off",
    },
    {
      label: "Display token",
      value: DISPLAY_REQUIRE_TOKEN ? "Required" : "Not required",
      state: DISPLAY_REQUIRE_TOKEN ? "on" : "off",
    },
    {
      label: "Trust proxy",
      value: TRUST_PROXY ? "Enabled" : "Disabled",
      state: TRUST_PROXY ? "on" : "off",
    },
    {
      label: "Secure cookies",
      value: SECURE_COOKIES ? "Enabled" : "Disabled",
      state: SECURE_COOKIES ? "on" : "off",
    },
    {
      label: "Git sync",
      value: GIT_ENABLED
        ? `Enabled (auto-save ${GIT_AUTO_SAVE ? "on" : "off"}, auto-push ${
            GIT_AUTO_PUSH ? "on" : "off"
          })`
        : "Disabled",
      state: GIT_ENABLED ? "on" : "off",
    },
    {
      label: "Git remotes",
      value: `${gitRemotes} of ${Object.keys(GIT_REPOS).length} configured`,
      state: gitRemotes ? "on" : "info",
    },
    adapterOption("SongSelect", adapters.songSelect),
    adapterOption("ChurchSuite", adapters.churchSuite),
    adapterOption("MQTT", adapters.mqtt),
    adapterOption("OBS", adapters.obs),
    adapterOption("AV Bridge", adapters.avBridge),
    adapterOption("X32", adapters.x32),
    adapterOption("MIDI controller", adapters.midi),
    {
      label: "Song approval",
      value:
        settings.songApproval === "required"
          ? "Required"
          : settings.songApproval === "warning"
            ? "Warning"
            : "Not required",
      state: settings.songApproval === "required" ? "warning" : "info",
    },
    {
      label: "OpenLP remote",
      value: settings.openLpRemoteUrl ? "Configured" : "Not configured",
      state: settings.openLpRemoteUrl ? "on" : "info",
    },
  ];
  if (adapters.songSelect !== "off") {
    list.push({
      label: "SongSelect watcher",
      value: SONGSELECT_WATCH_ENABLED ? "Enabled" : "Disabled",
      state: SONGSELECT_WATCH_ENABLED ? "on" : "off",
    });
    list.push({
      label: "SongSelect credentials",
      value:
        SONG_SCRAPING_USERNAME || SONG_SCRAPING_PASSWORD || SONG_SCRAPING_COOKIE
          ? "Configured"
          : "Not configured",
      state:
        SONG_SCRAPING_USERNAME || SONG_SCRAPING_PASSWORD || SONG_SCRAPING_COOKIE
          ? "on"
          : "info",
    });
  }
  if (adapters.churchSuite !== "off") {
    list.push({
      label: "ChurchSuite credentials",
      value:
        CHURCHSUITE_CLIENT_ID && CHURCHSUITE_CLIENT_SECRET
          ? "Configured"
          : "Not configured",
      state:
        CHURCHSUITE_CLIENT_ID && CHURCHSUITE_CLIENT_SECRET ? "on" : "info",
    });
  }
  if (adapters.mqtt !== "off") {
    list.push({
      label: "MQTT broker",
      value: mqtt.brokerUrl.trim() ? "Configured" : "Not configured",
      state: mqtt.brokerUrl.trim() ? "on" : "info",
    });
  }
  if (adapters.obs !== "off") {
    list.push({
      label: "OBS WebSocket",
      value: obs.host.trim() ? obs.host : "Not configured",
      state: obs.host.trim() ? "on" : "info",
    });
  }
  if (adapters.avBridge !== "off") {
    const configuredConnections = avBridge.connections.filter((connection) =>
      connection.url.trim(),
    ).length;
    const enabledDevices = avBridge.devices.filter((device) => device.enabled).length;
    list.push({
      label: "AV-WS-Bridge",
      value:
        configuredConnections || enabledDevices
          ? `${configuredConnections} connection(s), ${enabledDevices} device(s)`
          : "Not configured",
      state: configuredConnections && enabledDevices ? "on" : "info",
    });
  }
  if (adapters.x32 !== "off") {
    list.push({
      label: "X32 bridge",
      value: x32.url.trim() ? x32.url : "Not configured",
      state: x32.url.trim() ? "on" : "info",
    });
  }
  if (adapters.midi !== "off") {
    list.push({
      label: "MIDI controller bridge",
      value: midi.bridgeUrl.trim() ? midi.bridgeUrl : "Not configured",
      state: midi.bridgeUrl.trim() ? "on" : "info",
    });
  }
  list.push(
    {
      label: "Passkeys",
      value: WEBAUTHN_RP_ID && WEBAUTHN_ORIGIN ? "Configured" : "Automatic",
      state: WEBAUTHN_RP_ID && WEBAUTHN_ORIGIN ? "on" : "info",
    },
    {
      label: "Encryption key",
      value: encryption,
      state: encryption === "Automatic" ? "info" : "on",
    },
    {
      label: "Admin password",
      value: ADMIN_PASSWORD === "admin" ? "Default — change it" : "Custom",
      state: ADMIN_PASSWORD === "admin" ? "warning" : "on",
    },
    {
      label: "Output token",
      value: OUTPUT_TOKEN === "dev-output" ? "Default — change it" : "Custom",
      state: OUTPUT_TOKEN === "dev-output" ? "warning" : "on",
    },
    {
      label: "Log level",
      value: LOG_LEVEL,
      state: "info",
    },
  );
  return list;
}

export function getSystemInfo(): SystemInfo {
  const bunVersion = (process.versions as { bun?: string }).bun;
  return {
    version: readVersion(),
    build: buildInfo(),
    runtime: {
      name: bunVersion ? "Bun" : "Node.js",
      version: bunVersion ?? process.versions.node,
      platform: process.platform,
      arch: process.arch,
      os: osName(),
      method: runningMethod(),
      container: Boolean(detectContainer()),
      packageType: packageType(),
    },
    ports: {
      control: PORT,
      display: DISPLAY_PORT,
    },
    options: options(),
    obs: obsConnection(),
  };
}
