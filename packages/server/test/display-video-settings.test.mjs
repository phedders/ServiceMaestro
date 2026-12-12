import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("output video settings default show on, titles off and audio only for main/lower-third", () => {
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
    console.log(JSON.stringify({
      legacy: legacy.video,
      defaults: Object.fromEntries(
        shared.DEFAULT_DISPLAY_OUTPUTS.map((output) => [output.id, output.video]),
      ),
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
  assert.deepEqual(data.legacy, { show: true, showTitle: false, audio: false });
  assert.equal(data.defaults.lowerthird.audio, true);
  for (const [id, video] of Object.entries(data.defaults)) {
    assert.equal(video.show, true);
    assert.equal(video.showTitle, false);
    if (id !== "lowerthird") assert.equal(video.audio, false);
  }
});
