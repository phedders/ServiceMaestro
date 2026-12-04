import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

function runScript(script, env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-mixer-maestro-"));
  const emptyEnv = path.join(dir, "empty.env");
  const config = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(config, "{}\n");
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      SM_ENV_FILE: emptyEnv,
      SM_CONFIG_FILE: config,
      SM_DATA_DIR: dir,
      SM_GIT_ENABLED: "false",
      SM_MODULE_BASE: moduleBase,
      ...env,
    },
  });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test("mints Mixer Maestro assertions and derives grants", () => {
  const data = runScript(
    `
    import { createHmac } from "node:crypto";
    import Fastify from "fastify";
    const base = process.env.SM_MODULE_BASE;
    const { db } = await import(base + "db.js");
    const { createSession } = await import(base + "auth.js");
    const { COOKIE_NAME } = await import(base + "config.js");
    const { getUserById, mapUser } = await import(base + "users.js");
    const { createMixerMaestroAssertion } = await import(base + "mixer-maestro-assertion.js");
    const { mixerMaestroRoutes } = await import(base + "routes/mixer-maestro.js");

    const now = new Date().toISOString();
    const insert = db.prepare(
      "INSERT INTO users (id, username, password_hash, role, permissions_json, read_permissions_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    );
    insert.run("editor-1", "editor-1", "x", "editor", null, null, now);
    insert.run("operator-1", "operator-1", "x", "operator", null, null, now);
    insert.run("musician-1", "musician-1", "x", "musician", null, null, now);
    insert.run("viewer-1", "viewer-1", "x", "viewer", null, null, now);
    insert.run(
      "restricted-1",
      "restricted-1",
      "x",
      "operator",
      JSON.stringify({ live: true }),
      JSON.stringify({ live: false }),
      now,
    );

    const admin = mapUser(getUserById(db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get().id));
    const editor = mapUser(getUserById("editor-1"));
    const operator = mapUser(getUserById("operator-1"));
    const musician = mapUser(getUserById("musician-1"));
    const viewer = mapUser(getUserById("viewer-1"));
    const restricted = mapUser(getUserById("restricted-1"));

    const assertion = createMixerMaestroAssertion(admin);
    const [headerPart, payloadPart, signaturePart] = assertion.token.split(".");
    const header = JSON.parse(Buffer.from(headerPart, "base64url").toString("utf8"));
    const claims = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8"));
    const expectedSignature = createHmac("sha256", process.env.SM_MIXER_MAESTRO_SECRET)
      .update(headerPart + "." + payloadPart)
      .digest("base64url");

    const session = createSession(admin.id);
    const app = Fastify();
    await app.register(mixerMaestroRoutes);
    const authorized = await app.inject({
      method: "POST",
      url: "/api/auth/mixer-maestro/assertion",
      headers: { cookie: COOKIE_NAME + "=" + session.token },
    });
    const unauthorized = await app.inject({
      method: "POST",
      url: "/api/auth/mixer-maestro/assertion",
    });
    await app.close();

    console.log(JSON.stringify({
      grants: {
        admin: admin.mixerMaestro,
        editor: editor.mixerMaestro,
        operator: operator.mixerMaestro,
        musician: musician.mixerMaestro,
        viewer: viewer.mixerMaestro,
        restricted: restricted.mixerMaestro,
      },
      header,
      claims,
      signatureValid: signaturePart === expectedSignature,
      expiresAt: assertion.expiresAt,
      authorizedStatus: authorized.statusCode,
      authorizedCacheControl: authorized.headers["cache-control"],
      authorizedToken: JSON.parse(authorized.body).token,
      authorizedHeaderToken: authorized.headers["x-mixer-maestro-assertion"],
      authorizedExpires: authorized.headers["x-mixer-maestro-expires"],
      unauthorizedStatus: unauthorized.statusCode,
    }));
  `,
    { SM_MIXER_MAESTRO_SECRET: "test-mixer-secret" },
  );

  assert.deepEqual(data.grants.admin, {
    main: "admin",
    flows: "admin",
    mixer: "admin",
    proxy: "admin",
    surfaces: "admin",
  });
  assert.deepEqual(data.grants.editor, {
    main: "view",
    flows: "view",
    mixer: "control",
    proxy: "view",
    surfaces: "control",
  });
  assert.deepEqual(data.grants.operator, {
    main: "view",
    flows: "view",
    mixer: "control",
    proxy: "none",
    surfaces: "control",
  });
  assert.deepEqual(data.grants.musician, {
    main: "view",
    flows: "view",
    mixer: "view",
    proxy: "none",
    surfaces: "view",
  });
  assert.deepEqual(data.grants.viewer, data.grants.musician);
  assert.equal(data.grants.restricted.mixer, "view");
  assert.equal(data.grants.restricted.surfaces, "view");

  assert.equal(data.header.alg, "HS256");
  assert.equal(data.claims.iss, "service-maestro");
  assert.equal(data.claims.aud, "mixer-maestro");
  assert.equal(data.claims.username, "admin");
  assert.ok(data.claims.jti);
  assert.ok(data.claims.exp > data.claims.iat);
  assert.equal(data.signatureValid, true);
  assert.ok(data.expiresAt);
  assert.equal(data.authorizedStatus, 200);
  assert.match(data.authorizedCacheControl, /no-store/);
  assert.equal(data.authorizedToken.split(".").length, 3);
  assert.equal(data.authorizedHeaderToken, data.authorizedToken);
  assert.ok(data.authorizedExpires);
  assert.equal(data.unauthorizedStatus, 401);
});

test("returns 503 when Mixer Maestro assertions are not configured", () => {
  const data = runScript(`
    import Fastify from "fastify";
    const base = process.env.SM_MODULE_BASE;
    const { db } = await import(base + "db.js");
    const { createSession } = await import(base + "auth.js");
    const { COOKIE_NAME } = await import(base + "config.js");
    const { mixerMaestroRoutes } = await import(base + "routes/mixer-maestro.js");
    const adminId = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get().id;
    const session = createSession(adminId);
    const app = Fastify();
    await app.register(mixerMaestroRoutes);
    const response = await app.inject({
      method: "POST",
      url: "/api/auth/mixer-maestro/assertion",
      headers: { cookie: COOKIE_NAME + "=" + session.token },
    });
    await app.close();
    console.log(JSON.stringify({ status: response.statusCode, body: JSON.parse(response.body) }));
  `);

  assert.equal(data.status, 503);
  assert.match(data.body.error, /not configured/i);
});
