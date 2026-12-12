import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("saves and reads local and shared navigation layouts", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-layout-"));
  const emptyEnv = path.join(dir, "empty.env");
  const config = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(config, "{}\n");

  const script = `
    import fs from "node:fs";
    import path from "node:path";
    const base = process.env.SM_MODULE_BASE;
    const {
      getLayoutState,
      saveLocalLayout,
      saveSharedLayoutState,
      sharedLayoutPath,
    } = await import(base + "layout-settings.js");

    const initial = getLayoutState();
    const saved = saveLocalLayout({
      version: 1,
      navOrder: ["songs", "live", "songs"],
      pages: { songs: { "0/1": [1, 0] } },
    });
    const local = getLayoutState();

    const shared = {
      version: 1,
      navOrder: ["help", "bible", "songs", "live", "images", "setlists", "reports", "churchsuite"],
      pages: { settings: { "2": [1, 0] } },
    };
    const file = sharedLayoutPath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(shared, null, 2));
    saveSharedLayoutState(shared);
    const sharedState = getLayoutState();

    console.log(JSON.stringify({ initial, saved, local, sharedState }));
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

  assert.equal(data.initial.source, "default");
  assert.equal(data.initial.config.navOrder[0], "live");
  assert.equal(data.saved.source, "local");
  assert.deepEqual(data.saved.config.navOrder.slice(0, 2), ["songs", "live"]);
  assert.equal(data.saved.config.navOrder.length, 15);
  assert.deepEqual(data.saved.config.pages, { songs: { "0/1": [1, 0] } });
  assert.equal(data.local.source, "local");
  assert.deepEqual(data.local.config, data.saved.config);
  assert.equal(data.sharedState.source, "shared");
  assert.deepEqual(data.sharedState.config.navOrder.slice(0, 3), [
    "help",
    "bible",
    "songs",
  ]);
  assert.deepEqual(data.sharedState.config.pages, { settings: { "2": [1, 0] } });

  fs.rmSync(dir, { recursive: true, force: true });
});
