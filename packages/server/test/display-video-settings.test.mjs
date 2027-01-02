import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("output video settings default show on, titles off, video audio for main and backing audio only for full screen", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-output-video-"));
  const emptyEnv = path.join(dir, "empty.env");
  const emptyConfig = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(emptyConfig, "{}\n");

  const script = `
    const base = process.env.SM_MODULE_BASE;
    const shared = await import(base.replace(/server\\/dist\\/$/, "shared/dist/index.js"));
    const legacy = shared.displayOutputSchema.parse({
      id: "legacy",
      label: "Legacy",
      template: "full",
    });
    const { db } = await import(base + "db.js");
    const now = new Date().toISOString();
    const insert = db.prepare(
      "INSERT INTO display_outputs (id, label, template, scope, sort_order, config_json, created_at, updated_at) VALUES (?, ?, ?, 'shared', ?, ?, ?, ?)",
    );
    for (const id of ["full", "lowerthird"]) {
      const output = structuredClone(shared.DEFAULT_DISPLAY_OUTPUTS.find((entry) => entry.id === id));
      delete output.video.backingTrackAudio;
      insert.run(id, output.label, output.template, id === "full" ? 1 : 0, JSON.stringify(output), now, now);
    }
    const { listDisplayOutputs } = await import(base + "display-outputs.js");
    const migrated = Object.fromEntries(
      listDisplayOutputs().map((output) => [output.id, output.video.backingTrackAudio]),
    );
    console.log(JSON.stringify({
      legacy: legacy.video,
      defaults: Object.fromEntries(
        shared.DEFAULT_DISPLAY_OUTPUTS.map((output) => [output.id, output.video]),
      ),
      migrated,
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
  assert.deepEqual(data.legacy, {
    show: true,
    showTitle: false,
    audio: false,
    backingTrackAudio: false,
  });
  assert.equal(data.defaults.lowerthird.audio, true);
  for (const [id, video] of Object.entries(data.defaults)) {
    assert.equal(video.show, true);
    assert.equal(video.showTitle, false);
    if (id !== "lowerthird") assert.equal(video.audio, false);
    assert.equal(video.backingTrackAudio, id === "full");
  }
  assert.deepEqual(data.migrated, { full: true, lowerthird: false });
});
