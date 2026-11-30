import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("seeds, resolves and separates shared and local display outputs", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-outputs-"));
  const emptyEnv = path.join(dir, "empty.env");
  const emptyConfig = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(emptyConfig, "{}\n");

  const script = `
    const {
      listDisplayOutputs,
      sharedDisplayOutputs,
      createDisplayOutput,
      updateDisplayOutput,
      deleteDisplayOutput,
      resolveDisplayOutput,
      replaceSharedDisplayOutputs,
      displayOutputsMap,
    } = await import(process.env.SM_MODULE_BASE + "display-outputs.js");

    const defaults = listDisplayOutputs();
    const localBase = structuredClone(defaults.find((entry) => entry.id === "full"));
    delete localBase.scope;
    const local = createDisplayOutput(
      {
        ...localBase,
        id: "youth-full",
        label: "Youth full",
        aliases: ["youth"],
        text: {
          ...localBase.text,
          weight: 700,
          metaWeight: 600,
          footerWeight: 500,
        },
      },
      "local",
    );
    const updated = updateDisplayOutput("youth-full", { ...local, label: "Youth fullscreen" });
    const conflict = (() => {
      try {
        createDisplayOutput({ ...local, id: "youth" }, "local");
        return "no error";
      } catch (error) {
        return error.message;
      }
    })();
    const resolved = resolveDisplayOutput("youth");
    const deleted = deleteDisplayOutput("youth-full");

    const customShared = {
      ...structuredClone(defaults.find((entry) => entry.id === "full")),
      id: "main",
      label: "Main output",
      aliases: ["broadcast"],
    };
    delete customShared.scope;
    replaceSharedDisplayOutputs([customShared]);
    const afterReplace = listDisplayOutputs();
    const shared = sharedDisplayOutputs();
    const maps = displayOutputsMap();

    console.log(JSON.stringify({
      defaultCount: defaults.length,
      defaultScopes: [...new Set(defaults.map((entry) => entry.scope))],
      fullImageHeight: defaults.find((entry) => entry.id === "full")?.image.maxHeightPercent,
      stagePreviews: Object.fromEntries(
        defaults.map((entry) => [entry.id, entry.stagePreviews]),
      ),
      friendlyNames: Object.fromEntries(
        defaults.map((entry) => [entry.id, entry.friendlyName]),
      ),
      songFiles: Object.fromEntries(
        defaults.map((entry) => [entry.id, entry.files]),
      ),
      showIn: Object.fromEntries(
        defaults.map((entry) => [entry.id, entry.showIn]),
      ),
      defaultAliases: defaults.map((entry) => entry.aliases),
      local: { id: local.id, scope: local.scope },
      localText: local.text,
      updatedLabel: updated.label,
      conflict,
      resolvedId: resolved?.id ?? null,
      deleted,
      afterReplace: afterReplace.map((entry) => ({ id: entry.id, scope: entry.scope })),
      sharedCount: shared.length,
      sharedHasScope: Object.prototype.hasOwnProperty.call(shared[0] ?? {}, "scope"),
      mapKeys: Object.keys(maps),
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

  assert.equal(data.defaultCount, 5);
  assert.deepEqual(data.defaultScopes, ["shared"]);
  assert.equal(data.fullImageHeight, 100);
  assert.deepEqual(data.stagePreviews, {
    lowerthird: false,
    "two-thirds": false,
    full: false,
    stage: true,
    chords: true,
  });
  assert.deepEqual(data.friendlyNames, {
    lowerthird: "Lower-third lyrics",
    "two-thirds": "Centered two-thirds",
    full: "Full screen",
    stage: "Stage monitor",
    chords: "Chord charts",
  });
  for (const files of Object.values(data.songFiles)) {
    assert.deepEqual(files, {
      enabled: false,
      primary: "lead_sheet",
      fallback: "chords",
    });
  }
  for (const showIn of Object.values(data.showIn)) {
    assert.deepEqual(showIn, {
      livePreviews: true,
      outputsMenu: true,
      musicians: true,
    });
  }
  assert.deepEqual(data.defaultAliases, [[], [], [], [], []]);
  assert.deepEqual(data.local, { id: "youth-full", scope: "local" });
  assert.equal(data.localText.weight, 700);
  assert.equal(data.localText.metaWeight, 600);
  assert.equal(data.localText.footerWeight, 500);
  assert.equal(data.updatedLabel, "Youth fullscreen");
  assert.match(data.conflict, /already in use: youth/);
  assert.equal(data.resolvedId, "youth-full");
  assert.equal(data.deleted, true);
  assert.deepEqual(data.afterReplace, [{ id: "main", scope: "shared" }]);
  assert.equal(data.sharedCount, 1);
  assert.equal(data.sharedHasScope, false);
  assert.deepEqual(data.mapKeys, ["main"]);
});

test("applies Stage and Chords template defaults to file outputs created from Full", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-outputs-template-defaults-"));
  const emptyEnv = path.join(dir, "empty.env");
  const emptyConfig = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(emptyConfig, "{}\n");

  const script = `
    const base = process.env.SM_MODULE_BASE;
    const { db } = await import(base + "db.js");
    const { DEFAULT_DISPLAY_OUTPUTS } = await import("@sm/shared");
    const now = new Date().toISOString();
    const insert = db.prepare(
      "INSERT INTO display_outputs (id, label, template, scope, sort_order, config_json, created_at, updated_at) VALUES (?, ?, ?, 'shared', ?, ?, ?, ?)",
    );
    const full = structuredClone(DEFAULT_DISPLAY_OUTPUTS.find((entry) => entry.id === "full"));
    delete full.scope;
    const fileOutput = (id, label, template, overrides = {}) => ({
      ...structuredClone(full),
      id,
      label,
      template,
      files: { enabled: true, primary: "lead_sheet", fallback: "chords" },
      ...overrides,
    });
    const outputs = [
      fileOutput("lead-sheets", "Lead sheets", "stage"),
      fileOutput("score", "Score", "chords"),
      fileOutput("custom-stage", "Custom stage", "stage", {
        content: { ...full.content, showChords: true },
      }),
    ];
    outputs.forEach((output, index) => {
      insert.run(output.id, output.label, output.template, index, JSON.stringify(output), now, now);
    });
    const {
      listDisplayOutputs,
      replaceSharedDisplayOutputs,
      applyTemplateDefaultsToFileOutputs,
    } = await import(base + "display-outputs.js");
    const summarize = (output) => ({
      pages: output.content.pages,
      showMeta: output.content.showMeta,
      showSectionLabels: output.content.showSectionLabels,
      showChords: output.content.showChords,
      showSplitWords: output.content.showSplitWords,
      align: output.layout.align,
    });
    const migrated = listDisplayOutputs();
    // Simulate a Git pull that restores the old shared definition, then check
    // that the fix is applied again.
    replaceSharedDisplayOutputs([structuredClone(outputs[0])]);
    applyTemplateDefaultsToFileOutputs();
    const afterReplace = listDisplayOutputs()[0];
    console.log(JSON.stringify({
      initial: Object.fromEntries(migrated.map((output) => [output.id, summarize(output)])),
      afterReplace: summarize(afterReplace),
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
  assert.deepEqual(data.initial, {
    "lead-sheets": {
      pages: "upcoming",
      showMeta: true,
      showSectionLabels: true,
      showChords: false,
      showSplitWords: false,
      align: "left",
    },
    score: {
      pages: "upcoming",
      showMeta: true,
      showSectionLabels: true,
      showChords: true,
      showSplitWords: true,
      align: "center",
    },
    "custom-stage": {
      pages: "current",
      showMeta: false,
      showSectionLabels: false,
      showChords: true,
      showSplitWords: false,
      align: "center",
    },
  });
  assert.deepEqual(data.afterReplace, {
    pages: "upcoming",
    showMeta: true,
    showSectionLabels: true,
    showChords: false,
    showSplitWords: false,
    align: "left",
  });
});

test("enables previews for existing Stage and Chords outputs once", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-outputs-preview-migration-"));
  const emptyEnv = path.join(dir, "empty.env");
  const emptyConfig = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(emptyConfig, "{}\n");

  const script = `
    const base = process.env.SM_MODULE_BASE;
    const { db } = await import(base + "db.js");
    const { DEFAULT_DISPLAY_OUTPUTS } = await import("@sm/shared");
    const now = new Date().toISOString();
    const insert = db.prepare(
      "INSERT INTO display_outputs (id, label, template, scope, sort_order, config_json, created_at, updated_at) VALUES (?, ?, ?, 'shared', ?, ?, ?, ?)",
    );
    ["stage", "chords"].forEach((id, index) => {
      const output = {
        ...structuredClone(DEFAULT_DISPLAY_OUTPUTS.find((entry) => entry.id === id)),
        stagePreviews: false,
      };
      insert.run(id, output.label, output.template, index, JSON.stringify(output), now, now);
    });
    const { listDisplayOutputs } = await import(base + "display-outputs.js");
    console.log(JSON.stringify(listDisplayOutputs().map((output) => ({
      id: output.id,
      stagePreviews: output.stagePreviews,
    }))));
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
  assert.deepEqual(JSON.parse(result.stdout), [
    { id: "stage", stagePreviews: true },
    { id: "chords", stagePreviews: true },
  ]);
});
