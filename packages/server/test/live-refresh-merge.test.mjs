import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("live refresh remaps preserved queue metadata and catches song edits", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-live-refresh-merge-"));
  const emptyEnv = path.join(dir, "empty.env");
  const config = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(config, "{}\n");

  const script = `
    const { default: Fastify } = await import("fastify");
    const base = process.env.SM_MODULE_BASE;
    const { db } = await import(base + "db.js");
    const { live } = await import(base + "live.js");
    const { createSession } = await import(base + "auth.js");
    const { COOKIE_NAME } = await import(base + "config.js");
    const { songRoutes } = await import(base + "routes/songs.js");
    const now = new Date().toISOString();
    const lyrics = Array.from({ length: 8 }, (_, index) => "line " + (index + 1)).join("\\n");
    for (const [id, title] of [["merge-song-a", "Song A"], ["merge-song-b", "Song B"]]) {
      db.prepare(
        "INSERT INTO songs (id, title, lyrics, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      ).run(id, title, lyrics, now, now);
    }
    db.prepare(
      "INSERT INTO setlists (id, name, service_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    ).run("merge-set", "Merge set", "2026-12-31", now, now);
    db.prepare(
      "INSERT INTO setlist_items (id, setlist_id, position, kind, song_id, title, max_lines) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run("merge-item-a", "merge-set", 0, "song", "merge-song-a", "Song A", 4);
    db.prepare(
      "INSERT INTO setlist_items (id, setlist_id, position, kind, song_id, title, max_lines) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run("merge-item-b", "merge-set", 1, "song", "merge-song-b", "Song B", 4);

    live.start("merge-set", "live");
    live.command({ type: "goto", itemIndex: 1 });
    live.command({
      type: "editPage",
      itemIndex: 1,
      pageIndex: 0,
      source: "Queue edit B\\nline",
      target: "queue",
    });
    const queuedPage = live.command({ type: "goto", pageIndex: 0 });
    const pagesBefore = queuedPage.pages.map((page) => page.html);
    const pageCountBefore = queuedPage.pageCount;

    db.prepare(
      "INSERT INTO setlist_items (id, setlist_id, position, kind, title, content, max_lines) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run("merge-item-c", "merge-set", 1, "text", "New text", "New text content", 4);
    db.prepare("UPDATE setlist_items SET position = 2 WHERE id = ?").run("merge-item-b");

    const admin = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
    const cookie = COOKIE_NAME + "=" + createSession(admin.id).token;
    const app = Fastify();
    await app.register(songRoutes);
    const emitted = [];
    const io = {
      to(room) {
        return {
          emit(event, state) {
            if (room === "control" && event === "live:snapshot") emitted.push(state);
          },
        };
      },
    };
    live.attach(io);
    const response = await app.inject({
      method: "PATCH",
      url: "/api/songs/merge-song-b",
      headers: { cookie, "content-type": "application/json" },
      payload: JSON.stringify({ lyrics: "edited song line one\\nedited song line two" }),
    });
    live.detach(io);

    const stale = live.getState();
    const refreshed = live.refreshItems();
    const after = live.getState();
    live.command({ type: "maxLines", value: 4 });
    const rebuilt = live.command({ type: "goto", pageIndex: 0 });

    console.log(JSON.stringify({
      patchStatus: response.statusCode,
      emittedCount: emitted.length,
      emittedRefreshCount: emitted.at(-1)?.refreshChangeCount ?? null,
      staleCount: stale.refreshChangeCount,
      staleItems: stale.items.map((item) => item.title),
      refreshed: {
        itemIndex: refreshed.itemIndex,
        pageIndex: refreshed.pageIndex,
        pageCount: refreshed.pageCount,
        pagesChanged:
          JSON.stringify(refreshed.pages.map((page) => page.html)) !==
          JSON.stringify(pagesBefore),
        pageItemIndexes: refreshed.pages.map((page) => page.itemIndex),
        items: refreshed.items.map((item) => item.title),
        title: refreshed.title,
      },
      pageCountBefore,
      afterCount: after.refreshChangeCount,
      rebuiltFirstSource: rebuilt.pages[0]?.source ?? null,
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

  assert.equal(data.patchStatus, 200);
  assert.ok(data.emittedCount > 0, "song edit should emit a live state update");
  assert.equal(data.emittedRefreshCount, 2);
  assert.equal(data.staleCount, 2);
  assert.deepEqual(data.staleItems, ["Song A", "Song B"]);
  assert.equal(data.refreshed.itemIndex, 2);
  assert.equal(data.refreshed.pageIndex, 0);
  assert.equal(data.refreshed.pageCount, data.pageCountBefore);
  assert.equal(data.refreshed.pagesChanged, false);
  assert.ok(data.refreshed.pageItemIndexes.every((index) => index === 2));
  assert.deepEqual(data.refreshed.items, ["Song A", "New text", "Song B"]);
  assert.equal(data.refreshed.title, "Song B");
  assert.equal(data.afterCount, 0);
  assert.equal(data.rebuiltFirstSource, "Queue edit B\nline");
});
