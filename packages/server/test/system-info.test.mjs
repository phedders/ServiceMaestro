import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;
const rootPackage = JSON.parse(
  fs.readFileSync(new URL("../../../package.json", import.meta.url), "utf8"),
);

test("reports build, host and major options without secrets", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-system-info-"));
  const emptyEnv = path.join(dir, "empty.env");
  const emptyConfig = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(emptyConfig, "{}\n");
  fs.mkdirSync(path.join(dir, "fonts"));
  fs.mkdirSync(path.join(dir, "images"));

  const script = `
    const { getSystemInfo } = await import(process.env.SM_MODULE_BASE + "system-info.js");
    console.log(JSON.stringify(getSystemInfo()));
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
      SM_SSL_ENABLED: "false",
      SM_ADMIN_PASSWORD: "test-admin-password",
      SM_OUTPUT_TOKEN: "test-output-token",
      SM_MODULE_BASE: moduleBase,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);

  assert.equal(data.version, rootPackage.version);
  assert.ok(["build", "env", "git", "unknown"].includes(data.build.source));
  assert.ok(data.build.commit === null || /^[0-9a-f]{7,40}$/i.test(data.build.commit));
  assert.ok(["Node.js", "Bun"].includes(data.runtime.name));
  assert.ok(data.runtime.version);
  assert.ok(data.runtime.os);
  assert.ok(data.runtime.method);
  assert.equal(typeof data.ports.control, "number");
  assert.equal(typeof data.ports.display, "number");
  assert.equal(data.obs, null);

  const labels = new Set(data.options.map((option) => option.label));
  for (const label of [
    "HTTPS",
    "Display token",
    "Git sync",
    "SongSelect",
    "ChurchSuite",
    "MQTT",
    "OBS",
    "Song approval",
    "OpenLP remote",
    "Admin password",
    "Output token",
  ]) {
    assert.ok(labels.has(label), `missing ${label}`);
  }

  const serialized = JSON.stringify(data);
  assert.equal(serialized.includes("test-admin-password"), false);
  assert.equal(serialized.includes("test-output-token"), false);
});
