import {
  DEFAULT_DISPLAY_OUTPUTS,
  DEFAULT_VIDEO_SETTINGS,
  displayOutputSchema,
} from "@sm/shared";
import type {
  DisplayOutput,
  DisplayOutputEntry,
  DisplayOutputScope,
} from "@sm/shared";
import { db } from "./db.js";

const SEEDED_KEY = "display_outputs_seeded";
const FULL_IMAGE_FILL_KEY = "display_outputs_full_image_fill_v1";
const STAGE_PREVIEWS_KEY = "display_outputs_stage_previews_v1";
const BACKING_TRACK_AUDIO_KEY = "display_outputs_backing_track_audio_v1";

interface OutputRow {
  id: string;
  label: string;
  template: string;
  scope: DisplayOutputScope;
  sort_order: number;
  config_json: string;
  created_at: string;
  updated_at: string;
}

function rowToEntry(row: OutputRow): DisplayOutputEntry {
  const raw = JSON.parse(row.config_json) as Record<string, unknown>;
  if (!raw.video) {
    raw.video = {
      ...DEFAULT_VIDEO_SETTINGS,
      audio: raw.id === "lowerthird" || raw.template === "main",
      backingTrackAudio: raw.id === "full" && raw.template === "full",
    };
  }
  const parsed = displayOutputSchema.parse(raw);
  return {
    ...parsed,
    id: row.id,
    label: row.label,
    template: row.template as DisplayOutput["template"],
    scope: row.scope,
  };
}

function normaliseOutput(output: DisplayOutput): DisplayOutput {
  return {
    ...output,
    id: output.id.trim().toLowerCase(),
    aliases: [...new Set(output.aliases.map((alias) => alias.trim().toLowerCase()).filter(Boolean))],
  };
}

function upgradeFullImageFill(output: DisplayOutput): DisplayOutput {
  if (
    output.id === "full" &&
    output.template === "full" &&
    output.image.maxHeightPercent === 78
  ) {
    return {
      ...output,
      image: { ...output.image, maxHeightPercent: 100 },
    };
  }
  return output;
}

function markerFor(key: string): string | undefined {
  return (
    db.prepare("SELECT value FROM app_settings WHERE key = ?").get(key) as
      | { value: string }
      | undefined
  )?.value;
}

function setMarkerFor(key: string): void {
  db.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, '1', ?)
     ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = excluded.updated_at`,
  ).run(key, new Date().toISOString());
}

function allRows(): OutputRow[] {
  return db
    .prepare(
      `SELECT id, label, template, scope, sort_order, config_json, created_at, updated_at
       FROM display_outputs
       ORDER BY CASE scope WHEN 'shared' THEN 0 ELSE 1 END, sort_order ASC, label COLLATE NOCASE ASC`,
    )
    .all() as OutputRow[];
}

function marker(): string | undefined {
  const row = db.prepare("SELECT value FROM app_settings WHERE key = ?").get(SEEDED_KEY) as
    | { value: string }
    | undefined;
  return row?.value;
}

function setMarker(): void {
  db.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, '1', ?)
     ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = excluded.updated_at`,
  ).run(SEEDED_KEY, new Date().toISOString());
}

function writeOutput(output: DisplayOutput, scope: DisplayOutputScope, sortOrder: number): void {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO display_outputs
       (id, label, template, scope, sort_order, config_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    output.id,
    output.label,
    output.template,
    scope,
    sortOrder,
    JSON.stringify(output),
    now,
    now,
  );
}

function ensureSeeded(): void {
  if (marker()) return;
  const count = (db.prepare("SELECT COUNT(*) AS count FROM display_outputs").get() as {
    count: number;
  }).count;
  if (count > 0) {
    setMarker();
    return;
  }
  const insert = db.prepare(
    `INSERT INTO display_outputs
       (id, label, template, scope, sort_order, config_json, created_at, updated_at)
     VALUES (?, ?, ?, 'shared', ?, ?, ?, ?)`,
  );
  const now = new Date().toISOString();
  const seed = db.transaction(() => {
    DEFAULT_DISPLAY_OUTPUTS.forEach((output, index) => {
      insert.run(output.id, output.label, output.template, index, JSON.stringify(output), now, now);
    });
    setMarker();
  });
  seed();
}

ensureSeeded();

