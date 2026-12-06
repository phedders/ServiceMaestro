import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("first-use password changes are tracked and block other APIs", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-must-change-"));
  const emptyEnv = path.join(dir, "empty.env");
  const emptyConfig = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(emptyConfig, "{}\n");

  const script = `
    const base = process.env.SM_MODULE_BASE;
    const { db } = await import(base + "db.js");
    const { getUserById, mapUser } = await import(base + "users.js");
    const { createSession, requireAuth } = await import(base + "auth.js");

    const now = new Date().toISOString();
    db.prepare(
      "INSERT INTO users (id, username, password_hash, role, permissions_json, must_change_password, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run("new-user", "new-user", "x", "operator", null, 1, now);

    const mapped = mapUser(getUserById("new-user"));
    const session = createSession("new-user");
    const request = {
      headers: { cookie: "sm_session=" + session.token },
      url: "/api/songs",
    };
    const reply = {
      status: 0,
      body: null,
      code(value) {
        this.status = value;
        return this;
      },
      send(value) {
        this.body = value;
        return this;
      },
    };
    await requireAuth(request, reply);

    const allowedReply = {
      status: 0,
      body: null,
      code(value) {
        this.status = value;
        return this;
      },
      send(value) {
        this.body = value;
        return this;
      },
    };
    await requireAuth(
      {
        headers: { cookie: "sm_session=" + session.token },
        url: "/api/auth/password",
      },
      allowedReply,
    );

    db.prepare("UPDATE users SET must_change_password = 0 WHERE id = ?").run("new-user");
    const after = mapUser(getUserById("new-user"));

    console.log(JSON.stringify({
      mapped: mapped.mustChangePassword,
      blockedStatus: reply.status,
      blockedCode: reply.body && reply.body.code,
      allowedStatus: allowedReply.status,
      after: after.mustChangePassword,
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

  assert.equal(data.mapped, true);
  assert.equal(data.blockedStatus, 403);
  assert.equal(data.blockedCode, "password-change-required");
  assert.equal(data.allowedStatus, 0);
  assert.equal(data.after, false);
});
