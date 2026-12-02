import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("stores integration placement choices and returns defaults", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-placements-"));
  const emptyEnv = path.join(dir, "empty.env");
  const config = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(config, "{}\n");

  const script = `
    const base = process.env.SM_MODULE_BASE;
    const { getAdapterPlacements } = await import(base + "integration-placements.js");
    const { saveMqttSettings } = await import(base + "mqtt-settings.js");
    const { saveObsSettings } = await import(base + "obs-settings.js");
    const { saveX32Settings } = await import(base + "x32-settings.js");
    const { saveAvBridgeSettings } = await import(base + "av-bridge-settings.js");
    const { saveMidiSettings } = await import(base + "midi-settings.js");

    const initial = getAdapterPlacements();
    saveMqttSettings({ placements: ["automate"] });
    saveObsSettings({ placements: ["live", "automate"] });
    saveX32Settings({ placements: ["self"] });
    saveAvBridgeSettings({ connections: [], devices: [], placements: [] });
    saveMidiSettings({ placements: ["live", "self"] });
    const saved = getAdapterPlacements();

    console.log(JSON.stringify({ initial, saved }));
  `;

  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      SM_ENV_FILE: emptyEnv,
      SM_CONFIG_FILE: config,
      SM_DATA_DIR: dir,
      SM_GIT_ENABLED: "false",
      SM_MODULE_BASE: moduleBase,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);

  for (const adapter of ["mqtt", "obs", "x32", "avBridge", "midi"]) {
    assert.deepEqual(data.initial[adapter], ["live", "self"]);
  }
  assert.deepEqual(data.saved, {
    mqtt: ["automate"],
    obs: ["live", "automate"],
    x32: ["self"],
    avBridge: [],
    midi: ["live", "self"],
  });

  fs.rmSync(dir, { recursive: true, force: true });
});
