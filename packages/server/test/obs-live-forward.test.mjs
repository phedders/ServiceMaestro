import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("live page commands are forwarded to OBS while the transport toggle is active", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-obs-forward-"));
  const emptyEnv = path.join(dir, "empty.env");
  const config = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(config, "{}\n");
  fs.mkdirSync(path.join(dir, "fonts"));
  fs.mkdirSync(path.join(dir, "images"));

  const script = `
    import { createHash } from "node:crypto";
    import { WebSocketServer } from "ws";
    const base = process.env.SM_MODULE_BASE;
    const { default: Fastify } = await import("fastify");
    const { db } = await import(base + "db.js");
    const { live } = await import(base + "live.js");
    const { saveObsSettings } = await import(base + "obs-settings.js");
    const { resetObsConnection } = await import(base + "obs-control.js");
    const { saveIntegrationSettings } = await import(base + "integrations.js");
    saveIntegrationSettings({
      songSelect: "off",
      churchSuite: "off",
      mqtt: "off",
      obs: "local",
    });
    const { createSession } = await import(base + "auth.js");
    const { COOKIE_NAME } = await import(base + "config.js");
    const { liveRoutes } = await import(base + "routes/live.js");

    const PASSWORD = "websok";
    const SALT = "forward-salt";
    const CHALLENGE = "forward-challenge";
    const expected = (() => {
      const secret = createHash("sha256").update(PASSWORD + SALT).digest("base64");
      return createHash("sha256").update(secret + CHALLENGE).digest("base64");
    })();
    const requests = [];
    const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await new Promise((resolve) => wss.once("listening", resolve));
    const port = wss.address().port;
    wss.on("connection", (ws) => {
      ws.send(JSON.stringify({
        op: 0,
        d: {
          obsWebSocketVersion: "5.7.6",
          rpcVersion: 1,
          authentication: { challenge: CHALLENGE, salt: SALT },
        },
      }));
      ws.on("message", (raw) => {
        const frame = JSON.parse(raw.toString());
        if (frame.op === 1) {
          if (frame.d.authentication !== expected) {
            ws.close(4009, "Authentication failed");
            return;
          }
          ws.send(JSON.stringify({ op: 2, d: { negotiatedRpcVersion: 1 } }));
          return;
        }
        if (frame.op !== 6) return;
        requests.push({
          requestType: frame.d.requestType,
          requestData: frame.d.requestData,
        });
        ws.send(JSON.stringify({
          op: 7,
          d: {
            requestType: frame.d.requestType,
            requestId: frame.d.requestId,
            requestStatus: { result: true, code: 100 },
            responseData: {},
          },
        }));
      });
    });
    saveObsSettings({
      host: "127.0.0.1:" + port,
      protocol: "ws",
      password: PASSWORD,
      sourceNameOverride: false,
    });

    const now = new Date().toISOString();
    db.prepare(
      "INSERT INTO setlists (id, name, service_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    ).run("setlist-obs", "OBS service", "2026-12-01", now, now);
    db.prepare(
      "INSERT INTO setlist_items (id, setlist_id, position, kind, title, content) VALUES (?, ?, ?, ?, ?, ?)",
    ).run(
      "item-obs",
      "setlist-obs",
      0,
      "text",
      "Presentation",
      "First page\\nSecond line\\nThird line\\nFourth line\\nFifth line\\nSixth line",
    );
    live.start("setlist-obs", "live");

    const admin = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
    const { token } = createSession(admin.id);
    const cookie = COOKIE_NAME + "=" + token;
    const app = Fastify();
    await app.register(liveRoutes);
    const command = async (body) => {
      const response = await app.inject({
        method: "POST",
        url: "/api/live/command",
        headers: { cookie },
        payload: body,
      });
      return {
        status: response.statusCode,
        body: JSON.parse(response.body),
      };
    };

    const remote = async (direction) => {
      const response = await app.inject({
        method: "POST",
        url: "/api/live/r-" + direction,
        headers: { cookie },
      });
      return {
        status: response.statusCode,
        body: JSON.parse(response.body),
      };
    };

    const before = live.getState();
    const toggle = await command({ type: "obsForward", value: true });
    // With Forward to OBS-Browser enabled, the remote clicker endpoints follow
    // OBS even while R-Clicker 2 is set to SM.
    const rNextForced = await remote("next");
    const afterRNextForced = live.getState();
    const rPrevForced = await remote("prev");
    const afterRPrevForced = live.getState();
    const forwarded = await command({ type: "page", delta: 1 });
    const afterForward = live.getState();
    const off = await command({ type: "obsForward", value: false });
    const local = await command({ type: "page", delta: 1 });
    const afterLocal = live.getState();
    const obsTarget = await command({ type: "rClickerTarget", value: "obs" });
    const rNextObs = await remote("next");
    const afterRNextObs = live.getState();
    const rPrevObs = await remote("prev");
    const afterRPrevObs = live.getState();
    const smTarget = await command({ type: "rClickerTarget", value: "sm" });
    const rPrevSm = await remote("prev");
    const afterRPrevSm = live.getState();
    const rNextSm = await remote("next");
    const afterRNextSm = live.getState();

    live.stop();
    resetObsConnection();
    await app.close();
    await new Promise((resolve) => wss.close(resolve));

    console.log(JSON.stringify({
      before: { pageIndex: before.pageIndex, pageCount: before.pageCount },
      toggle: toggle.body.state.obsForward,
      forwardedStatus: forwarded.status,
      afterForward: {
        pageIndex: afterForward.pageIndex,
        obsForward: afterForward.obsForward,
      },
      rNextForced: { status: rNextForced.status, pageIndex: afterRNextForced.pageIndex },
      rPrevForced: { status: rPrevForced.status, pageIndex: afterRPrevForced.pageIndex },
      off: off.body.state.obsForward,
      localStatus: local.status,
      afterLocal: {
        pageIndex: afterLocal.pageIndex,
        obsForward: afterLocal.obsForward,
      },
      obsTarget: obsTarget.body.state.rClickerTarget,
      rNextObs: { status: rNextObs.status, pageIndex: afterRNextObs.pageIndex },
      rPrevObs: { status: rPrevObs.status, pageIndex: afterRPrevObs.pageIndex },
      smTarget: smTarget.body.state.rClickerTarget,
      rPrevSm: { status: rPrevSm.status, pageIndex: afterRPrevSm.pageIndex },
      rNextSm: { status: rNextSm.status, pageIndex: afterRNextSm.pageIndex },
      requests,
    }));
  `;

  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      SM_ENV_FILE: emptyEnv,
      SM_CONFIG_FILE: config,
      SM_DATA_DIR: dir,
      SM_FONTS_DIR: path.join(dir, "fonts"),
      SM_IMAGES_DIR: path.join(dir, "images"),
      SM_GIT_ENABLED: "false",
      SM_SSL_ENABLED: "false",
      SM_MODULE_BASE: moduleBase,
    },
    timeout: 30_000,
  });
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);

  assert.equal(data.toggle, true);
  assert.equal(data.forwardedStatus, 200);
  assert.equal(data.afterForward.obsForward, true);
  assert.equal(data.afterForward.pageIndex, data.before.pageIndex);
  assert.equal(data.rNextForced.status, 200);
  assert.equal(data.rNextForced.pageIndex, data.before.pageIndex);
  assert.equal(data.rPrevForced.status, 200);
  assert.equal(data.rPrevForced.pageIndex, data.before.pageIndex);
  assert.equal(data.off, false);
  assert.equal(data.localStatus, 200);
  assert.equal(data.afterLocal.obsForward, false);
  assert.equal(data.afterLocal.pageIndex, 1);

  assert.equal(data.obsTarget, "obs");
  assert.equal(data.rNextObs.status, 200);
  assert.equal(data.rNextObs.pageIndex, 1);
  assert.equal(data.rPrevObs.status, 200);
  assert.equal(data.rPrevObs.pageIndex, 1);
  assert.equal(data.smTarget, "sm");
  assert.equal(data.rPrevSm.status, 200);
  assert.equal(data.rPrevSm.pageIndex, 0);
  assert.equal(data.rNextSm.status, 200);
  assert.equal(data.rNextSm.pageIndex, 1);

  assert.equal(data.requests.length, 5);
  for (const request of data.requests) {
    assert.equal(request.requestType, "CallVendorRequest");
    assert.equal(request.requestData.vendorName, "obs-browser-hid");
    assert.equal(request.requestData.requestType, "SendKey");
    assert.equal(request.requestData.requestData.sourceName, "current");
  }
  assert.deepEqual(
    data.requests.map((request) => request.requestData.requestData.key),
    ["Right", "Left", "Right", "Right", "Left"],
  );

  fs.rmSync(dir, { recursive: true, force: true });
});
