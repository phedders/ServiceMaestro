import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("stores and updates image/video rotation degrees on set-list items", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-setlist-rotation-"));
  const emptyEnv = path.join(dir, "empty.env");
  const config = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(config, "{}\n");

  const script = `
    const { default: Fastify } = await import("fastify");
    const base = process.env.SM_MODULE_BASE;
    const { db } = await import(base + "db.js");
    const { createSession } = await import(base + "auth.js");
    const { COOKIE_NAME } = await import(base + "config.js");
    const { setlistRoutes } = await import(base + "routes/setlists.js");
    const admin = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
    const { token } = createSession(admin.id);
    const cookie = COOKIE_NAME + "=" + token;
    const now = new Date().toISOString();
    db.prepare(
      "INSERT INTO setlists (id, name, service_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    ).run("rot-set", "Rotation", "2026-12-14", now, now);

    const app = Fastify();
    await app.register(setlistRoutes);
    const call = async (method, url, body) => {
      const response = await app.inject({
        method,
        url,
        headers: body
          ? { cookie, "content-type": "application/json" }
          : { cookie },
        ...(body ? { payload: JSON.stringify(body) } : {}),
      });
      return { status: response.statusCode, body: JSON.parse(response.body) };
    };

    const added = await call("POST", "/api/setlists/rot-set/items", {
      kind: "image",
      title: "Rotated image",
      content: "photo.jpg",
      rotation: 135,
    });
    const itemId = added.body.setlist.items[0].id;
    const updated = await call("PATCH", "/api/setlists/rot-set/items/" + itemId, {
      rotation: -45,
    });

    console.log(JSON.stringify({
      added: added.body.setlist.items[0],
      updated: updated.body.setlist.items[0],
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
  assert.equal(data.added.rotation, 135);
  assert.equal(data.updated.rotation, -45);
  assert.equal(data.updated.kind, "image");
});
