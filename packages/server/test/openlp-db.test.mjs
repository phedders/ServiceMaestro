import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("imports an OpenLP songs.sqlite and updates it without duplicates", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-openlp-"));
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
    import http from "node:http";
    const base = process.env.SM_MODULE_BASE;
    const { db } = await import(base + "db.js");
    const { storeOpenLpScan, previewOpenLpScan, applyOpenLpScan, downloadOpenLpRemote } =
      await import(base + "openlp-db.js");
    const now = new Date().toISOString();
    db.prepare(
      \`INSERT INTO songs
        (id, title, alternate_titles, author, copyright, ccli, key, lyrics, verse_order,
         lyrics_markdown, source, source_ref, source_format, source_path, created_at, updated_at)
       VALUES ('local-legacy', 'Legacy Song', NULL, 'Old Author', NULL, '999', NULL,
         'Old lyrics', NULL, 0, 'manual', NULL, NULL, NULL, ?, ?)\`,
    ).run(now, now);

    const fixture = new Database(path.join(process.env.SM_DATA_DIR, "songs.sqlite"));
    fixture.exec(\`
      CREATE TABLE songs (
        id INTEGER PRIMARY KEY,
        title TEXT NOT NULL,
        alternate_title TEXT,
        lyrics TEXT NOT NULL,
        verse_order TEXT,
        copyright TEXT,
        ccli_number TEXT,
        temporary INTEGER
      );
      CREATE TABLE authors (id INTEGER PRIMARY KEY, display_name TEXT NOT NULL);
      CREATE TABLE authors_songs (author_id INTEGER NOT NULL, song_id INTEGER NOT NULL);
    \`);
    const insertSong = fixture.prepare(
      "INSERT INTO songs (id,title,alternate_title,lyrics,verse_order,copyright,ccli_number,temporary) VALUES (?,?,?,?,?,?,?,0)",
    );
    insertSong.run(
      1,
      "OpenLP One",
      "First alternate",
      '<song><lyrics><verse label="1" type="v"><![CDATA[First verse line one\\\\nFirst verse line two]]></verse><verse label="1" type="c"><![CDATA[Chorus line]]></verse><verse label="2" type="v"><![CDATA[Second verse]]></verse></lyrics></song>',
      "v1 c1 v2 c1",
      "Copyright One",
      "111",
    );
    insertSong.run(
      2,
      "Legacy Song",
      null,
      '<song><lyrics><verse label="1" type="v"><![CDATA[New legacy lyric]]></verse></lyrics></song>',
      "v1",
      "Copyright Two",
      "999",
    );
    insertSong.run(3, "No Lyrics", null, "<song><lyrics></lyrics></song>", null, null, null);
    fixture.prepare("INSERT INTO authors (id, display_name) VALUES (1, 'Author One')").run();
    fixture.prepare("INSERT INTO authors_songs (author_id, song_id) VALUES (1, 1)").run();
    fixture.close();

    const scanId = storeOpenLpScan(
      fs.readFileSync(path.join(process.env.SM_DATA_DIR, "songs.sqlite")),
      "songs.sqlite",
    );
    const first = previewOpenLpScan(scanId, "songs.sqlite");
    const firstByRef = Object.fromEntries(first.songs.map((song) => [song.sourceRef, song]));
    const selected = first.songs
      .filter((song) => song.status !== "unchanged")
      .map((song) => song.sourceRef);
    const apply = applyOpenLpScan(scanId, selected, "OpenLP import");

    const stored = db
      .prepare(
        "SELECT id, title, source, source_ref, lyrics, approved_by, approved_at FROM songs ORDER BY id",
      )
      .all();

    const scanId2 = storeOpenLpScan(
      fs.readFileSync(path.join(process.env.SM_DATA_DIR, "songs.sqlite")),
      "songs.sqlite",
    );
    const second = previewOpenLpScan(scanId2, "songs.sqlite");

    const fixture2 = new Database(path.join(process.env.SM_DATA_DIR, "songs.sqlite"));
    fixture2.prepare("UPDATE songs SET title = 'OpenLP One Updated', lyrics = ? WHERE id = 1").run(
      '<song><lyrics><verse label="1" type="v"><![CDATA[Changed lyric]]></verse></lyrics></song>',
    );
    fixture2.close();
    const scanId3 = storeOpenLpScan(
      fs.readFileSync(path.join(process.env.SM_DATA_DIR, "songs.sqlite")),
      "songs.sqlite",
    );
    const third = previewOpenLpScan(scanId3, "songs.sqlite");
    const thirdChanged = third.songs.find((song) => song.sourceRef === "openlp:1");
    const apply3 = applyOpenLpScan(scanId3, ["openlp:1"]);
    const updated = db
      .prepare(
        "SELECT title, lyrics, approved_by, approved_at FROM songs WHERE source_ref = 'openlp:1'",
      )
      .get();

    const fixtureBytes = fs.readFileSync(path.join(process.env.SM_DATA_DIR, "songs.sqlite"));
    const expectedAuth = "Basic " + Buffer.from("user:pass").toString("base64");
    const server = http.createServer((request, response) => {
      if (request.headers.authorization !== expectedAuth) {
        response.statusCode = 401;
        response.end("unauthorized");
        return;
      }
      response.setHeader("content-type", "application/octet-stream");
      response.setHeader("content-length", fixtureBytes.length);
      response.end(fixtureBytes);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    let downloaded;
    let inlineDownloaded;
    try {
      downloaded = await downloadOpenLpRemote(
        "http://127.0.0.1:" + port + "/songs.sqlite",
        "user",
        "pass",
      );
      inlineDownloaded = await downloadOpenLpRemote(
        "http://user:pass@127.0.0.1:" + port + "/songs.sqlite",
      );
    } finally {
      server.close();
    }
    let noUrlError = "";
    try {
      await downloadOpenLpRemote(null);
    } catch (error) {
      noUrlError = error.message;
    }

    console.log(JSON.stringify({
      downloaded: {
        filename: downloaded.filename,
        bytes: downloaded.buffer.length,
        matches: downloaded.buffer.equals(fixtureBytes),
      },
      inlineDownloaded: {
        bytes: inlineDownloaded.buffer.length,
        matches: inlineDownloaded.buffer.equals(fixtureBytes),
      },
      noUrlError,
      first: {
        total: first.total,
        newCount: first.newCount,
        changedCount: first.changedCount,
        unchangedCount: first.unchangedCount,
        errors: first.errors,
      },
      firstByRef: {
        one: firstByRef["openlp:1"],
        two: firstByRef["openlp:2"],
      },
      apply,
      stored,
      second: {
        newCount: second.newCount,
        changedCount: second.changedCount,
        unchangedCount: second.unchangedCount,
      },
      thirdChanged,
      apply3,
      updated,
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

  assert.equal(data.downloaded.filename, "songs.sqlite");
  assert.ok(data.downloaded.bytes > 0);
  assert.equal(data.downloaded.matches, true);
  assert.equal(data.inlineDownloaded.matches, true);
  assert.match(data.noUrlError, /No OpenLP remote URL/);
  assert.equal(data.first.total, 2);
  assert.equal(data.first.newCount, 1);
  assert.equal(data.first.changedCount, 1);
  assert.equal(data.first.unchangedCount, 0);
  assert.match(data.first.errors.join(" "), /No Lyrics/);
  assert.equal(data.firstByRef.one.status, "new");
  assert.equal(data.firstByRef.one.verseOrder, "V1; C1; V2; C1");
  assert.equal(data.firstByRef.one.author, "Author One");
  assert.match(data.firstByRef.one.lyrics, /\[Verse 1\]/);
  assert.match(data.firstByRef.one.lyrics, /\[Chorus 1\]/);
  assert.equal(data.firstByRef.two.status, "changed");
  assert.equal(data.firstByRef.two.matchedBy, "ccli");
  assert.equal(data.firstByRef.two.localSongId, "local-legacy");
  assert.deepEqual(data.firstByRef.two.changes.sort(), [
    "Author",
    "Copyright",
    "Lyrics",
    "Source link",
    "Verse order",
  ]);

  assert.equal(data.apply.imported, 1);
  assert.equal(data.apply.updated, 1);
  assert.equal(data.apply.skipped, 0);
  assert.equal(data.apply.errors.length, 1);
  assert.equal(data.stored.length, 2);
  for (const song of data.stored) {
    assert.equal(song.source, "openlp");
    assert.match(song.source_ref, /^openlp:/);
    assert.equal(song.approved_by, "OpenLP import");
    assert.ok(song.approved_at);
  }

  assert.deepEqual(
    { new: data.second.newCount, changed: data.second.changedCount, unchanged: data.second.unchangedCount },
    { new: 0, changed: 0, unchanged: 2 },
  );
  assert.equal(data.thirdChanged.status, "changed");
  assert.deepEqual(data.thirdChanged.changes.sort(), ["Lyrics", "Title", "Verse order"]);
  assert.equal(data.apply3.updated, 1);
  assert.equal(data.updated.title, "OpenLP One Updated");
  assert.match(data.updated.lyrics, /Changed lyric/);
  assert.equal(data.updated.approved_by, null);
  assert.equal(data.updated.approved_at, null);
});
