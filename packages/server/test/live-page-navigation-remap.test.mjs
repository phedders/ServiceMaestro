import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("page navigation follows source content after max-lines changes page count", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-live-page-remap-"));
  const emptyEnv = path.join(dir, "empty.env");
  const emptyConfig = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(emptyConfig, "{}\n");

  const script = `
    const base = process.env.SM_MODULE_BASE;
    const { db } = await import(base + "db.js");
    const { live } = await import(base + "live.js");
    const now = new Date().toISOString();
    const lyrics = [
      "[V1]",
      ...Array.from({ length: 6 }, (_, index) => "a" + (index + 1)),
      "",
      "[V2]",
      "bridge one",
    ].join("\\n");
    db.prepare(
      "INSERT INTO songs (id, title, lyrics, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    ).run("remap-song", "Remap song", lyrics, now, now);
    db.prepare(
      "INSERT INTO setlists (id, name, service_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    ).run("remap-set", "Remap set", "2026-12-23", now, now);
    db.prepare(
      "INSERT INTO setlist_items (id, setlist_id, position, kind, song_id, title, max_lines, max_lines_override) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).run("remap-item", "remap-set", 0, "song", "remap-song", "Remap song", 4, 4);

    live.start("remap-set", "live");
    const initial = live.getState();
    live.command({ type: "maxLines", value: 6 });
    const stale = live.getState();
    const clicked = live.command({ type: "goto", pageIndex: 2 });
    const clickedResult = {
      pageIndex: clicked.pageIndex,
      source: clicked.pages[clicked.pageIndex].source,
      sources: clicked.pages.map((page) => page.source),
    };

    live.start("remap-set", "live");
    live.command({ type: "goto", pageIndex: 1 });
    live.command({ type: "maxLines", value: 6 });
    const next = live.command({ type: "next" });
    const nextResult = {
      pageIndex: next.pageIndex,
      source: next.pages[next.pageIndex].source,
    };

    live.start("remap-set", "live");
    live.command({ type: "goto", pageIndex: 2 });
    live.command({ type: "maxLines", value: 6 });
    const prev = live.command({ type: "prev" });
    const prevResult = {
      pageIndex: prev.pageIndex,
      source: prev.pages[prev.pageIndex].source,
    };

    live.start("remap-set", "live");
    live.command({ type: "goto", pageIndex: 1 });
    live.command({ type: "maxLines", value: 6 });
    const page = live.command({ type: "page", delta: 1 });
    const pageResult = {
      pageIndex: page.pageIndex,
      source: page.pages[page.pageIndex].source,
    };

    console.log(JSON.stringify({
      initial: {
        count: initial.pageCount,
        sources: initial.pages.map((page) => page.source),
      },
      stale: { stale: stale.pagesOutOfDate, count: stale.pageCount },
      clickedResult,
      nextResult,
      prevResult,
      pageResult,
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

  assert.equal(data.initial.count, 3);
  assert.deepEqual(data.initial.sources, [
    "[V1]\na1\na2\na3\na4",
    "a5\na6",
    "[V2]\nbridge one",
  ]);
  assert.deepEqual(data.stale, { stale: true, count: 3 });
  assert.deepEqual(data.clickedResult, {
    pageIndex: 1,
    source: "[V2]\nbridge one",
    sources: ["[V1]\na1\na2\na3\na4\na5\na6", "[V2]\nbridge one"],
  });
  assert.deepEqual(data.nextResult, {
    pageIndex: 1,
    source: "[V2]\nbridge one",
  });
  assert.deepEqual(data.prevResult, {
    pageIndex: 0,
    source: "[V1]\na1\na2\na3\na4\na5\na6",
  });
  assert.deepEqual(data.pageResult, {
    pageIndex: 1,
    source: "[V2]\nbridge one",
  });
});
