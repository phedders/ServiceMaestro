import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("display outputs default to no watermark and fill legacy configs", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-display-watermark-"));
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
      template: "main",
    });
    const sideCentre = shared.displayOutputSchema.parse({
      id: "side-centre",
      label: "Side centre",
      template: "main",
      watermark: { enabled: true, position: "center-left" },
    });
    const topCentre = shared.displayOutputSchema.parse({
      id: "top-centre",
      label: "Top centre",
      template: "main",
      watermark: { enabled: true, position: "top-center" },
    });
    const bottomCentre = shared.displayOutputSchema.parse({
      id: "bottom-centre",
      label: "Bottom centre",
      template: "main",
      watermark: { enabled: true, position: "bottom-center" },
    });
    console.log(JSON.stringify({
      defaultWatermarks: Object.fromEntries(
        shared.DEFAULT_DISPLAY_OUTPUTS.map((output) => [output.id, output.watermark]),
      ),
      legacyWatermark: legacy.watermark,
      sideCentrePosition: sideCentre.watermark.position,
      topCentrePosition: topCentre.watermark.position,
      bottomCentrePosition: bottomCentre.watermark.position,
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
  const expected = {
    enabled: false,
    imagePath: null,
    position: "bottom-right",
    size: 10,
    opacity: 0.7,
    halo: true,
  };

  assert.deepEqual(data.legacyWatermark, expected);
  assert.equal(data.sideCentrePosition, "center-left");
  assert.equal(data.topCentrePosition, "top-center");
  assert.equal(data.bottomCentrePosition, "bottom-center");
  assert.equal(Object.keys(data.defaultWatermarks).length, 5);
  for (const watermark of Object.values(data.defaultWatermarks)) {
    assert.deepEqual(watermark, expected);
  }
});
