import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("re-syncing OpenLP merges remote changes without losing local edits", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-openlp-merge-"));
  const emptyEnv = path.join(dir, "empty.env");
  const emptyConfig = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(emptyConfig, "{}\n");
  fs.mkdirSync(path.join(dir, "fonts"));
  fs.mkdirSync(path.join(dir, "images"));

  const script = `
    import fs from "node:fs";
    import path from "node:path";
    import Database from "better-sqlite3";
    const base = process.env.SM_MODULE_BASE;
    const { db } = await import(base + "db.js");
    const { storeOpenLpScan, previewOpenLpScan, applyOpenLpScan } = await import(base + "openlp-db.js");
    const databasePath = path.join(process.env.SM_DATA_DIR, "songs.sqlite");
    const fixture = new Database(databasePath);
    fixture.exec(\`
      CREATE TABLE songs (
        id INTEGER PRIMARY KEY,
        title TEXT NOT NULL,
        alternate_title TEXT,
        lyrics TEXT NOT NULL,
        verse_order TEXT,
        copyright TEXT,
        ccli_number TEXT,
        temporary INTEGER,
        last_modified TEXT
      );
      CREATE TABLE authors (id INTEGER PRIMARY KEY, display_name TEXT NOT NULL);
      CREATE TABLE authors_songs (author_id INTEGER NOT NULL, song_id INTEGER NOT NULL);
    \`);
    const insertSong = fixture.prepare(
      "INSERT INTO songs (id,title,alternate_title,lyrics,verse_order,copyright,ccli_number,temporary,last_modified) VALUES (?,?,?,?,?,?,?,0,?)",
    );
    const lyrics = (v1, c1) =>
      '<song><lyrics><verse label="1" type="v"><![CDATA[' + v1 + ']]></verse>' +
      '<verse label="1" type="c"><![CDATA[' + c1 + ']]></verse></lyrics></song>';
    insertSong.run(
      1,
      "Local Song",
      null,
      lyrics("line one\\nline two\\nline three", "chorus one\\nchorus two"),
      "v1 c1",
      null,
      "123",
      "2026-01-01 10:00:00",
    );
    fixture.prepare("INSERT INTO authors (id, display_name) VALUES (1, 'Author One')").run();
    fixture.prepare("INSERT INTO authors_songs (author_id, song_id) VALUES (1, 1)").run();
    fixture.close();

    const firstScan = storeOpenLpScan(fs.readFileSync(databasePath), "songs.sqlite");
    const firstPreview = previewOpenLpScan(firstScan, "songs.sqlite");
    const firstApply = applyOpenLpScan(firstScan, ["openlp:1"], "OpenLP import");
    const song = db.prepare("SELECT * FROM songs WHERE source_ref = 'openlp:1'").get();

    db.prepare("UPDATE songs SET title = ?, lyrics = ?, updated_at = ? WHERE id = ?").run(
      "Locally Edited",
      "[v1]\\nline one (local)\\nline two\\nline three\\n\\n[c1]\\nchorus one\\nchorus two (local)",
      new Date().toISOString(),
      song.id,
    );

    const sameScan = storeOpenLpScan(fs.readFileSync(databasePath), "songs.sqlite");
    const samePreview = previewOpenLpScan(sameScan, "songs.sqlite");
    const sameApply = applyOpenLpScan(sameScan, ["openlp:1"]);
    const afterSame = db.prepare("SELECT title, lyrics FROM songs WHERE id = ?").get(song.id);

    const fixture2 = new Database(databasePath);
    fixture2
      .prepare("UPDATE songs SET title = ?, lyrics = ?, verse_order = ?, last_modified = ? WHERE id = 1")
      .run(
        "Remote Title",
        '<song><lyrics>' +
          '<verse label="1" type="v"><![CDATA[line one\\nline two\\nline three\\nremote added line]]></verse>' +
          '<verse label="1" type="c"><![CDATA[chorus one\\nchorus two (remote)]]></verse>' +
          '<verse label="2" type="v"><![CDATA[brand new verse]]></verse>' +
          '</lyrics></song>',
        "v1 c1 v2 c1",
        "2026-02-01 10:00:00",
      );
    fixture2.close();

    const changedScan = storeOpenLpScan(fs.readFileSync(databasePath), "songs.sqlite");
    const changedPreview = previewOpenLpScan(changedScan, "songs.sqlite");
    const changedSong = changedPreview.songs.find((entry) => entry.sourceRef === "openlp:1");
    const changedApply = applyOpenLpScan(changedScan, ["openlp:1"]);
    const merged = db
      .prepare("SELECT title, lyrics, verse_order, author FROM songs WHERE id = ?")
      .get(song.id);

    const finalScan = storeOpenLpScan(fs.readFileSync(databasePath), "songs.sqlite");
    const finalPreview = previewOpenLpScan(finalScan, "songs.sqlite");

    console.log(JSON.stringify({
      first: {
        status: firstPreview.songs[0].status,
        imported: firstApply.imported,
        songId: song.id,
      },
      same: {
        status: samePreview.songs[0].status,
        changes: samePreview.songs[0].changes,
        localChanges: samePreview.songs[0].localChanges,
        updated: sameApply.updated,
        skipped: sameApply.skipped,
        title: afterSame.title,
        lyrics: afterSame.lyrics,
      },
      changed: {
        status: changedSong.status,
        changes: changedSong.changes,
        localChanges: changedSong.localChanges,
        updated: changedApply.updated,
        conflicts: changedApply.conflicts,
        merged,
      },
      final: {
        status: finalPreview.songs[0].status,
        changes: finalPreview.songs[0].changes,
      },
    }));
  `;

  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      SM_ENV_FILE: emptyEnv,
      SM_CONFIG_FILE: emptyConfig,
      SM_DATA_DIR: dir,
      SM_FONTS_DIR: path.join(dir, "fonts"),
      SM_IMAGES_DIR: path.join(dir, "images"),
      SM_GIT_ENABLED: "false",
      SM_MODULE_BASE: moduleBase,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);

  assert.equal(data.first.status, "new");
  assert.equal(data.first.imported, 1);

  // No remote change: local edits stay and the scan is not reported as changed.
  assert.equal(data.same.status, "unchanged");
  assert.deepEqual(data.same.changes, []);
  assert.deepEqual(data.same.localChanges.sort(), ["Lyrics", "Title"]);
  assert.equal(data.same.updated, 0);
  assert.equal(data.same.skipped, 1);
  assert.equal(data.same.title, "Locally Edited");
  assert.match(data.same.lyrics, /line one \(local\)/);
  assert.match(data.same.lyrics, /chorus two \(local\)/);

  // Remote changes are merged; local-only and conflicting edits stay local.
  assert.equal(data.changed.status, "changed");
  assert.deepEqual(data.changed.changes.sort(), ["Lyrics", "Title", "Verse order"]);
  assert.deepEqual(data.changed.localChanges.sort(), ["Lyrics", "Title"]);
  assert.equal(data.changed.updated, 1);
  assert.deepEqual(
    data.changed.conflicts.map((entry) => entry.fields),
    [["Title", "Lyrics"]],
  );
  assert.equal(data.changed.merged.title, "Locally Edited");
  assert.equal(data.changed.merged.author, "Author One");
  assert.equal(data.changed.merged.verse_order, "v1; c1; v2; c1");
  assert.match(data.changed.merged.lyrics, /line one \(local\)/);
  assert.match(data.changed.merged.lyrics, /remote added line/);
  assert.match(data.changed.merged.lyrics, /chorus two \(local\)/);
  assert.doesNotMatch(data.changed.merged.lyrics, /chorus two \(remote\)/);
  assert.match(data.changed.merged.lyrics, /\[v2\]\nbrand new verse/);

  // Once merged, the same remote snapshot is no longer reported as changed.
  assert.equal(data.final.status, "unchanged");
  assert.deepEqual(data.final.changes, []);

  fs.rmSync(dir, { recursive: true, force: true });
});
