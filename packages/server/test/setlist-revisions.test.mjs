import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("revision stats, diff and revert, and unique set-list names", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-setlist-revisions-"));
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
    const { live } = await import(base + "live.js");
    const { setlistRoutes } = await import(base + "routes/setlists.js");

    const admin = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
    const { token } = createSession(admin.id);
    const cookie = COOKIE_NAME + "=" + token;
    const now = new Date().toISOString();

    db.prepare(
      "INSERT INTO songs (id, title, lyrics, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    ).run("rev-song-1", "Alpha", "alpha line", now, now);
    db.prepare(
      "INSERT INTO songs (id, title, lyrics, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    ).run("rev-song-2", "Bravo", "bravo line", now, now);
    db.prepare(
      "INSERT INTO setlists (id, name, service_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    ).run("rev-set", "Sunday Service", "2026-12-13", now, now);
    db.prepare(
      "INSERT INTO setlist_items (id, setlist_id, position, kind, song_id, title, max_lines) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run("rev-item-1", "rev-set", 0, "song", "rev-song-1", "Alpha", 4);
    db.prepare(
      "INSERT INTO setlist_items (id, setlist_id, position, kind, title, content, text_format, max_lines) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).run("rev-item-2", "rev-set", 1, "text", "Welcome", "Welcome all", "text", 4);

    const revision1 = live.publish("rev-set", admin.id);
    db.prepare("UPDATE setlist_items SET content = ? WHERE id = ?").run(
      "Welcome everyone",
      "rev-item-2",
    );
    db.prepare(
      "INSERT INTO setlist_items (id, setlist_id, position, kind, song_id, title, max_lines) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run("rev-item-3", "rev-set", 2, "song", "rev-song-2", "Bravo", 4);
    live.publish("rev-set", admin.id);

    const app = Fastify();
    await app.register(setlistRoutes);
    const request = async (method, url, body) => {
      const response = await app.inject({
        method,
        url,
        headers: body
          ? { cookie, "content-type": "application/json" }
          : { cookie },
        ...(body ? { payload: JSON.stringify(body) } : {}),
      });
      return {
        status: response.statusCode,
        body: response.body ? JSON.parse(response.body) : null,
      };
    };

    const detailBefore = await request(
      "GET",
      "/api/setlists/rev-set/revisions/" + revision1.id,
    );
    const reverted = await request(
      "POST",
      "/api/setlists/rev-set/revisions/" + revision1.id + "/revert",
    );
    const detailAfter = await request(
      "GET",
      "/api/setlists/rev-set/revisions/" + revision1.id,
    );

    const duplicateCreate = await request("POST", "/api/setlists", {
      name: "  sunday service ",
      serviceDate: "2026-12-20",
    });
    const created = await request("POST", "/api/setlists", {
      name: "Christmas Eve",
      serviceDate: "2026-12-24",
    });
    const duplicateRename = await request("PATCH", "/api/setlists/" + created.body.setlist.id, {
      name: "SUNDAY SERVICE",
    });

    console.log(JSON.stringify({
      revision: revision1,
      detailBefore: detailBefore.body,
      reverted,
      detailAfter: detailAfter.body,
      duplicateCreate,
      createdStatus: created.status,
      created: created.body.setlist,
      duplicateRename,
      storedItems: db
        .prepare("SELECT id, position, kind, title, content FROM setlist_items WHERE setlist_id = ? ORDER BY position")
        .all("rev-set"),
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

  assert.equal(data.detailBefore.revision.revisionNo, 1);
  assert.deepEqual(
    {
      itemCount: data.detailBefore.stats.itemCount,
      songCount: data.detailBefore.stats.songCount,
      textCount: data.detailBefore.stats.textCount,
      uniqueSongCount: data.detailBefore.stats.uniqueSongCount,
    },
    { itemCount: 2, songCount: 1, textCount: 1, uniqueSongCount: 1 },
  );
  assert.ok(data.detailBefore.stats.pageCount >= 2);
  assert.equal(data.detailBefore.currentStats.itemCount, 3);

  const changes = data.detailBefore.diff.map((entry) => ({
    title: entry.title,
    change: entry.change,
    fields: entry.fields,
  }));
  assert.deepEqual(changes, [
    { title: "Welcome", change: "changed", fields: ["content"] },
    { title: "Bravo", change: "added", fields: [] },
  ]);

  assert.equal(data.reverted.status, 200);
  assert.deepEqual(
    {
      revisionNo: data.reverted.body.report.revisionNo,
      restoredItems: data.reverted.body.report.restoredItems,
      removedItems: data.reverted.body.report.removedItems,
    },
    { revisionNo: 1, restoredItems: 2, removedItems: 1 },
  );
  assert.deepEqual(data.detailAfter.diff, []);
  assert.equal(data.detailAfter.stats.itemCount, 2);

  assert.deepEqual(data.storedItems, [
    {
      id: "rev-item-1",
      position: 0,
      kind: "song",
      title: "Alpha",
      content: null,
    },
    {
      id: "rev-item-2",
      position: 1,
      kind: "text",
      title: "Welcome",
      content: "Welcome all",
    },
  ]);

  assert.equal(data.duplicateCreate.status, 409);
  assert.equal(data.duplicateCreate.body.code, "setlist-name-exists");
  assert.equal(data.duplicateCreate.body.existing.id, "rev-set");
  assert.equal(data.createdStatus, 201);
  assert.equal(data.created.source, "manual");
  assert.equal(data.created.syncChurchSuite, false);
  assert.equal(data.duplicateRename.status, 409);
  assert.equal(data.duplicateRename.body.code, "setlist-name-exists");
});