function migrateFullImageFill(): void {
  if (markerFor(FULL_IMAGE_FILL_KEY)) return;
  const row = db
    .prepare(
      `SELECT id, label, template, scope, sort_order, config_json, created_at, updated_at
       FROM display_outputs WHERE id = 'full'`,
    )
    .get() as OutputRow | undefined;
  if (row) {
    const existing = rowToEntry(row);
    const { scope: _scope, ...output } = existing;
    const upgraded = upgradeFullImageFill(output);
    if (upgraded.image.maxHeightPercent !== output.image.maxHeightPercent) {
      db.prepare(
        "UPDATE display_outputs SET config_json = ?, updated_at = ? WHERE id = 'full'",
      ).run(JSON.stringify(upgraded), new Date().toISOString());
    }
  }
  setMarkerFor(FULL_IMAGE_FILL_KEY);
}

migrateFullImageFill();

/**
 * Stage and Chords are the natural places to show a queued preview. Enable
 * previews for existing installations once; operators can still turn them off.
 */
function migrateStagePreviews(): void {
  if (markerFor(STAGE_PREVIEWS_KEY)) return;
  const update = db.prepare(
    "UPDATE display_outputs SET config_json = ?, updated_at = ? WHERE id = ?",
  );
  const now = new Date().toISOString();
  for (const id of ["stage", "chords"]) {
    const row = db
      .prepare("SELECT id, label, template, scope, sort_order, config_json, created_at, updated_at FROM display_outputs WHERE id = ?")
      .get(id) as OutputRow | undefined;
    if (!row) continue;
    const existing = rowToEntry(row);
    if (existing.stagePreviews) continue;
    const { scope: _scope, ...output } = existing;
    update.run(JSON.stringify({ ...output, stagePreviews: true }), now, id);
  }
  setMarkerFor(STAGE_PREVIEWS_KEY);
}

migrateStagePreviews();

/**
 * Backing-track audio is muted by default everywhere except the built-in
 * Full screen output. Existing Full screen outputs did not have the setting,
 * so enable it once while leaving everything else muted.
 */
function migrateBackingTrackAudio(): void {
  if (markerFor(BACKING_TRACK_AUDIO_KEY)) return;
  const update = db.prepare(
    "UPDATE display_outputs SET config_json = ?, updated_at = ? WHERE id = ?",
  );
  const now = new Date().toISOString();
  for (const row of allRows()) {
    if (row.id !== "full" || row.template !== "full") continue;
    let raw: Record<string, unknown>;
    try {
      const parsed = JSON.parse(row.config_json) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      raw = parsed as Record<string, unknown>;
    } catch {
      continue;
    }
    const rawVideo = raw.video;
    if (!rawVideo || typeof rawVideo !== "object" || Array.isArray(rawVideo)) continue;
    if ("backingTrackAudio" in rawVideo) continue;
    const existing = rowToEntry(row);
    const { scope: _scope, ...output } = existing;
    update.run(
      JSON.stringify({
        ...output,
        video: { ...output.video, backingTrackAudio: true },
      }),
      now,
      row.id,
    );
  }
  setMarkerFor(BACKING_TRACK_AUDIO_KEY);
}

migrateBackingTrackAudio();

function designSettings(output: DisplayOutput) {
  return {
    layout: output.layout,
    panel: output.panel,
    text: output.text,
    content: output.content,
    image: output.image,
  };
}

/**
 * New outputs are created from the full-screen default and then given a
 * template. Adopt that template's layout and page defaults when the design is
 * still the untouched full-screen one, so a Stage or Chords output falls back
 * to the named template view instead of a single full-screen page.
 */
export function applyTemplateDefaultsToFileOutputs(): void {
  const full = DEFAULT_DISPLAY_OUTPUTS.find((output) => output.id === "full");
  if (!full) return;
  const fullDesign = JSON.stringify(designSettings(full));
  const update = db.prepare(
    "UPDATE display_outputs SET config_json = ?, updated_at = ? WHERE id = ?",
  );
  const now = new Date().toISOString();
  for (const row of allRows()) {
    const existing = rowToEntry(row);
    if (!existing.files.enabled) continue;
    if (existing.template !== "stage" && existing.template !== "chords") continue;
    if (JSON.stringify(designSettings(existing)) !== fullDesign) continue;
    const defaults = DEFAULT_DISPLAY_OUTPUTS.find(
      (output) => output.template === existing.template,
    );
    if (!defaults) continue;
    const { scope: _scope, ...output } = existing;
    update.run(
      JSON.stringify({
        ...output,
        layout: defaults.layout,
        panel: defaults.panel,
        text: defaults.text,
        content: defaults.content,
        image: defaults.image,
      }),
      now,
      row.id,
    );
  }
}

applyTemplateDefaultsToFileOutputs();

function conflict(
  output: DisplayOutput,
  rows: OutputRow[],
  ignoreId?: string,
): string | null {
  const used = new Set<string>();
  for (const row of rows) {
    if (row.id === ignoreId) continue;
    const existing = rowToEntry(row);
    used.add(existing.id);
    for (const alias of existing.aliases) used.add(alias);
  }
  for (const token of [output.id, ...output.aliases]) {
    if (used.has(token)) return token;
  }
  return null;
}

