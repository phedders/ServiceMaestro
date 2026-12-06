import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("pages can be deleted from the live queue or persisted on the set list", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-live-page-delete-"));
  const emptyEnv = path.join(dir, "empty.env");
  const emptyConfig = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(emptyConfig, "{}\n");

  const script = `
    const base = process.env.SM_MODULE_BASE;
    const { db } = await import(base + "db.js");
    const { live } = await import(base + "live.js");
    const now = new Date().toISOString();
    const lyrics = Array.from({ length: 8 }, (_, index) => "line " + (index + 1)).join("\\n");
    db.prepare(
      "INSERT INTO songs (id, title, lyrics, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    ).run("delete-song", "Delete song", lyrics, now, now);
    db.prepare(
      "INSERT INTO setlists (id, name, service_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    ).run("delete-set", "Delete set", "2026-11-22", now, now);
    db.prepare(
      "INSERT INTO setlist_items (id, setlist_id, position, kind, song_id, title, max_lines) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run("delete-item", "delete-set", 0, "song", "delete-song", "Delete song", 4);

    const started = live.start("delete-set", "live");
    const queueDelete = live.command({
      type: "deletePage",
      itemIndex: 0,
      pageIndex: 0,
      target: "queue",
    });
    const queueRow = db
      .prepare("SELECT page_overrides_json FROM setlist_items WHERE id = ?")
      .get("delete-item");
    const restored = live.command({ type: "goto", itemIndex: 0 });
    const setlistDelete = live.command({
      type: "deletePage",
      itemIndex: 0,
      pageIndex: 1,
      target: "setlist",
    });
    const setlistRow = db
      .prepare("SELECT page_overrides_json FROM setlist_items WHERE id = ?")
      .get("delete-item");
    const emptied = live.command({
      type: "deletePage",
      itemIndex: 0,
      pageIndex: 0,
      target: "queue",
    });
    const restarted = live.start("delete-set", "live");

    console.log(JSON.stringify({
      initial: {
        count: started.pageCount,
        sources: started.pages.map((page) => page.source),
      },
      queueDelete: {
        count: queueDelete.pageCount,
        pageIndex: queueDelete.pageIndex,
        pages: queueDelete.pages.map((page) => ({
          source: page.source,
          index: page.index,
          sourcePageIndex: page.sourcePageIndex,
        })),
        row: queueRow,
      },
      restored: {
        count: restored.pageCount,
        sources: restored.pages.map((page) => page.source),
      },
      setlistDelete: {
        count: setlistDelete.pageCount,
        sources: setlistDelete.pages.map((page) => page.source),
      },
      setlistRow,
      emptied: {
        count: emptied.pageCount,
        pageIndex: emptied.pageIndex,
        pages: emptied.pages,
      },
      restarted: {
        count: restarted.pageCount,
        sources: restarted.pages.map((page) => page.source),
      },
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
    count: 2,
    sources: ["line 1\nline 2\nline 3\nline 4", "line 5\nline 6\nline 7\nline 8"],
  });

  assert.equal(data.queueDelete.count, 1);
  assert.equal(data.queueDelete.pageIndex, 0);
  assert.deepEqual(data.queueDelete.pages, [
    { source: "line 5\nline 6\nline 7\nline 8", index: 0, sourcePageIndex: 1 },
  ]);
  assert.deepEqual(data.queueDelete.row, { page_overrides_json: null });

  assert.deepEqual(data.restored, {
    count: 2,
    sources: ["line 1\nline 2\nline 3\nline 4", "line 5\nline 6\nline 7\nline 8"],
  });

  assert.deepEqual(data.setlistDelete, {
    count: 1,
    sources: ["line 1\nline 2\nline 3\nline 4"],
  });
  const overrides = JSON.parse(data.setlistRow.page_overrides_json);
  assert.equal(overrides["1"].deleted, true);

  assert.deepEqual(data.emptied, { count: 0, pageIndex: 0, pages: [] });

  assert.deepEqual(data.restarted, {
    count: 1,
    sources: ["line 1\nline 2\nline 3\nline 4"],
  });
});
