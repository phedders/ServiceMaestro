import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import Database from "./sqlite.js";
import { ADMIN_PASSWORD, ASSETS_DIR, DATA_DIR } from "./config.js";
import { hashPassword } from "./password.js";
import {
  formatVerseOrder,
  parseVerseOrder,
  simplifySongPageIds,
} from "@sm/shared";

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(ASSETS_DIR, { recursive: true });

export const db = new Database(path.join(DATA_DIR, "app.sqlite"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'operator',
    permissions_json TEXT,
    read_permissions_json TEXT,
    song_approval INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS musicians_login_tokens (
    id TEXT PRIMARY KEY,
    token TEXT NOT NULL UNIQUE,
    label TEXT,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    base_url TEXT,
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT,
    last_used_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_musicians_login_tokens_created
    ON musicians_login_tokens(created_at DESC);

  CREATE TABLE IF NOT EXISTS passkeys (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    credential_id TEXT NOT NULL UNIQUE,
    public_key BLOB NOT NULL,
    counter INTEGER NOT NULL DEFAULT 0,
    transports TEXT,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_used_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_passkeys_user ON passkeys(user_id);

  CREATE TABLE IF NOT EXISTS site_credentials (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    username TEXT,
    secret_encrypted TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, provider)
  );

  CREATE TABLE IF NOT EXISTS activity_log (
    id TEXT PRIMARY KEY,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    username TEXT NOT NULL,
    action TEXT NOT NULL,
    module TEXT,
    method TEXT,
    path TEXT,
    status INTEGER,
    detail TEXT,
    ip TEXT,
    user_agent TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_activity_created ON activity_log(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_activity_user ON activity_log(user_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS songs (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    author TEXT,
    copyright TEXT,
    ccli TEXT,
    key TEXT,
    lyrics TEXT NOT NULL,
    verse_order TEXT,
    priority INTEGER NOT NULL DEFAULT 0,
    different_from_ids TEXT NOT NULL DEFAULT '[]',
    source TEXT NOT NULL DEFAULT 'manual',
    source_ref TEXT,
    source_format TEXT,
    source_path TEXT,
    songselect_info TEXT,
    external_links_json TEXT,
    backing_track_path TEXT,
    backing_track_enabled INTEGER NOT NULL DEFAULT 0,
    backing_track_video_mode TEXT NOT NULL DEFAULT 'boxed',
    backing_track_start_seconds REAL,
    backing_track_end_seconds REAL,
    approved_by TEXT,
    approved_at TEXT,
    archived_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS song_alternative_links (
    song_id TEXT NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
    alternative_id TEXT NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (song_id, alternative_id),
    CHECK (song_id <> alternative_id)
  );
  CREATE INDEX IF NOT EXISTS idx_song_alternative_links_alt
    ON song_alternative_links(alternative_id);

  CREATE TABLE IF NOT EXISTS setlists (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    service_date TEXT NOT NULL,
    service_time TEXT,
    notes TEXT,
    external_links_json TEXT,
    background_id TEXT,
    stinger_id TEXT,
    archived_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS setlist_items (
    id TEXT PRIMARY KEY,
    setlist_id TEXT NOT NULL REFERENCES setlists(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    kind TEXT NOT NULL,
    song_id TEXT REFERENCES songs(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    content TEXT,
    content_source TEXT NOT NULL DEFAULT 'text',
    background_id TEXT,
    stinger_id TEXT,
    stinger_overrides_json TEXT,
    key_override TEXT,
    transpose INTEGER NOT NULL DEFAULT 0,
    max_lines INTEGER NOT NULL DEFAULT 4,
    max_lines_override INTEGER,
    verse_order TEXT,
    external_links_override_json TEXT,
    backing_track_path TEXT,
    backing_track_enabled INTEGER NOT NULL DEFAULT 0,
    backing_track_video_mode TEXT NOT NULL DEFAULT 'boxed',
    backing_track_start_seconds REAL,
    backing_track_end_seconds REAL,
    backing_track_override INTEGER NOT NULL DEFAULT 0,
    bible_reference_json TEXT,
    cached_pages_json TEXT,
    notes TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_setlist_items_setlist ON setlist_items(setlist_id, position);

  CREATE TABLE IF NOT EXISTS setlist_revisions (
    id TEXT PRIMARY KEY,
    setlist_id TEXT NOT NULL REFERENCES setlists(id) ON DELETE CASCADE,
    revision_no INTEGER NOT NULL,
    snapshot_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    created_by TEXT,
    UNIQUE(setlist_id, revision_no)
  );
  CREATE INDEX IF NOT EXISTS idx_setlist_revisions_setlist ON setlist_revisions(setlist_id, revision_no);

  CREATE TABLE IF NOT EXISTS service_sessions (
    id TEXT PRIMARY KEY,
    setlist_id TEXT,
    revision_id TEXT,
    setlist_name TEXT NOT NULL,
    snapshot_json TEXT NOT NULL,
    pending_json TEXT,
    status TEXT NOT NULL,
    started_at TEXT NOT NULL,
    ended_at TEXT
  );

  CREATE TABLE IF NOT EXISTS live_state (
    session_id TEXT PRIMARY KEY REFERENCES service_sessions(id) ON DELETE CASCADE,
    state_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS dashboard_layouts (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    layout_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS display_config (
    id TEXT PRIMARY KEY,
    font_family TEXT NOT NULL,
    text_color TEXT NOT NULL,
    text_scale REAL NOT NULL,
    font_size_unit TEXT NOT NULL DEFAULT 'responsive',
    background_json TEXT NOT NULL DEFAULT '{"type":"none"}',
    background_opacity REAL NOT NULL DEFAULT 1,
    keep_background_on_blank INTEGER NOT NULL DEFAULT 0,
    max_lines INTEGER NOT NULL,
    max_words INTEGER NOT NULL DEFAULT 90,
    smart_page_splits INTEGER NOT NULL DEFAULT 1,
    smart_wrap_min_words INTEGER NOT NULL DEFAULT 15,
    smart_wrap_modules TEXT NOT NULL DEFAULT '["songs","text","bible"]',
    lower_third_image_max_height_percent REAL NOT NULL DEFAULT 30,
    lower_third_image_padding INTEGER NOT NULL DEFAULT 48,
    lower_third_font_family TEXT,
    lower_third_text_scale REAL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS display_outputs (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    template TEXT NOT NULL,
    scope TEXT NOT NULL CHECK(scope IN ('shared', 'local')),
    sort_order INTEGER NOT NULL DEFAULT 0,
    config_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_display_outputs_scope
    ON display_outputs(scope, sort_order);

  CREATE TABLE IF NOT EXISTS fonts (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    family TEXT NOT NULL,
    source_url TEXT,
    css_path TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS user_preferences (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, key)
  );

  CREATE TABLE IF NOT EXISTS songselect_watch_files (
    path TEXT PRIMARY KEY,
    sha256 TEXT NOT NULL,
    status TEXT NOT NULL,
    song_id TEXT,
    message TEXT,
    processed_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_songselect_watch_processed
    ON songselect_watch_files(processed_at DESC);

  CREATE TABLE IF NOT EXISTS backgrounds (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    preset TEXT,
    image_path TEXT,
    use_global_colors INTEGER NOT NULL DEFAULT 0,
    colors_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS stingers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    preset TEXT,
    image_path TEXT,
    duration_ms INTEGER NOT NULL DEFAULT 1200,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tarp_themes (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    background_json TEXT NOT NULL,
    font_family TEXT NOT NULL,
    text_color TEXT NOT NULL,
    accent_color TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tarp_presentations (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    aspect TEXT NOT NULL DEFAULT '16:9',
    theme_id TEXT REFERENCES tarp_themes(id) ON DELETE SET NULL,
    archived_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tarp_pages (
    id TEXT PRIMARY KEY,
    presentation_id TEXT NOT NULL REFERENCES tarp_presentations(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    name TEXT NOT NULL,
    theme_id TEXT REFERENCES tarp_themes(id) ON DELETE SET NULL,
    start_from_previous INTEGER NOT NULL DEFAULT 0,
    transition_json TEXT,
    normal_json TEXT NOT NULL,
    lowerthird_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_tarp_pages_presentation ON tarp_pages(presentation_id, position);

  CREATE TABLE IF NOT EXISTS song_verse_orders (
    id TEXT PRIMARY KEY,
    song_id TEXT NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    order_text TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(song_id, name)
  );
  CREATE INDEX IF NOT EXISTS idx_song_verse_orders_song ON song_verse_orders(song_id);

  CREATE TABLE IF NOT EXISTS song_assets (
    id TEXT PRIMARY KEY,
    song_id TEXT NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    key TEXT,
    format TEXT NOT NULL,
    mime TEXT NOT NULL,
    path TEXT NOT NULL,
    bytes INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    pages INTEGER,
    source TEXT,
    created_at TEXT NOT NULL,
    created_by TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_song_assets_song ON song_assets(song_id);
`);

function ensureColumn(table: string, column: string, definition: string): void {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!rows.some((row) => row.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

ensureColumn("users", "permissions_json", "TEXT");
ensureColumn("users", "read_permissions_json", "TEXT");
ensureColumn("users", "mixer_maestro_json", "TEXT");
ensureColumn("users", "song_approval", "INTEGER NOT NULL DEFAULT 0");
ensureColumn("users", "must_change_password", "INTEGER NOT NULL DEFAULT 0");
ensureColumn("songs", "versions_json", "TEXT");
ensureColumn("songs", "head_version_id", "TEXT");
ensureColumn("setlist_items", "song_version_id", "TEXT");
ensureColumn("songs", "priority", "INTEGER NOT NULL DEFAULT 0");
ensureColumn("songs", "different_from_ids", "TEXT NOT NULL DEFAULT '[]'");
ensureColumn("songs", "source", "TEXT NOT NULL DEFAULT 'manual'");
ensureColumn("songs", "source_ref", "TEXT");
ensureColumn("songs", "source_format", "TEXT");
ensureColumn("songs", "source_path", "TEXT");
ensureColumn("songs", "songselect_info", "TEXT");
ensureColumn("songs", "external_links_json", "TEXT");
ensureColumn("songs", "backing_track_path", "TEXT");
ensureColumn("songs", "backing_track_enabled", "INTEGER NOT NULL DEFAULT 0");
ensureColumn("songs", "backing_track_video_mode", "TEXT NOT NULL DEFAULT 'boxed'");
ensureColumn("songs", "backing_track_start_seconds", "REAL");
ensureColumn("songs", "backing_track_end_seconds", "REAL");
ensureColumn("songs", "approved_by", "TEXT");
ensureColumn("songs", "approved_at", "TEXT");
ensureColumn("songs", "verse_order", "TEXT");
ensureColumn("songs", "alternate_titles", "TEXT");
ensureColumn("songs", "lyrics_markdown", "INTEGER NOT NULL DEFAULT 0");
ensureColumn("songs", "archived_at", "TEXT");
ensureColumn("songs", "page_overrides_json", "TEXT");
ensureColumn("setlist_items", "verse_order", "TEXT");
ensureColumn("setlist_items", "external_links_override_json", "TEXT");
ensureColumn("setlist_items", "backing_track_path", "TEXT");
ensureColumn("setlist_items", "backing_track_enabled", "INTEGER NOT NULL DEFAULT 0");
ensureColumn("setlist_items", "backing_track_video_mode", "TEXT NOT NULL DEFAULT 'boxed'");
ensureColumn("setlist_items", "backing_track_start_seconds", "REAL");
ensureColumn("setlist_items", "backing_track_end_seconds", "REAL");
ensureColumn("setlist_items", "backing_track_override", "INTEGER NOT NULL DEFAULT 0");
db.prepare(
  `UPDATE setlist_items SET backing_track_override = 1
   WHERE backing_track_override = 0
     AND (backing_track_path IS NOT NULL
       OR backing_track_enabled <> 0
       OR backing_track_start_seconds IS NOT NULL
       OR backing_track_end_seconds IS NOT NULL)`,
).run();
ensureColumn("setlist_items", "bible_reference_json", "TEXT");
ensureColumn("setlist_items", "cached_pages_json", "TEXT");
ensureColumn("musicians_login_tokens", "base_url", "TEXT");
ensureColumn("setlist_items", "page_overrides_json", "TEXT");
ensureColumn("setlist_items", "text_format", "TEXT");
ensureColumn("setlist_items", "text_align", "TEXT");
ensureColumn("setlist_items", "image_fit", "TEXT");
ensureColumn("setlist_items", "rotation", "REAL NOT NULL DEFAULT 0");
ensureColumn("setlist_items", "content_source", "TEXT NOT NULL DEFAULT 'text'");
ensureColumn("setlist_items", "background_id", "TEXT");
ensureColumn("setlist_items", "stinger_id", "TEXT");
ensureColumn("setlist_items", "stinger_overrides_json", "TEXT");
ensureColumn("setlist_items", "max_lines_override", "INTEGER");
ensureColumn("setlist_items", "page_splits_json", "TEXT");
db.prepare(
  "UPDATE setlist_items SET max_lines_override = max_lines WHERE max_lines_override IS NULL AND max_lines <> 4",
).run();
ensureColumn("setlists", "external_links_json", "TEXT");
ensureColumn("setlists", "background_id", "TEXT");
ensureColumn("setlists", "stinger_id", "TEXT");
ensureColumn("setlists", "archived_at", "TEXT");
ensureColumn("setlists", "churchsuite_plan_id", "INTEGER");
ensureColumn("setlists", "source", "TEXT NOT NULL DEFAULT 'manual'");
ensureColumn("setlists", "churchsuite_sync", "INTEGER NOT NULL DEFAULT 0");
db.prepare(
  `UPDATE setlists
   SET source = 'churchsuite', churchsuite_sync = 1
   WHERE source = 'manual'
     AND (churchsuite_plan_id IS NOT NULL
          OR notes LIKE 'Imported from ChurchSuite plan %')`,
).run();
ensureColumn("setlist_items", "churchsuite_item_id", "INTEGER");
ensureColumn("setlist_items", "churchsuite_snapshot", "TEXT");
ensureColumn("tarp_presentations", "archived_at", "TEXT");
ensureColumn("service_sessions", "revision_id", "TEXT");
ensureColumn("service_sessions", "pending_json", "TEXT");
ensureColumn("display_config", "font_size_unit", "TEXT NOT NULL DEFAULT 'responsive'");
ensureColumn("display_config", "background_json", "TEXT NOT NULL DEFAULT '{\"type\":\"none\"}'");
ensureColumn("display_config", "background_opacity", "REAL NOT NULL DEFAULT 1");
ensureColumn("display_config", "keep_background_on_blank", "INTEGER NOT NULL DEFAULT 0");
ensureColumn("display_config", "max_words", "INTEGER NOT NULL DEFAULT 90");

// Normalise existing verse orders to the semicolon format. Parsing also accepts
// the older whitespace-separated compact IDs, so this migration is lossless.
for (const table of ["songs", "setlist_items"]) {
  const rows = db
    .prepare(
      `SELECT id, verse_order FROM ${table}
       WHERE verse_order IS NOT NULL AND trim(verse_order) <> ''`,
    )
    .all() as Array<{ id: string; verse_order: string }>;
  if (!rows.length) continue;
  const update = db.prepare(`UPDATE ${table} SET verse_order = ? WHERE id = ?`);
  db.transaction(() => {
    for (const row of rows) {
      const next = formatVerseOrder(parseVerseOrder(row.verse_order));
      if (next && next !== row.verse_order) update.run(next, row.id);
    }
  })();
}

// Older OpenLP imports created full page labels such as [Verse 1] while the
// verse order used V1/C1. Compact those labels once so existing libraries use
// the same v1/c1 tokens as the current importer.
const legacyOpenLpSongs = db
  .prepare(
    `SELECT id, lyrics, verse_order FROM songs
      WHERE source = 'openlp' AND lyrics LIKE '%[%'`,
  )
  .all() as Array<{ id: string; lyrics: string; verse_order: string | null }>;
if (legacyOpenLpSongs.length) {
  const updateOpenLp = db.prepare(
    "UPDATE songs SET lyrics = ?, verse_order = ?, updated_at = ? WHERE id = ?",
  );
  const migratedAt = new Date().toISOString();
  db.transaction(() => {
    for (const song of legacyOpenLpSongs) {
      const simplified = simplifySongPageIds(song.lyrics, song.verse_order);
      if (
        simplified.lyrics !== song.lyrics ||
        simplified.verseOrder !== song.verse_order
      ) {
        updateOpenLp.run(
          simplified.lyrics,
          simplified.verseOrder,
          migratedAt,
          song.id,
        );
      }
    }
  })();
}

ensureColumn("display_config", "smart_page_splits", "INTEGER NOT NULL DEFAULT 1");
ensureColumn("display_config", "smart_wrap_min_words", "INTEGER NOT NULL DEFAULT 15");
ensureColumn("display_config", "smart_wrap_modules", "TEXT NOT NULL DEFAULT '[\"songs\",\"text\",\"bible\"]'");
ensureColumn("display_config", "lower_third_image_max_height_percent", "REAL NOT NULL DEFAULT 30");
ensureColumn("display_config", "lower_third_image_padding", "INTEGER NOT NULL DEFAULT 48");
ensureColumn("display_config", "lower_third_font_family", "TEXT");
ensureColumn("display_config", "lower_third_text_scale", "REAL");
ensureColumn("display_config", "themes_json", "TEXT");
db.exec("CREATE INDEX IF NOT EXISTS idx_songs_source_path ON songs(source_path)");
db.exec("CREATE INDEX IF NOT EXISTS idx_songs_source_ref ON songs(source_ref)");

// Existing songs predate the explicit source field. Seed it from the legacy
// source_format once so every song has a provenance value.
const songSourceMarker = db
  .prepare("SELECT value FROM app_settings WHERE key = 'songs_source_v1'")
  .get() as { value: string } | undefined;
if (!songSourceMarker) {
  db.prepare(
    `UPDATE songs
        SET source = CASE
          WHEN source_format IS NOT NULL AND trim(source_format) <> '' THEN trim(source_format)
          ELSE 'manual'
        END
      WHERE source IS NULL OR trim(source) = '' OR source = 'manual'`,
  ).run();
  db.prepare(
    "INSERT INTO app_settings (key, value, updated_at) VALUES ('songs_source_v1', '1', ?) ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = excluded.updated_at",
  ).run(new Date().toISOString());
}
db.exec(
  "CREATE INDEX IF NOT EXISTS idx_setlists_churchsuite_plan ON setlists(churchsuite_plan_id)",
);

db.prepare(
  `INSERT INTO display_config
     (id, font_family, text_color, text_scale, max_lines, max_words, smart_page_splits,
      lower_third_image_max_height_percent, lower_third_image_padding, updated_at)
   VALUES ('default', ?, ?, ?, ?, ?, ?, ?, ?, ?)
   ON CONFLICT(id) DO NOTHING`,
).run(
  '"Clear Sans", "Segoe UI", system-ui, -apple-system, sans-serif',
  "#ffffff",
  1,
  4,
  90,
  1,
  30,
  48,
  new Date().toISOString(),
);

const tarpThemeNow = new Date().toISOString();
const defaultTarpThemes = [
  {
    id: "tarp-midnight",
    name: "Midnight",
    background: { type: "color", color: "#0b1220" },
    fontFamily: '"Clear Sans", "Segoe UI", system-ui, -apple-system, sans-serif',
    textColor: "#ffffff",
    accentColor: "#4cc2ff",
  },
  {
    id: "tarp-paper",
    name: "Paper",
    background: { type: "color", color: "#f4efe7" },
    fontFamily: 'Georgia, "Times New Roman", serif',
    textColor: "#1d1a16",
    accentColor: "#b45309",
  },
  {
    id: "tarp-warm",
    name: "Warm",
    background: { type: "color", color: "#1d1210" },
    fontFamily: '"Trebuchet MS", "Segoe UI", sans-serif',
    textColor: "#fff7ed",
    accentColor: "#fb923c",
  },
];
const seedTarpTheme = db.prepare(
  `INSERT OR IGNORE INTO tarp_themes
   (id, name, background_json, font_family, text_color, accent_color, created_at, updated_at)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
);
for (const theme of defaultTarpThemes) {
  seedTarpTheme.run(
    theme.id,
    theme.name,
    JSON.stringify(theme.background),
    theme.fontFamily,
    theme.textColor,
    theme.accentColor,
    tarpThemeNow,
    tarpThemeNow,
  );
}

db.prepare(
  `INSERT INTO app_settings (key, value, updated_at) VALUES ('page_navigation', 'stop', ?)
   ON CONFLICT(key) DO NOTHING`,
).run(new Date().toISOString());

const admin = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get() as
  | { id: string }
  | undefined;

if (!admin) {
  const now = new Date().toISOString();
  db.prepare(
    "INSERT INTO users (id, username, password_hash, role, created_at) VALUES (?, ?, ?, 'admin', ?)",
  ).run(randomUUID(), "admin", hashPassword(ADMIN_PASSWORD), now);
  // eslint-disable-next-line no-console
  console.warn(
    `[sm] Seeded admin user "admin" with the configured SM_ADMIN_PASSWORD. Change it before use.`,
  );
}
