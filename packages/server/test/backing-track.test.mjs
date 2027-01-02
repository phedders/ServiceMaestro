import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("set-list backing tracks persist and respond to live transport commands", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-backing-track-"));
  const emptyEnv = path.join(dir, "empty.env");
  const config = path.join(dir, "config.yaml");
  const videosDir = path.join(dir, "videos");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(config, "{}\n");
  fs.mkdirSync(videosDir);

  const script = `
    const { Readable } = await import("node:stream");
    const { default: Fastify } = await import("fastify");
    const base = process.env.SM_MODULE_BASE;
    const { db } = await import(base + "db.js");
    const { createSession } = await import(base + "auth.js");
    const { COOKIE_NAME } = await import(base + "config.js");
    const { songRoutes } = await import(base + "routes/songs.js");
    const { setlistRoutes } = await import(base + "routes/setlists.js");
    const { buildSetlistExport } = await import(base + "setlist-transfer.js");
    const { live } = await import(base + "live.js");
    const { saveVideo } = await import(base + "videos.js");

    const audio = await saveVideo({
      stream: Readable.from(Buffer.from("ID3 test audio")),
      filename: "backing.mp3",
      folder: "backing",
    });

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

    const song = await request("POST", "/api/songs", {
      title: "Backing song",
      lyrics: "line one\\nline two",
    });
    const setlist = await request("POST", "/api/setlists", {
      name: "Backing set",
      serviceDate: "2027-01-03",
    });
    const setlistId = setlist.body.setlist.id;
    const added = await request("POST", "/api/setlists/" + setlistId + "/items", {
      kind: "song",
      songId: song.body.song.id,
    });
    const itemId = added.body.setlist.items[0].id;
    const addedSecond = await request("POST", "/api/setlists/" + setlistId + "/items", {
      kind: "song",
      songId: song.body.song.id,
    });
    const secondItemId = addedSecond.body.setlist.items[1].id;
    await request(
      "PATCH",
      "/api/setlists/" + setlistId + "/items/" + secondItemId,
      {
        backingTrackPath: audio.path,
        backingTrackEnabled: true,
        backingTrackStartSeconds: 5,
      },
    );
    const patched = await request(
      "PATCH",
      "/api/setlists/" + setlistId + "/items/" + itemId,
      {
        backingTrackPath: audio.path,
        backingTrackEnabled: true,
        backingTrackVideoMode: "boxed",
        backingTrackStartSeconds: 12.5,
        backingTrackEndSeconds: 95.5,
      },
    );
    const exported = buildSetlistExport(setlistId, false).manifest.items[0];
    const badClip = await request(
      "PATCH",
      "/api/setlists/" + setlistId + "/items/" + itemId,
      { backingTrackStartSeconds: 30, backingTrackEndSeconds: 20 },
    );

    live.start(setlistId, "live");
    const stopped = live.getState();
    const started = live.command({ type: "backingTrack", playing: true });
    const stoppedAgain = live.command({ type: "backingTrack", playing: false });

    await request("PATCH", "/api/setlists/" + setlistId + "/items/" + itemId, {
      backingTrackPath: "backing/clip.mp4",
      backingTrackVideoMode: "fullscreen",
      backingTrackStartSeconds: 3,
      backingTrackEndSeconds: 45.5,
    });
    live.refreshItems();
    const refreshed = live.getState();
    const videoStarted = live.command({ type: "backingTrack", playing: true });
    live.reportBackingStatus({
      path: "backing/clip.mp4",
      currentTime: 12.25,
      duration: 120,
      playing: true,
      outputId: "full",
    });
    const backingPlayback = live.getState().backingPlayback;
    live.reportBackingTrackEnded({ path: "backing/clip.mp4" });
    const videoEnded = live.getState();
    live.reportBackingStatus(null);
    const clearedBackingPlayback = live.getState().backingPlayback;
    live.command({ type: "queueItem", itemIndex: 1 });
    const queuedTrack = live.getState().queuedBackingTrack;
    const queuedStarted = live.command({
      type: "backingTrack",
      playing: true,
      itemIndex: 1,
    });

    console.log(JSON.stringify({
      audio,
      item: {
        path: patched.body.setlist.items[0].backingTrackPath,
        enabled: patched.body.setlist.items[0].backingTrackEnabled,
        mode: patched.body.setlist.items[0].backingTrackVideoMode,
        start: patched.body.setlist.items[0].backingTrackStartSeconds,
        end: patched.body.setlist.items[0].backingTrackEndSeconds,
      },
      exported: {
        path: exported.backingTrackPath,
        enabled: exported.backingTrackEnabled,
        mode: exported.backingTrackVideoMode,
        start: exported.backingTrackStartSeconds,
        end: exported.backingTrackEndSeconds,
      },
      badClip,
      stopped: stopped.backingTrack,
      started: started.backingTrack,
      stoppedAgain: stoppedAgain.backingTrack,
      refreshed: refreshed.backingTrack,
      videoStarted: videoStarted.backingTrack,
      backingPlayback,
      videoEnded: videoEnded.backingTrack,
      clearedBackingPlayback,
      queuedTrack,
      queuedStarted: {
        itemIndex: queuedStarted.itemIndex,
        backingTrack: queuedStarted.backingTrack,
        queuedBackingTrack: queuedStarted.queuedBackingTrack,
      },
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
      SM_SSL_ENABLED: "false",
      SM_MODULE_BASE: moduleBase,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);

  assert.equal(data.audio.path, "backing/backing.mp3");
  assert.equal(data.audio.mime, "audio/mpeg");
  assert.equal(data.audio.playable, true);
  assert.deepEqual(data.item, {
    path: "backing/backing.mp3",
    enabled: true,
    mode: "boxed",
    start: 12.5,
    end: 95.5,
  });
  assert.deepEqual(data.exported, data.item);
  assert.equal(data.badClip.status, 400);
  assert.match(data.badClip.body.error, /end must be greater than start/i);
  assert.deepEqual(data.stopped, {
    path: "backing/backing.mp3",
    mediaType: "audio",
    videoMode: "boxed",
    startSeconds: 12.5,
    endSeconds: 95.5,
    playing: false,
  });
  assert.equal(data.started?.playing, true);
  assert.equal(data.stoppedAgain?.playing, false);
  assert.deepEqual(data.refreshed, {
    path: "backing/clip.mp4",
    mediaType: "video",
    videoMode: "fullscreen",
    startSeconds: 3,
    endSeconds: 45.5,
    playing: false,
  });
  assert.equal(data.videoStarted?.playing, true);
  assert.equal(data.videoStarted?.mediaType, "video");
  assert.equal(data.backingPlayback.path, "backing/clip.mp4");
  assert.equal(data.backingPlayback.currentTime, 12.25);
  assert.equal(data.backingPlayback.duration, 120);
  assert.equal(data.backingPlayback.playing, true);
  assert.equal(data.backingPlayback.outputId, "full");
  assert.equal(data.videoEnded?.playing, false);
  assert.equal(data.clearedBackingPlayback, null);
  assert.deepEqual(data.queuedTrack, {
    path: "backing/backing.mp3",
    mediaType: "audio",
    videoMode: "boxed",
    startSeconds: 5,
    endSeconds: null,
    playing: false,
  });
  assert.equal(data.queuedStarted.itemIndex, 1);
  assert.equal(data.queuedStarted.backingTrack?.path, "backing/backing.mp3");
  assert.equal(data.queuedStarted.backingTrack?.playing, true);
  assert.equal(data.queuedStarted.queuedBackingTrack, null);
});