export function listDisplayOutputs(): DisplayOutputEntry[] {
  return allRows().map(rowToEntry);
}

export function sharedDisplayOutputs(): DisplayOutput[] {
  return allRows()
    .filter((row) => row.scope === "shared")
    .map((row) => {
      const { scope: _scope, ...output } = rowToEntry(row);
      return output;
    });
}

export function displayOutputsMap(): Record<string, DisplayOutput> {
  return Object.fromEntries(
    listDisplayOutputs()
      .filter((output) => output.enabled)
      .map((output) => [output.id, output]),
  );
}

export function resolveDisplayOutput(token: string): DisplayOutputEntry | null {
  const key = token.trim().toLowerCase();
  if (!key) return null;
  return (
    listDisplayOutputs().find(
      (output) => output.enabled && (output.id === key || output.aliases.includes(key)),
    ) ?? null
  );
}

export function createDisplayOutput(
  input: DisplayOutput,
  scope: DisplayOutputScope,
): DisplayOutputEntry {
  const output = normaliseOutput(displayOutputSchema.parse(input));
  const rows = allRows();
  const duplicate = conflict(output, rows);
  if (duplicate) throw new Error(`Output ID or alias already in use: ${duplicate}`);
  const sortOrder =
    (db.prepare("SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM display_outputs").get() as {
      next: number;
    }).next;
  writeOutput(output, scope, sortOrder);
  return rowToEntry(
    db.prepare(
      `SELECT id, label, template, scope, sort_order, config_json, created_at, updated_at
       FROM display_outputs WHERE id = ?`,
    ).get(output.id) as OutputRow,
  );
}

export function updateDisplayOutput(id: string, input: DisplayOutput): DisplayOutputEntry {
  const existing = allRows().find((row) => row.id === id);
  if (!existing) throw new Error("Output not found");
  const output = normaliseOutput(displayOutputSchema.parse({ ...input, id }));
  const duplicate = conflict(output, allRows(), id);
  if (duplicate) throw new Error(`Output ID or alias already in use: ${duplicate}`);
  db.prepare(
    `UPDATE display_outputs
     SET label = ?, template = ?, config_json = ?, updated_at = ?
     WHERE id = ?`,
  ).run(output.label, output.template, JSON.stringify(output), new Date().toISOString(), id);
  return rowToEntry(
    db.prepare(
      `SELECT id, label, template, scope, sort_order, config_json, created_at, updated_at
       FROM display_outputs WHERE id = ?`,
    ).get(id) as OutputRow,
  );
}

export function deleteDisplayOutput(id: string): boolean {
  return db.prepare("DELETE FROM display_outputs WHERE id = ?").run(id).changes > 0;
}

export function replaceSharedDisplayOutputs(outputs: DisplayOutput[]): void {
  const parsed = outputs.map((output) =>
    upgradeFullImageFill(normaliseOutput(displayOutputSchema.parse(output))),
  );
  const ids = new Set<string>();
  for (const output of parsed) {
    if (ids.has(output.id)) throw new Error(`Duplicate shared output ID: ${output.id}`);
    ids.add(output.id);
  }
  const aliases = new Set<string>();
  for (const output of parsed) {
    for (const alias of output.aliases) {
      if (ids.has(alias) || aliases.has(alias)) {
        throw new Error(`Duplicate shared output alias: ${alias}`);
      }
      aliases.add(alias);
    }
  }
  const localTokens = new Set<string>();
  for (const row of allRows()) {
    if (row.scope !== "local") continue;
    const output = rowToEntry(row);
    localTokens.add(output.id);
    for (const alias of output.aliases) localTokens.add(alias);
  }
  for (const output of parsed) {
    for (const token of [output.id, ...output.aliases]) {
      if (localTokens.has(token)) {
        throw new Error(`Shared output conflicts with a local output: ${token}`);
      }
    }
  }
  const remove = db.prepare("DELETE FROM display_outputs WHERE scope = 'shared'");
  const insert = db.prepare(
    `INSERT INTO display_outputs
       (id, label, template, scope, sort_order, config_json, created_at, updated_at)
     VALUES (?, ?, ?, 'shared', ?, ?, ?, ?)`,
  );
  const now = new Date().toISOString();
  const apply = db.transaction(() => {
    remove.run();
    parsed.forEach((output, index) => {
      insert.run(output.id, output.label, output.template, index, JSON.stringify(output), now, now);
    });
    setMarker();
  });
  apply();
}
