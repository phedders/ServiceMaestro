import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_LAYOUT_CONFIG,
  LAYOUT_PAGE_IDS,
  layoutConfigSchema,
  type LayoutConfig,
  type LayoutPageId,
  type LayoutSource,
  type LayoutState,
} from "@sm/shared";
import { db } from "./db.js";
import { GIT_REPOS } from "./config.js";

const SETTINGS_KEY = "layout_config";
const SOURCE_KEY = "layout_source";
export const SHARED_LAYOUT_RELATIVE_PATH = path.join("settings", "layout.json");

interface StoredLayout {
  config: LayoutConfig | null;
  source: LayoutSource | null;
}

function rowValue(key: string): string | null {
  const row = db
    .prepare("SELECT value FROM app_settings WHERE key = ?")
    .get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

function writeSetting(key: string, value: string): void {
  db.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(key, value, new Date().toISOString());
}

export function normalizeLayout(config: LayoutConfig): LayoutConfig {
  const seen = new Set<LayoutPageId>();
  const navOrder: LayoutPageId[] = [];
  for (const id of config.navOrder) {
    if (!LAYOUT_PAGE_IDS.includes(id) || seen.has(id)) continue;
    seen.add(id);
    navOrder.push(id);
  }
  for (const id of LAYOUT_PAGE_IDS) {
    if (!seen.has(id)) navOrder.push(id);
  }
  const pages: Record<string, Record<string, number[]>> = {};
  for (const [page, containers] of Object.entries(config.pages ?? {})) {
    if (!page.trim() || !containers || typeof containers !== "object") continue;
    const cleanContainers: Record<string, number[]> = {};
    for (const [container, order] of Object.entries(containers)) {
      if (!Array.isArray(order)) continue;
      const clean = order.filter(
        (value): value is number => Number.isInteger(value) && value >= 0 && value <= 5000,
      );
      if (clean.length) cleanContainers[container] = clean;
    }
    if (Object.keys(cleanContainers).length) pages[page] = cleanContainers;
  }
  return { version: 1, navOrder, pages };
}

function readStored(): StoredLayout {
  const rawConfig = rowValue(SETTINGS_KEY);
  let config: LayoutConfig | null = null;
  if (rawConfig) {
    try {
      const parsed = layoutConfigSchema.safeParse(JSON.parse(rawConfig));
      if (parsed.success) config = normalizeLayout(parsed.data);
    } catch {
      // Ignore malformed local layout.
    }
  }
  const rawSource = rowValue(SOURCE_KEY);
  const source =
    rawSource === "local" || rawSource === "shared" || rawSource === "default"
      ? rawSource
      : null;
  return { config, source };
}

export function sharedLayoutPath(repoPath = GIT_REPOS.setlists.path): string {
  return path.join(repoPath, SHARED_LAYOUT_RELATIVE_PATH);
}

export function readSharedLayout(repoPath = GIT_REPOS.setlists.path): LayoutConfig | null {
  const file = sharedLayoutPath(repoPath);
  if (!fs.existsSync(file)) return null;
  try {
    const parsed = layoutConfigSchema.safeParse(JSON.parse(fs.readFileSync(file, "utf8")));
    return parsed.success ? normalizeLayout(parsed.data) : null;
  } catch {
    return null;
  }
}

export function getLayoutState(): LayoutState {
  const stored = readStored();
  const shared = readSharedLayout();
  if (stored.source === "local" && stored.config) {
    return { config: stored.config, source: "local" };
  }
  if (stored.source === "shared" && shared) {
    return { config: shared, source: "shared" };
  }
  // A new instance follows a shared layout when one has been published.
  if (!stored.source && shared) {
    return { config: shared, source: "shared" };
  }
  if (stored.config) {
    return { config: stored.config, source: stored.source ?? "local" };
  }
  return { config: DEFAULT_LAYOUT_CONFIG, source: "default" };
}

function persist(config: LayoutConfig, source: LayoutSource): LayoutState {
  const normalized = normalizeLayout(config);
  writeSetting(SETTINGS_KEY, JSON.stringify(normalized));
  writeSetting(SOURCE_KEY, source);
  return { config: normalized, source };
}

export function saveLocalLayout(config: LayoutConfig): LayoutState {
  return persist(config, "local");
}

export function saveSharedLayoutState(config: LayoutConfig): LayoutState {
  return persist(config, "shared");
}
