import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("display text themes persist and validate", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-display-themes-"));
  const emptyEnv = path.join(dir, "empty.env");
  const emptyConfig = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(emptyConfig, "{}\n");

  const script = `
    const base = process.env.SM_MODULE_BASE;
    const shared = await import(base.replace(/server\\/dist\\/$/, "shared/dist/index.js"));
    const { getDisplayConfig, saveDisplayConfig } = await import(base + "display-config.js");

    const defaults = getDisplayConfig();
    const saved = saveDisplayConfig({
      ...defaults,
      themes: [
        {
          id: "evening",
          name: "Evening",
          fontFamily: '"Lora", Georgia, serif',
          textColor: "#fef3c7",
          textScale: 1.2,
          lowerThirdFontFamily: '"Lora", Georgia, serif',
          lowerThirdTextScale: 1.3,
        },
        {
          id: "invalid",
          name: "",
          fontFamily: "",
          textColor: "not-a-colour",
          textScale: 9,
          lowerThirdFontFamily: "",
          lowerThirdTextScale: 9,
        },
      ],
    });
    const parsed = shared.displayOutputSchema.safeParse({
      id: "themed",
      label: "Themed",
      template: "main",
      themeId: "evening",
    });
    console.log(JSON.stringify({
      defaultCount: defaults.themes.length,
      defaultIds: defaults.themes.map((theme) => theme.id),
      saved: saved.themes,
      parsed: parsed.success ? parsed.data.themeId : null,
      fallbackThemeId: parsed.success ? parsed.data.themeId : undefined,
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

  assert.deepEqual(data.defaultIds, ["clear", "paper", "warm", "high-contrast"]);
  assert.equal(data.saved.length, 1);
  assert.equal(data.saved[0].id, "evening");
  assert.equal(data.saved[0].textColor, "#fef3c7");
  assert.equal(data.parsed, "evening");
});
