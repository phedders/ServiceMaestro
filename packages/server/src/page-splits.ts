import {
  PAGE_SPLIT_MODES,
  type PageSplitMode,
  type PageSplitSetting,
  type PageSplitSettings,
} from "@sm/shared";

const MODES = new Set<string>(PAGE_SPLIT_MODES);

/**
 * Parse persisted page split controls. Invalid entries are ignored so a
 * damaged JSON value cannot break pagination or live output.
 */
export function parsePageSplits(
  value: string | null | undefined,
): PageSplitSettings {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const settings: PageSplitSettings = {};
    for (const [key, entry] of Object.entries(parsed as Record<string, unknown>)) {
      if (!/^\d+$/.test(key)) continue;
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const record = entry as Record<string, unknown>;
      const setting: PageSplitSetting = {};
      if (typeof record.mode === "string" && MODES.has(record.mode)) {
        setting.mode = record.mode as PageSplitMode;
      }
      if (record.expanded === true) setting.expanded = true;
      if (setting.mode !== undefined || setting.expanded !== undefined) {
        settings[key] = setting;
      }
    }
    return settings;
  } catch {
    return {};
  }
}

export function pageSplitSettingKey(index: number): string {
  return String(Math.max(0, Math.trunc(index)));
}

export function updatePageSplitSettings(
  settings: PageSplitSettings,
  changes: {
    groupIndex?: number;
    pageIndex?: number;
    mode?: PageSplitMode | null;
    expanded?: boolean;
  },
): PageSplitSettings {
  const next: PageSplitSettings = Object.fromEntries(
    Object.entries(settings).map(([key, value]) => [key, { ...value }]),
  );
  if (changes.groupIndex != null && changes.mode !== undefined) {
    const key = pageSplitSettingKey(changes.groupIndex);
    const entry = { ...(next[key] ?? {}) };
    if (changes.mode === null) delete entry.mode;
    else entry.mode = changes.mode;
    if (entry.mode !== undefined || entry.expanded !== undefined) next[key] = entry;
    else delete next[key];
  }
  if (changes.pageIndex != null && changes.expanded !== undefined) {
    const key = pageSplitSettingKey(changes.pageIndex);
    const entry = { ...(next[key] ?? {}) };
    if (changes.expanded) entry.expanded = true;
    else delete entry.expanded;
    if (entry.mode !== undefined || entry.expanded !== undefined) next[key] = entry;
    else delete next[key];
  }
  return next;
}
