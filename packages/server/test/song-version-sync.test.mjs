import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("set-list export carries song versions and pins", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-version-sync-"));
  const emptyEnv = path.join(dir, "empty.env");
  const emptyConfig = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(emptyConfig, "{}\n");

  const script = `
    const base = process.env.SM_MODULE_BASE;
    const { db } = await import(base + "db.js");
    const { ensureSongVersion } = await import(base + "song-versions.js");
    const { exportSetlistBuffer, importSetlistFile } = await import(base + "setlist-transfer.js");
    const { live } = await import(base + "live.js");

    const now = new Date().toISOString();
    db.prepare(
      "INSERT INTO songs (id, title, lyrics, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    ).run("sync-song", "Sync song", "rehearsed line", now, now);
    const v1 = ensureSongVersion("sync-song", "editor");
    db.prepare("UPDATE songs SET lyrics = ?, updated_at = ? WHERE id = ?").run(
      "newer line",
      new Date().toISOString(),
      "sync-song",
    );
    const v2 = ensureSongVersion("sync-song", "editor");

    db.prepare(
      "INSERT INTO setlists (id, name, service_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    ).run("sync-set", "Sync set", "2026-12-07", now, now);
    db.prepare(
      "INSERT INTO setlist_items (id, setlist_id, position, kind, song_id, title, max_lines, verse_order, song_version_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run("sync-item", "sync-set", 0, "song", "sync-song", "Sync song", 4, null, v1.id);

    const exported = exportSetlistBuffer("sync-set", false);
    const manifest = JSON.parse(exported.buffer.toString("utf8"));
    const exportedItem = manifest.items[0];
    const exportedSong = exportedItem.song;

    db.prepare("DELETE FROM setlist_items WHERE setlist_id = ?").run("sync-set");
    db.prepare("DELETE FROM setlists WHERE id = ?").run("sync-set");
    db.prepare("DELETE FROM songs WHERE id = ?").run("sync-song");

    importSetlistFile(exported.buffer, exported.filename, null);
    const importedSong = db
      .prepare("SELECT id, head_version_id, lyrics FROM songs WHERE title = ?")
      .get("Sync song");
    const importedItem = db
      .prepare("SELECT song_version_id FROM setlist_items ORDER BY rowid DESC LIMIT 1")
      .get();
    const importedSet = db
      .prepare("SELECT id FROM setlists WHERE name = ?")
      .get("Sync set");
    const started = live.start(importedSet.id, "live");

    console.log(JSON.stringify({
      v1: v1 && v1.id,
      v2: v2 && v2.id,
      exportedPin: exportedItem.songVersionId === v1.id,
      exportedVersions: exportedSong.versions.length,
      exportedHead: exportedSong.headVersionId === v2.id,
      importedHead: importedSong.head_version_id,
      importedPin: importedItem.song_version_id,
      importedLyrics: importedSong.lyrics,
      pages: JSON.stringify(started.pages),
    }));
  `;

  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      SM_ENV_FILE: emptyEnv,
      SM_CONFIG_FILE: emptyConfig,
      SM_DATA_DIR: dir,
      SM_GIT_ENABLED: "false",
      SM_MODULE_BASE: moduleBase,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);

  assert.equal(data.exportedPin, true);
  assert.equal(data.exportedVersions, 2);
  assert.equal(data.exportedHead, true);
  assert.equal(data.importedHead, data.v2);
  assert.equal(data.importedPin, data.v1);
  assert.equal(data.importedLyrics.includes("newer line"), true);
  assert.equal(data.pages.includes("rehearsed line"), true);
  assert.equal(data.pages.includes("newer line"), false);
});
