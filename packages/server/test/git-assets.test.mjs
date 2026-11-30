import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

function envFor(dataDir, repoDir, configFile) {
  return {
    PATH: process.env.PATH,
    SM_ENV_FILE: path.join(dataDir, "empty.env"),
    SM_CONFIG_FILE: configFile,
    SM_DATA_DIR: dataDir,
    SM_IMAGES_DIR: path.join(dataDir, "images"),
    SM_FONTS_DIR: path.join(dataDir, "fonts"),
    SM_GIT_ENABLED: "true",
    SM_GIT_AUTO_PUSH: "false",
    SM_GIT_SONGS_PATH: path.join(repoDir, "songs"),
    SM_GIT_SETLISTS_PATH: path.join(repoDir, "setlists"),
    SM_GIT_BIBLES_PATH: path.join(repoDir, "bibles"),
    SM_GIT_TEMPLATES_PATH: path.join(repoDir, "templates"),
    SM_SSL_ENABLED: "false",
    SM_MODULE_BASE: moduleBase,
  };
}

test("stores song assets beside song JSON and restores them on import", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sm-git-assets-"));
  const repoDir = path.join(root, "repos");
  const configFile = path.join(root, "config.yaml");
  fs.writeFileSync(configFile, "{}\n");

  const firstData = path.join(root, "data-a");
  const secondData = path.join(root, "data-b");
  for (const dir of [firstData, secondData]) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "empty.env"), "");
  }

  const writeScript = `
    const base = process.env.SM_MODULE_BASE;
    const { initializeGitStorage, saveSongToGit } = await import(base + "git-store.js");
    const { db } = await import(base + "db.js");
    const { saveAsset } = await import(base + "assets.js");
    await initializeGitStorage();
    const now = new Date().toISOString();
    db.prepare(
      "INSERT INTO songs (id, title, lyrics, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    ).run("song-asset-1", "Asset Song", "[v1]\\nline", now, now);
    const asset = saveAsset({
      songId: "song-asset-1",
      buffer: Buffer.from("%PDF-1.4 test asset"),
      filename: "lead-sheet.pdf",
      mime: "application/pdf",
      kind: "score_pdf",
      title: "Lead sheet",
      key: "G",
      source: "upload",
      userId: null,
    });
    await saveSongToGit("song-asset-1");
    console.log(JSON.stringify({ asset }));
  `;

  const first = spawnSync(process.execPath, ["--input-type=module", "-e", writeScript], {
    encoding: "utf8",
    env: envFor(firstData, repoDir, configFile),
  });
  assert.equal(first.status, 0, first.stderr);
  const written = JSON.parse(first.stdout);
  assert.ok(written.asset?.sha256);

  const songsRepo = path.join(repoDir, "songs");
  const songJson = JSON.parse(
    fs.readFileSync(path.join(songsRepo, "songs", "song-asset-1.json"), "utf8"),
  );
  assert.equal(songJson.assets?.length, 1);
  assert.equal(songJson.assets[0].sha256, written.asset.sha256);
  assert.equal(songJson.assets[0].title, "Lead sheet");
  assert.equal(
    songJson.assets[0].path,
    `assets/song-asset-1/${written.asset.sha256}.pdf`,
  );
  assert.equal(
    fs.readFileSync(path.join(songsRepo, songJson.assets[0].path), "utf8"),
    "%PDF-1.4 test asset",
  );

  const readScript = `
    const fs = await import("node:fs");
    const path = await import("node:path");
    const base = process.env.SM_MODULE_BASE;
    const { initializeGitStorage } = await import(base + "git-store.js");
    const { db } = await import(base + "db.js");
    await initializeGitStorage();
    const song = db.prepare("SELECT title FROM songs WHERE id = ?").get("song-asset-1");
    const asset = db
      .prepare("SELECT title, sha256, path, mime FROM song_assets WHERE song_id = ?")
      .get("song-asset-1");
    console.log(JSON.stringify({
      song,
      asset,
      exists: asset ? fs.existsSync(path.resolve(process.env.SM_DATA_DIR, asset.path)) : false,
    }));
  `;

  const second = spawnSync(process.execPath, ["--input-type=module", "-e", readScript], {
    encoding: "utf8",
    env: envFor(secondData, repoDir, configFile),
  });
  assert.equal(second.status, 0, second.stderr);
  const restored = JSON.parse(second.stdout);
  assert.equal(restored.song?.title, "Asset Song");
  assert.equal(restored.asset?.title, "Lead sheet");
  assert.equal(restored.asset?.sha256, written.asset.sha256);
  assert.equal(restored.asset?.mime, "application/pdf");
  assert.equal(restored.exists, true);

  fs.rmSync(root, { recursive: true, force: true });
});
