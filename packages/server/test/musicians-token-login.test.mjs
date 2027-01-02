import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("creates, uses and revokes single-token musicians logins", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-musicians-token-"));
  const emptyEnv = path.join(dir, "empty.env");
  const config = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(config, "{}\n");

  const script = `
    const { default: Fastify } = await import("fastify");
    const { default: cookie } = await import("@fastify/cookie");
    const base = process.env.SM_MODULE_BASE;
    const { db } = await import(base + "db.js");
    const { createSession } = await import(base + "auth.js");
    const { COOKIE_NAME } = await import(base + "config.js");
    const { authRoutes } = await import(base + "routes/auth.js");
    const { userRoutes } = await import(base + "routes/users.js");
    const { setlistRoutes } = await import(base + "routes/setlists.js");

    const admin = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
    const adminCookie = COOKIE_NAME + "=" + createSession(admin.id).token;
    const app = Fastify();
    await app.register(cookie);
    await app.register(authRoutes);
    await app.register(userRoutes);
    await app.register(setlistRoutes);

    const request = async (method, url, cookie, payload) => {
      const response = await app.inject({
        method,
        url,
        headers: {
          ...(cookie ? { cookie } : {}),
          ...(payload ? { "content-type": "application/json" } : {}),
        },
        ...(payload ? { payload: JSON.stringify(payload) } : {}),
      });
      let body = null;
      try {
        body = response.body ? JSON.parse(response.body) : null;
      } catch {
        body = response.body;
      }
      return {
        status: response.statusCode,
        body,
        headers: response.headers,
      };
    };

    const created = await request("POST", "/api/auth/musicians-tokens", adminCookie, {
      label: "Sunday band",
      baseUrl: "https://musicians.example.test:8082/",
      expiresInDays: 7,
    });
    const token = created.body?.token?.token ?? "";
    const listed = await request("GET", "/api/auth/musicians-tokens", adminCookie);
    const users = await request("GET", "/api/users", adminCookie);

    const login = await request("GET", "/auth/musicians?token=" + encodeURIComponent(token));
    const rawCookie = login.headers["set-cookie"];
    const cookieHeader = Array.isArray(rawCookie) ? rawCookie[0] : rawCookie ?? "";
    const musiciansCookie = cookieHeader.split(";")[0];
    const me = await request("GET", "/api/auth/me", musiciansCookie);
    const readSetlists = await request("GET", "/api/setlists", musiciansCookie);
    const writeSetlists = await request("POST", "/api/setlists", musiciansCookie, {
      name: "Not allowed",
      serviceDate: "2027-01-03",
    });
    const invalid = await request("GET", "/auth/musicians?token=wrong-token");
    const revoked = await request(
      "DELETE",
      "/api/auth/musicians-tokens/" + created.body.token.id,
      adminCookie,
    );
    const afterRevoke = await request("GET", "/auth/musicians?token=" + encodeURIComponent(token));
    const afterRevokeMe = await request("GET", "/api/auth/me", musiciansCookie);

    console.log(JSON.stringify({
      createdStatus: created.status,
      label: created.body.token.label,
      baseUrl: created.body.token.baseUrl,
      path: created.body.token.path,
      listedCount: listed.body.tokens.length,
      listedPath: listed.body.tokens[0]?.path,
      listedBaseUrl: listed.body.tokens[0]?.baseUrl,
      visibleUsers: users.body.users.map((user) => user.username),
      loginStatus: login.status,
      loginLocation: login.headers.location,
      hasCookie: musiciansCookie.startsWith("sm_session="),
      me: me.body?.user && {
        role: me.body.user.role,
        readSongs: me.body.user.readPermissions.songs,
        readSetlists: me.body.user.readPermissions.setlists,
        readSettings: me.body.user.readPermissions.settings,
        writeSongs: me.body.user.permissions.songs,
        writeSetlists: me.body.user.permissions.setlists,
      },
      readSetlistsStatus: readSetlists.status,
      writeSetlistsStatus: writeSetlists.status,
      invalidStatus: invalid.status,
      revokeStatus: revoked.status,
      afterRevokeStatus: afterRevoke.status,
      afterRevokeMeStatus: afterRevokeMe.status,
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
      SM_SSL_ENABLED: "false",
      SM_MODULE_BASE: moduleBase,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);

  assert.equal(data.createdStatus, 201);
  assert.equal(data.label, "Sunday band");
  assert.equal(data.baseUrl, "https://musicians.example.test:8082");
  assert.ok(data.path.startsWith("/auth/musicians?token="));
  assert.equal(data.listedCount, 1);
  assert.equal(data.listedPath, data.path);
  assert.equal(data.listedBaseUrl, "https://musicians.example.test:8082");
  assert.equal(data.visibleUsers.some((name) => name.startsWith("musicians-")), false);
  assert.equal(data.loginStatus, 302);
  assert.equal(data.loginLocation, "/musicians");
  assert.equal(data.hasCookie, true);
  assert.deepEqual(data.me, {
    role: "musician",
    readSongs: true,
    readSetlists: true,
    readSettings: false,
    writeSongs: false,
    writeSetlists: false,
  });
  assert.equal(data.readSetlistsStatus, 200);
  assert.equal(data.writeSetlistsStatus, 403);
  assert.equal(data.invalidStatus, 401);
  assert.equal(data.revokeStatus, 200);
  assert.equal(data.afterRevokeStatus, 401);
  assert.equal(data.afterRevokeMeStatus, 401);
});
