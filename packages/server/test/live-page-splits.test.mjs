import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("set-list page split controls persist and re-render live pages", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-live-page-splits-"));
  const emptyEnv = path.join(dir, "empty.env");
  const emptyConfig = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(emptyConfig, "{}\n");

  const script = `
    const base = process.env.SM_MODULE_BASE;
    const { db } = await import(base + "db.js");
    const { live } = await import(base + "live.js");
    const { buildSetlistExport, parseSetlistFile, importSetlistFile } = await import(base + "setlist-transfer.js");
    const now = new Date().toISOString();
    const lyrics = Array.from({ length: 6 }, (_, index) => "line " + (index + 1)).join("\\n");
    db.prepare(
      "INSERT INTO songs (id, title, lyrics, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    ).run("split-song", "Split song", lyrics, now, now);
    db.prepare(
      "INSERT INTO setlists (id, name, service_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    ).run("split-set", "Split set", "2026-12-23", now, now);
    db.prepare(
      "INSERT INTO setlist_items (id, setlist_id, position, kind, song_id, title, max_lines, max_lines_override) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).run("split-item", "split-set", 0, "song", "split-song", "Split song", 4, 4);

    const started = live.start("split-set", "live");
    const initial = {
      count: started.pageCount,
      sources: started.pages.map((page) => page.source),
      split: started.pages.map((page) => page.split),
    };
    const balanced = live.command({
      type: "setPageSplit",
      itemIndex: 0,
      groupIndex: 0,
      pageIndex: 0,
      mode: "balanced",
    });
    const balancedResult = {
      sources: balanced.pages.map((page) => page.source),
      mode: balanced.pages[0].split?.mode,
      mode2: balanced.pages[1].split?.mode,
      row: db.prepare("SELECT page_splits_json FROM setlist_items WHERE id = ?").get("split-item"),
    };
    const expanded = live.command({
      type: "setPageSplit",
      itemIndex: 0,
      groupIndex: 0,
      pageIndex: 0,
      expanded: true,
    });
    const expandedResult = {
      count: expanded.pageCount,
      source: expanded.pages[0].source,
      split: expanded.pages[0].split,
      row: db.prepare("SELECT page_splits_json FROM setlist_items WHERE id = ?").get("split-item"),
    };
    const restarted = live.start("split-set", "live");
    const restartedResult = {
      count: restarted.pageCount,
      source: restarted.pages[0].source,
      split: restarted.pages[0].split,
    };
    const unexpanded = live.command({
      type: "setPageSplit",
      itemIndex: 0,
      groupIndex: 0,
      pageIndex: 0,
      expanded: false,
    });
    const logical = live.command({
      type: "setPageSplit",
      itemIndex: 0,
      groupIndex: 0,
      pageIndex: 0,
      mode: "logical",
    });
    const logicalResult = {
      sources: logical.pages.map((page) => page.source),
      mode: logical.pages[0].split?.mode,
      expanded: logical.pages[0].split?.expanded,
    };
    const exported = buildSetlistExport("split-set", false);
    const parsed = parseSetlistFile(Buffer.from(JSON.stringify(exported.manifest), "utf8"), "split.json");
    const imported = importSetlistFile(
      Buffer.from(JSON.stringify(exported.manifest), "utf8"),
      "split.json",
      null,
    );
    const importedRow = db
      .prepare("SELECT page_splits_json FROM setlist_items WHERE setlist_id = ?")
      .get(imported.setlistId);

    console.log(JSON.stringify({
      initial,
      balancedResult,
      expandedResult,
      restartedResult,
      logicalResult,
      exported: exported.manifest.items[0].pageSplits,
      parsed: parsed.manifest.items[0].pageSplits,
      importedRow,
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

  assert.equal(data.initial.count, 2);
  assert.deepEqual(data.initial.sources, [
    "line 1\nline 2\nline 3\nline 4",
    "line 5\nline 6",
  ]);
  assert.equal(data.initial.split[0].mode, "logical");
  assert.equal(data.initial.split[0].pageCount, 2);
  assert.equal(data.initial.split[1].pageNumber, 2);

  assert.deepEqual(data.balancedResult.sources, [
    "line 1\nline 2\nline 3",
    "line 4\nline 5\nline 6",
  ]);
  assert.equal(data.balancedResult.mode, "balanced");
  assert.equal(data.balancedResult.mode2, "balanced");
  assert.deepEqual(JSON.parse(data.balancedResult.row.page_splits_json), {
    0: { mode: "balanced" },
  });

  assert.equal(data.expandedResult.count, 1);
  assert.equal(
    data.expandedResult.source,
    "line 1\nline 2\nline 3\nline 4\nline 5\nline 6",
  );
  assert.equal(data.expandedResult.split.pageCount, 1);
  assert.equal(data.expandedResult.split.expanded, true);
  assert.equal(data.expandedResult.split.mode, "balanced");

  assert.equal(data.restartedResult.count, 1);
  assert.equal(data.restartedResult.split.expanded, true);
  assert.equal(data.restartedResult.split.mode, "balanced");

  assert.deepEqual(data.logicalResult.sources, [
    "line 1\nline 2\nline 3\nline 4",
    "line 5\nline 6",
  ]);
  assert.equal(data.logicalResult.mode, "logical");
  assert.equal(data.logicalResult.expanded, false);

  assert.deepEqual(data.exported, { 0: { mode: "logical" } });
  assert.deepEqual(data.parsed, { 0: { mode: "logical" } });
  assert.deepEqual(JSON.parse(data.importedRow.page_splits_json), {
    0: { mode: "logical" },
  });
});
