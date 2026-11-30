import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("builds song-usage reports and exports every format", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-reports-"));
  const emptyEnv = path.join(dir, "empty.env");
  const emptyConfig = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(emptyConfig, "{}\n");
  fs.mkdirSync(path.join(dir, "fonts"));
  fs.mkdirSync(path.join(dir, "images"));

  const script = `
    import { unzipSync, strFromU8 } from "fflate";
    const base = process.env.SM_MODULE_BASE;
    const { db } = await import(base + "db.js");
    const { songUsageReport, songHistory, reportExport } = await import(base + "reports.js");
    const now = new Date().toISOString();
    const insertSong = db.prepare(
      "INSERT INTO songs (id,title,author,ccli,lyrics,created_at,updated_at) VALUES (?,?,?,?,?,?,?)",
    );
    insertSong.run("s1", "Song One", "Author One", "111", "one", now, now);
    insertSong.run("s2", "Song Two", "Author Two", null, "two", now, now);
    insertSong.run("s3", "Song Three", null, null, "three", now, now);
    const insertList = db.prepare(
      "INSERT INTO setlists (id,name,service_date,archived_at,created_at,updated_at) VALUES (?,?,?,?,?,?)",
    );
    insertList.run("l1", "January", "2026-01-05", null, now, now);
    insertList.run("l2", "February archived", "2026-02-02", now, now, now);
    insertList.run("l3", "March", "2026-03-03", null, now, now);
    const insertItem = db.prepare(
      "INSERT INTO setlist_items (id,setlist_id,position,kind,song_id,title) VALUES (?,?,?,?,?,?)",
    );
    insertItem.run("i1", "l1", 0, "song", "s1", "Song One");
    insertItem.run("i2", "l1", 1, "song", "s2", "Song Two");
    insertItem.run("i3", "l2", 0, "song", "s1", "Song One");
    insertItem.run("i4", "l2", 1, "song", "s1", "Song One");
    insertItem.run("i5", "l3", 0, "song", "s3", "Song Three");

    const report = songUsageReport("2026-01-01", "2026-12-31");
    const january = songUsageReport("2026-01-01", "2026-01-31");
    const history = songHistory("s1");
    const exports = {};
    for (const format of ["csv", "ods", "odt", "doc", "pdf"]) {
      const exported = await reportExport(report, format);
      exports[format] = {
        filename: exported.filename,
        type: exported.contentType,
        bytes: exported.buffer.length,
        text: format === "csv" || format === "doc" ? exported.buffer.toString("utf8") : null,
        zip: format === "ods" || format === "odt" ? Object.fromEntries(
          Object.entries(unzipSync(exported.buffer)).map(([name, data]) => [
            name,
            name === "mimetype" ? strFromU8(data) : data.length,
          ]),
        ) : null,
        pdfHeader: format === "pdf" ? exported.buffer.subarray(0, 4).toString("ascii") : null,
      };
    }
    console.log(JSON.stringify({
      report,
      january,
      history,
      exports,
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

  assert.equal(data.report.services, 3);
  assert.equal(data.report.archivedServices, 1);
  assert.equal(data.report.songs, 3);
  assert.equal(data.report.totalUses, 5);
  const songOne = data.report.rows.find((row) => row.songId === "s1");
  assert.equal(songOne.uses, 3);
  assert.equal(songOne.services, 2);
  assert.equal(songOne.archivedServices, 1);
  assert.equal(songOne.firstUsed, "2026-01-05");
  assert.equal(songOne.lastUsed, "2026-02-02");
  assert.equal(songOne.dates.length, 2);
  assert.equal(songOne.dates[1].archived, true);
  assert.equal(data.report.rows[0].songId, "s1");

  assert.equal(data.january.services, 1);
  assert.equal(data.january.archivedServices, 0);
  assert.equal(data.january.rows.find((row) => row.songId === "s1").uses, 1);

  assert.equal(data.history.title, "Song One");
  assert.equal(data.history.entries.length, 2);
  assert.equal(data.history.entries[0].serviceDate, "2026-02-02");
  assert.equal(data.history.entries[0].archived, true);

  assert.equal(data.exports.csv.filename, "song-usage-2026-01-01-to-2026-12-31.csv");
  assert.match(data.exports.csv.text, /^Song,Author,CCLI,Uses/);
  assert.match(data.exports.csv.text, /Song One,Author One,111,3,2,1/);
  assert.equal(data.exports.ods.filename, "song-usage-2026-01-01-to-2026-12-31.ods");
  assert.equal(
    data.exports.ods.zip.mimetype,
    "application/vnd.oasis.opendocument.spreadsheet",
  );
  assert.ok(data.exports.ods.zip["content.xml"] > 0);
  assert.equal(data.exports.odt.zip.mimetype, "application/vnd.oasis.opendocument.text");
  assert.ok(data.exports.odt.zip["content.xml"] > 0);
  assert.match(data.exports.doc.text, /<table>/);
  assert.match(data.exports.doc.text, /Song One/);
  assert.equal(data.exports.pdf.pdfHeader, "%PDF");
  assert.ok(data.exports.pdf.bytes > 500);
});
