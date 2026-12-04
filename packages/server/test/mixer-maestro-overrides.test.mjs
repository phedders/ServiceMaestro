import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("uses and lists per-user Mixer Maestro grant overrides", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-mixer-overrides-"));
  const emptyEnv = path.join(dir, "empty.env");
  const config = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(config, "{}\n");

  const script = `
    const base = process.env.SM_MODULE_BASE;
    const { db } = await import(base + "db.js");
    const {
      getUserById,
      listUserManagementEntries,
      mapUser,
    } = await import(base + "users.js");
    const now = new Date().toISOString();
    const insert = db.prepare(
      "INSERT INTO users (id, username, password_hash, role, permissions_json, read_permissions_json, mixer_maestro_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    );
    const override = {
      main: "admin",
      flows: "none",
      mixer: "view",
      proxy: "control",
      surfaces: "admin",
    };
    insert.run(
      "operator-override",
      "operator-override",
      "x",
      "operator",
      JSON.stringify({ live: true }),
      null,
      JSON.stringify(override),
      now,
    );
    insert.run(
      "operator-invalid",
      "operator-invalid",
      "x",
      "operator",
      JSON.stringify({ live: true }),
      null,
      JSON.stringify({ main: "admin" }),
      now,
    );
    const adminId = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get().id;
    db.prepare("UPDATE users SET mixer_maestro_json = ? WHERE id = ?").run(
      JSON.stringify(override),
      adminId,
    );

    const overrideUser = mapUser(getUserById("operator-override"));
    const invalidUser = mapUser(getUserById("operator-invalid"));
    const admin = mapUser(getUserById(adminId));
    const entry = listUserManagementEntries().find((user) => user.id === "operator-override");

    console.log(JSON.stringify({
      overrideUser: overrideUser.mixerMaestro,
      invalidUser: invalidUser.mixerMaestro,
      admin: admin.mixerMaestro,
      entryMixerMaestro: entry.mixerMaestro,
      entryOverride: entry.mixerMaestroOverride,
    }));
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

  assert.deepEqual(data.overrideUser, {
    main: "admin",
    flows: "none",
    mixer: "view",
    proxy: "control",
    surfaces: "admin",
  });
  assert.deepEqual(data.invalidUser, {
    main: "view",
    flows: "view",
    mixer: "control",
    proxy: "none",
    surfaces: "control",
  });
  assert.deepEqual(data.admin, {
    main: "admin",
    flows: "admin",
    mixer: "admin",
    proxy: "admin",
    surfaces: "admin",
  });
  assert.deepEqual(data.entryMixerMaestro, data.overrideUser);
  assert.deepEqual(data.entryOverride, data.overrideUser);

  fs.rmSync(dir, { recursive: true, force: true });
});
