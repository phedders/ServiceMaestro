import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("ignores a configured church CCLI number in OpenLP song imports", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-openlp-ccli-"));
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
    const { saveOpenLpRemoteSettings } = await import(base + "openlp-remote.js");
    const { storeOpenLpScan, previewOpenLpScan, applyOpenLpScan } =
      await import(base + "openlp-db.js");

    const fixturePath = path.join(process.env.SM_DATA_DIR, "songs.sqlite");
    const fixture = new Database(fixturePath);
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
    fixture.prepare(
      "INSERT INTO songs (id,title,alternate_title,lyrics,verse_order,copyright,ccli_number,temporary) VALUES (?,?,?,?,?,?,?,0)",
    ).run(
      1,
      "Church CCLI Song",
      null,
      '<song><lyrics><verse label="1" type="v"><![CDATA[Lyric line]]></verse></lyrics></song>',
      "v1",
      null,
      "12345",
    );
    fixture.prepare(
      "INSERT INTO songs (id,title,alternate_title,lyrics,verse_order,copyright,ccli_number,temporary) VALUES (?,?,?,?,?,?,?,0)",
    ).run(
      2,
      "Real CCLI Song",
      null,
      '<song><lyrics><verse label="1" type="v"><![CDATA[Another line]]></verse></lyrics></song>',
      "v1",
      null,
      "67890",
    );
    fixture.close();

    saveOpenLpRemoteSettings({
      url: null,
      ignoreChurchCcli: "12345",
    });
    const scanId = storeOpenLpScan(fs.readFileSync(fixturePath), "songs.sqlite");
    const preview = previewOpenLpScan(scanId, "songs.sqlite");
    const byTitle = Object.fromEntries(preview.songs.map((song) => [song.title, song]));
    const apply = applyOpenLpScan(
      scanId,
      preview.songs.map((song) => song.sourceRef),
    );
    const stored = db
      .prepare("SELECT title, ccli FROM songs ORDER BY title")
      .all();

    console.log(JSON.stringify({
      churchCcli: byTitle["Church CCLI Song"].ccli,
      realCcli: byTitle["Real CCLI Song"].ccli,
      imported: apply.imported,
      stored,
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

  assert.equal(data.churchCcli, null);
  assert.equal(data.realCcli, "67890");
  assert.equal(data.imported, 2);
  assert.deepEqual(data.stored, [
    { title: "Church CCLI Song", ccli: null },
    { title: "Real CCLI Song", ccli: "67890" },
  ]);
});
