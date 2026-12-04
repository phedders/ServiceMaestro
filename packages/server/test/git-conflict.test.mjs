import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("classifies Git divergence and push rejection errors as conflicts", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-git-conflict-"));
  const emptyEnv = path.join(dir, "empty.env");
  const config = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(config, "{}\n");

  const script = `
    const { isGitConflictError } = await import(process.env.SM_MODULE_BASE + "git-store.js");
    const samples = {
      nonFastForward: "! [rejected] main -> main (non-fast-forward)",
      fetchFirst: "Updates were rejected because the tip of your current branch is behind",
      mergeConflict: "CONFLICT (content): Merge conflict in songs/abc.json",
      wouldOverwrite: "error: Your local changes would be overwritten by merge",
      network: "fatal: unable to access remote: Could not resolve host: example.invalid",
      auth: "fatal: Authentication failed for 'https://example.invalid/repo.git/'",
    };
    console.log(JSON.stringify(Object.fromEntries(
      Object.entries(samples).map(([key, value]) => [key, isGitConflictError(value)])
    )));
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

  assert.equal(data.nonFastForward, true);
  assert.equal(data.fetchFirst, true);
  assert.equal(data.mergeConflict, true);
  assert.equal(data.wouldOverwrite, true);
  assert.equal(data.network, false);
  assert.equal(data.auth, false);

  fs.rmSync(dir, { recursive: true, force: true });
});
