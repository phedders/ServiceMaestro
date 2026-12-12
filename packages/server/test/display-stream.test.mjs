import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("display outputs default streaming off and validate NDI/Teleport settings", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-display-stream-"));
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
    const configured = shared.displayOutputSchema.parse({
      id: "streamed",
      label: "Streamed",
      template: "full",
      stream: {
        ndi: {
          enabled: true,
          sourceName: "Sanctuary",
          resolutions: ["1920x1080", "1280x720"],
          format: "bgra",
          transport: "multicast",
          protocol: "tcp",
          multicastAddress: "239.1.2.3",
        },
        teleport: {
          enabled: true,
          port: 47901,
          quality: 80,
          resolution: "1280x720",
        },
      },
    });
    const invalid = shared.displayOutputSchema.safeParse({
      id: "invalid",
      label: "Invalid",
      template: "full",
      stream: { ndi: { resolutions: ["big"] } },
    });
    console.log(JSON.stringify({
      legacy: legacy.stream,
      configured: configured.stream,
      invalid: invalid.success,
      defaults: shared.DEFAULT_DISPLAY_OUTPUTS.map((output) => output.stream),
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
    ndi: {
      enabled: false,
      sourceName: null,
      resolutions: ["1920x1080"],
      format: "uyvy",
      transport: "unicast",
      protocol: "udp",
      multicastAddress: null,
    },
    teleport: {
      enabled: false,
      port: 0,
      quality: 70,
      resolution: "1920x1080",
    },
  });
  assert.equal(data.configured.ndi.enabled, true);
  assert.deepEqual(data.configured.ndi.resolutions, ["1920x1080", "1280x720"]);
  assert.equal(data.configured.ndi.format, "bgra");
  assert.equal(data.configured.ndi.transport, "multicast");
  assert.equal(data.configured.ndi.protocol, "tcp");
  assert.equal(data.configured.ndi.multicastAddress, "239.1.2.3");
  assert.equal(data.configured.teleport.port, 47901);
  assert.equal(data.configured.teleport.quality, 80);
  assert.equal(data.configured.teleport.resolution, "1280x720");
  assert.equal(data.invalid, false);
  assert.equal(data.defaults.length, 5);
  for (const stream of data.defaults) {
    assert.equal(stream.ndi.enabled, false);
    assert.equal(stream.teleport.enabled, false);
  }
});
