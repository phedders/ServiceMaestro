import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("songs save backing tracks permanently and set-list items inherit or override them", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-song-backing-"));
  const emptyEnv = path.join(dir, "empty.env");
  const config = path.join(dir, "config.yaml");
  const videosDir = path.join(dir, "videos");
  fs.mkdirSync(videosDir, { recursive: true });
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(config, "{}\n");

  const script = `
    const base = process.env.SM_MODULE_BASE;
    const { default: Fastify } = await import("fastify");
    const { db } = await import(base + "db.js");
    const { createSession } = await import(base + "auth.js");
    const { COOKIE_NAME } = await import(base + "config.js");
    const { songRoutes } = await import(base + "routes/songs.js");
    const { setlistRoutes } = await import(base + "routes/setlists.js");
    const { buildSetlistExport } = await import(base + "setlist-transfer.js");
    const { live } = await import(base + "live.js");

    const admin = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
    const cookie = COOKIE_NAME + "=" + createSession(admin.id).token;
    const app = Fastify();
    await app.register(songRoutes);
    await app.register(setlistRoutes);
    const request = async (method, url, payload) => {
      const response = await app.inject({
        method,
        url,
        headers: {
          cookie,
          ...(payload ? { "content-type": "application/json" } : {}),
        },
        ...(payload ? { payload: JSON.stringify(payload) } : {}),
      });
      return {
        status: response.statusCode,
        body: response.body ? JSON.parse(response.body) : null,
      };
    };

    const createdSong = await request("POST", "/api/songs", {
      title: "Backed song",
      lyrics: "line one\\nline two",
      backingTrackPath: "backing/song.mp3",
      backingTrackEnabled: true,
      backingTrackVideoMode: "fullscreen",
      backingTrackStartSeconds: 5,
      backingTrackEndSeconds: 50,
    });
    const songId = createdSong.body.song.id;
    const badSongClip = await request("PATCH", "/api/songs/" + songId, {
      backingTrackStartSeconds: 20,
      backingTrackEndSeconds: 10,
    });

    const setlist = await request("POST", "/api/setlists", {
      name: "Backing set",
      serviceDate: "2027-01-17",
    });
    const setlistId = setlist.body.setlist.id;
    const added = await request("POST", "/api/setlists/" + setlistId + "/items", {
      kind: "song",
      songId,
    });
    const itemId = added.body.setlist.items[0].id;
    const inheritedItem = added.body.setlist.items[0];
    const exported = buildSetlistExport(setlistId, false).manifest;
    const started = live.start(setlistId, "live");
    const startedBacking = started.backingTrack;

    await request("PATCH", "/api/songs/" + songId, {
      backingTrackPath: "backing/song-updated.mp3",
      backingTrackStartSeconds: 8,
      backingTrackEndSeconds: 44,
    });
    live.refreshItems();
    const updatedInherited = live.getState();

    const overridden = await request(
      "PATCH",
      "/api/setlists/" + setlistId + "/items/" + itemId,
      {
        backingTrackOverride: true,
        backingTrackPath: "backing/override.mp3",
        backingTrackEnabled: true,
        backingTrackVideoMode: "boxed",
        backingTrackStartSeconds: 1,
        backingTrackEndSeconds: 30,
      },
    );
    live.refreshItems();
    const overriddenBacking = live.getState().backingTrack;

    const resetToSong = await request(
      "PATCH",
      "/api/setlists/" + setlistId + "/items/" + itemId,
      { backingTrackOverride: false },
    );
    const stored = db
      .prepare(
        "SELECT backing_track_path, backing_track_enabled, backing_track_override FROM setlist_items WHERE id = ?",
      )
      .get(itemId);
    live.refreshItems();
    const resetBacking = live.getState().backingTrack;

    console.log(JSON.stringify({
      createdSong: createdSong.body.song,
      badSongClip,
      inheritedItem,
      exportedItem: exported.items[0],
      exportedSong: exported.items[0].song,
      startedBacking,
      updatedInherited: updatedInherited.backingTrack,
      overriddenItem: overridden.body.setlist.items[0],
      overriddenBacking,
      resetItem: resetToSong.body.setlist.items[0],
      stored,
      resetBacking,
    }));
  `;

  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      SM_ENV_FILE: emptyEnv,
      SM_CONFIG_FILE: config,
      SM_DATA_DIR: dir,
      SM_VIDEOS_DIR: videosDir,
      SM_GIT_ENABLED: "false",
      SM_MODULE_BASE: moduleBase,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);

  assert.equal(data.createdSong.backingTrackPath, "backing/song.mp3");
  assert.equal(data.createdSong.backingTrackEnabled, true);
  assert.equal(data.createdSong.backingTrackVideoMode, "fullscreen");
  assert.equal(data.createdSong.backingTrackStartSeconds, 5);
  assert.equal(data.createdSong.backingTrackEndSeconds, 50);
  assert.equal(data.badSongClip.status, 400);
  assert.match(data.badSongClip.body.error, /end must be greater than start/i);

  assert.equal(data.inheritedItem.backingTrackOverride, false);
  assert.equal(data.inheritedItem.backingTrackPath, "backing/song.mp3");
  assert.equal(data.inheritedItem.backingTrackEnabled, true);
  assert.equal(data.inheritedItem.backingTrackVideoMode, "fullscreen");
  assert.equal(data.inheritedItem.backingTrackStartSeconds, 5);
  assert.equal(data.inheritedItem.backingTrackEndSeconds, 50);
  assert.equal(data.exportedItem.backingTrackOverride, false);
  assert.equal(data.exportedSong.backingTrackPath, "backing/song.mp3");
  assert.deepEqual(data.startedBacking, {
    path: "backing/song.mp3",
    mediaType: "audio",
    videoMode: "fullscreen",
    startSeconds: 5,
    endSeconds: 50,
    playing: false,
  });
  assert.equal(data.updatedInherited.path, "backing/song-updated.mp3");
  assert.equal(data.updatedInherited.startSeconds, 8);
  assert.equal(data.updatedInherited.endSeconds, 44);

  assert.equal(data.overriddenItem.backingTrackOverride, true);
  assert.equal(data.overriddenItem.backingTrackPath, "backing/override.mp3");
  assert.equal(data.overriddenBacking.path, "backing/override.mp3");
  assert.equal(data.overriddenBacking.startSeconds, 1);

  assert.equal(data.resetItem.backingTrackOverride, false);
  assert.equal(data.resetItem.backingTrackPath, "backing/song-updated.mp3");
  assert.equal(data.stored.backing_track_path, null);
  assert.equal(data.stored.backing_track_enabled, 0);
  assert.equal(data.stored.backing_track_override, 0);
  assert.equal(data.resetBacking.path, "backing/song-updated.mp3");
  assert.equal(data.resetBacking.startSeconds, 8);
});
