import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("song versions are immutable and set-list items can pin them", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-song-versions-"));
  const emptyEnv = path.join(dir, "empty.env");
  const emptyConfig = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(emptyConfig, "{}\n");

  const script = `
    const base = process.env.SM_MODULE_BASE;
    const { db } = await import(base + "db.js");
    const {
      ensureSongVersion,
      listSongVersions,
      restoreSongVersion,
    } = await import(base + "song-versions.js");
    const { live } = await import(base + "live.js");

    const now = new Date().toISOString();
    db.prepare(
      "INSERT INTO songs (id, title, lyrics, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    ).run("versioned-song", "Versioned song", "first line", now, now);
    const v1 = ensureSongVersion("versioned-song", "editor");

    db.prepare("UPDATE songs SET lyrics = ?, updated_at = ? WHERE id = ?").run(
      "second line",
      new Date().toISOString(),
      "versioned-song",
    );
    const v2 = ensureSongVersion("versioned-song", "editor");
    const afterEdit = listSongVersions("versioned-song");

    db.prepare(
      "INSERT INTO setlists (id, name, service_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    ).run("versioned-set", "Versioned set", "2026-12-06", now, now);
    db.prepare(
      "INSERT INTO setlist_items (id, setlist_id, position, kind, song_id, title, max_lines, verse_order, song_version_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run("pinned-item", "versioned-set", 0, "song", "versioned-song", "Versioned song", 4, null, v1.id);

    const pinned = live.start("versioned-set", "live");
    db.prepare("UPDATE setlist_items SET song_version_id = NULL WHERE id = ?").run("pinned-item");
    const unpinned = live.start("versioned-set", "live");

    const v3 = restoreSongVersion("versioned-song", v1.id, "editor");
    const afterRestore = listSongVersions("versioned-song");
    const head = db
      .prepare("SELECT head_version_id, lyrics FROM songs WHERE id = ?")
      .get("versioned-song");

    console.log(JSON.stringify({
      v1: v1 && { versionNo: v1.versionNo, lyrics: v1.lyrics },
      v2: v2 && { versionNo: v2.versionNo, lyrics: v2.lyrics },
      afterEdit: afterEdit.map((version) => [version.versionNo, version.lyrics]),
      pinnedContainsFirst: JSON.stringify(pinned.pages).includes("first line"),
      pinnedContainsSecond: JSON.stringify(pinned.pages).includes("second line"),
      unpinnedContainsFirst: JSON.stringify(unpinned.pages).includes("first line"),
      unpinnedContainsSecond: JSON.stringify(unpinned.pages).includes("second line"),
      v3: v3 && { versionNo: v3.versionNo, lyrics: v3.lyrics },
      v3Id: v3?.id ?? null,
      afterRestore: afterRestore.map((version) => [version.versionNo, version.lyrics]),
      head,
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

  assert.deepEqual(data.v1, { versionNo: 1, lyrics: "first line" });
  assert.deepEqual(data.v2, { versionNo: 2, lyrics: "second line" });
  assert.deepEqual(data.afterEdit, [
    [1, "first line"],
    [2, "second line"],
  ]);
  assert.equal(data.pinnedContainsFirst, true);
  assert.equal(data.pinnedContainsSecond, false);
  assert.equal(data.unpinnedContainsFirst, false);
  assert.equal(data.unpinnedContainsSecond, true);
  assert.deepEqual(data.v3, { versionNo: 3, lyrics: "first line" });
  assert.deepEqual(data.afterRestore, [
    [1, "first line"],
    [2, "second line"],
    [3, "first line"],
  ]);
  assert.equal(data.head.lyrics, "first line");
  assert.equal(data.head.head_version_id, data.v3Id);
});
