import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("stores, lists, resolves and deletes video library files", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-videos-"));
  const emptyEnv = path.join(dir, "empty.env");
  const emptyConfig = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(emptyConfig, "{}\n");

  const script = `
    import { Readable } from "node:stream";
    import fs from "node:fs";
    import path from "node:path";
    const base = process.env.SM_MODULE_BASE;
    const {
      listVideos,
      saveVideo,
      resolveVideo,
      deleteVideo,
      videoMime,
    } = await import(base + "videos.js");

    const { buildPages } = await import(base + "render.js");
    const videoPage = buildPages({
      kind: "video",
      title: "Welcome",
      content: "service/Welcome-Video.mp4",
      imageFit: "scale",
      transpose: 0,
      maxLines: 4,
    })[0];

    const { renderDisplayBackground } = await import(base + "display-background.js");
    fs.mkdirSync(process.env.SM_VIDEOS_DIR, { recursive: true });
    fs.writeFileSync(path.join(process.env.SM_VIDEOS_DIR, "legacy-clip.mpeg"), Buffer.from("fake"));
    const saved = await saveVideo({
      stream: Readable.from([Buffer.from("fake-mp4-data")]),
      filename: "Welcome Video.mp4",
      folder: "service",
    });
    const backgroundHtml = renderDisplayBackground({ type: "video", path: saved.path });
    const listed = listVideos("welcome");
    const legacy = listVideos("legacy").map((video) => ({
      path: video.path,
      playable: video.playable,
      mime: video.mime,
    }));
    const absolute = resolveVideo(saved.path);
    const mime = videoMime(saved.path);
    const deleted = deleteVideo(saved.path);
    const after = listVideos();

    console.log(JSON.stringify({
      saved,
      videoHtml: videoPage.html,
      backgroundHtml,
      listed: listed.map((video) => video.path),
      legacy,
      absoluteExists: Boolean(absolute && absolute.endsWith("Welcome-Video.mp4")),
      mime,
      deleted,
      after,
    }));
  `;

  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      SM_ENV_FILE: emptyEnv,
      SM_CONFIG_FILE: emptyConfig,
      SM_DATA_DIR: dir,
      SM_VIDEOS_DIR: path.join(dir, "videos"),
      SM_GIT_ENABLED: "false",
      SM_MODULE_BASE: moduleBase,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);

  assert.match(data.videoHtml, /<video /);
  assert.match(data.videoHtml, /class="video-title"/);
  assert.match(data.videoHtml, /\/display\/videos\/file\?path=service/);
  assert.match(data.backgroundHtml, /<video /);
  assert.match(data.backgroundHtml, /loop/);
  assert.match(data.backgroundHtml, /muted/);
  assert.equal(data.saved.path, "service/Welcome-Video.mp4");
  assert.equal(data.saved.folder, "service");
  assert.equal(data.saved.mime, "video/mp4");
  assert.deepEqual(data.listed, ["service/Welcome-Video.mp4"]);
  assert.deepEqual(data.legacy, [
    { path: "legacy-clip.mpeg", playable: false, mime: "video/mpeg" },
  ]);
  assert.equal(data.absoluteExists, true);
  assert.equal(data.mime, "video/mp4");
  assert.equal(data.deleted, true);
  assert.deepEqual(
    data.after.map((video) => video.path),
    ["legacy-clip.mpeg"],
  );
});
