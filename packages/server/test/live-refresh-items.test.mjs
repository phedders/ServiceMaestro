import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("refreshItems updates the live item list without changing the current page queue", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-live-refresh-"));
  const emptyEnv = path.join(dir, "empty.env");
  const emptyConfig = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(emptyConfig, "{}\n");

  const script = `
    const base = process.env.SM_MODULE_BASE;
    const { db } = await import(base + "db.js");
    const { live } = await import(base + "live.js");
    const now = new Date().toISOString();
    db.prepare(
      "INSERT INTO setlists (id, name, service_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    ).run("refresh-set", "Refresh set", "2026-11-22", now, now);
    db.prepare(
      "INSERT INTO setlist_items (id, setlist_id, position, kind, title, content, text_format, max_lines) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).run("refresh-item-a", "refresh-set", 0, "text", "First", "first line", "text", 4);
    db.prepare(
      "INSERT INTO setlist_items (id, setlist_id, position, kind, title, content, text_format, max_lines) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(
      "refresh-item-b",
      "refresh-set",
      1,
      "text",
      "Second",
      "second line one\\nsecond line two\\nsecond line three\\nsecond line four\\nsecond line five",
      "text",
      1,
    );

    const started = live.start("refresh-set", "live");
    live.command({ type: "goto", itemIndex: 1, pageIndex: 1 });
    const before = live.getState();

    db.prepare("UPDATE setlist_items SET title = ?, content = ? WHERE id = ?").run(
      "Second updated",
      "changed draft text",
      "refresh-item-b",
    );
    db.prepare(
      "INSERT INTO setlist_items (id, setlist_id, position, kind, title, content, text_format, max_lines) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).run("refresh-item-c", "refresh-set", 2, "text", "Third", "third line", "text", 4);

    const stale = live.getState();
    const refreshed = live.command({ type: "refreshItems" });
    const after = live.getState();

    console.log(JSON.stringify({
      startedItems: started.items.length,
      before: {
        itemIndex: before.itemIndex,
        pageIndex: before.pageIndex,
        pageCount: before.pageCount,
        pageHtml: before.pages.map((page) => page.html),
        title: before.title,
        refreshChangeCount: before.refreshChangeCount,
      },
      stale: {
        refreshChangeCount: stale.refreshChangeCount,
        refreshChangeSummary: stale.refreshChangeSummary,
        items: stale.items.map((item) => item.title),
      },
      refreshed: {
        items: refreshed.items.map((item) => item.title),
        itemIndex: refreshed.itemIndex,
        pageIndex: refreshed.pageIndex,
        pageCount: refreshed.pageCount,
        pageHtml: refreshed.pages.map((page) => page.html),
        pageItemIndexes: refreshed.pages.map((page) => page.itemIndex),
        title: refreshed.title,
      },
      after: {
        refreshChangeCount: after.refreshChangeCount,
        items: after.items.map((item) => item.title),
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

  assert.equal(data.startedItems, 2);
  assert.equal(data.before.refreshChangeCount, 0);
  assert.equal(data.stale.refreshChangeCount, 2);
  assert.deepEqual(data.stale.refreshChangeSummary, {
    added: 1,
    removed: 0,
    changed: 1,
    reordered: 0,
    total: 2,
  });
  assert.deepEqual(data.stale.items, ["First", "Second"]);

  assert.deepEqual(data.refreshed.items, ["First", "Second updated", "Third"]);
  assert.equal(data.refreshed.itemIndex, data.before.itemIndex);
  assert.equal(data.refreshed.pageIndex, data.before.pageIndex);
  assert.equal(data.refreshed.pageCount, data.before.pageCount);
  assert.deepEqual(data.refreshed.pageHtml, data.before.pageHtml);
  assert.equal(data.refreshed.title, data.before.title);
  assert.deepEqual(data.refreshed.pageItemIndexes, [1, 1]);
  assert.equal(data.after.refreshChangeCount, 0);
});
