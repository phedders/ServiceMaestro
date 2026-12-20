import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("creates image/video backgrounds from library items and renames them", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-backgrounds-"));
  const emptyEnv = path.join(dir, "empty.env");
  const emptyConfig = path.join(dir, "config.yaml");
  const videosDir = path.join(dir, "videos");
  fs.mkdirSync(videosDir, { recursive: true });
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(emptyConfig, "{}\n");
  fs.writeFileSync(path.join(videosDir, "clip.mp4"), "fake-video");

  const script = `
    const base = process.env.SM_MODULE_BASE;
    const { createBackground, updateBackground, getBackground } = await import(base + "backgrounds.js");
    const colors = { background: "#07111f", primary: "#4cc2ff", secondary: "#a78bfa", accent: "#fb7185" };
    const image = await createBackground({
      name: "Photo",
      kind: "image",
      imagePath: "backgrounds/photo.jpg",
      useGlobalColors: false,
      colors,
    });
    const video = await createBackground({
      name: "Clip",
      kind: "video",
      imagePath: "clip.mp4",
      useGlobalColors: false,
      colors,
    });
    const renamed = await updateBackground(video.id, {
      name: "Renamed clip",
      kind: video.kind,
      preset: video.preset,
      imagePath: video.imagePath,
      useGlobalColors: video.useGlobalColors,
      colors: video.colors,
    });
    console.log(JSON.stringify({
      image: { name: image.name, kind: image.kind, imagePath: image.imagePath },
      video: { name: video.name, kind: video.kind, imagePath: video.imagePath, render: video.render },
      renamed: getBackground(renamed.id)?.name,
      imageCount: (await import(base + "backgrounds.js")).listBackgrounds().filter((b) => b.name === "Photo").length,
    }));
  `;

  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      SM_ENV_FILE: emptyEnv,
      SM_CONFIG_FILE: emptyConfig,
      SM_DATA_DIR: dir,
      SM_VIDEOS_DIR: videosDir,
      SM_GIT_ENABLED: "false",
      SM_MODULE_BASE: moduleBase,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);
  assert.deepEqual(data.image, {
    name: "Photo",
    kind: "image",
    imagePath: "backgrounds/photo.jpg",
  });
  assert.equal(data.video.kind, "video");
  assert.equal(data.video.imagePath, "clip.mp4");
  assert.match(data.video.render, /<video /);
  assert.match(data.video.render, /clip\.mp4/);
  assert.equal(data.renamed, "Renamed clip");
  assert.equal(data.imageCount, 1);
});
