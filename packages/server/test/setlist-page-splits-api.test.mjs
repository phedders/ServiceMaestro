import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("set-list item routes save split controls and preview split pages", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-setlist-split-api-"));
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
    ).run("split-api-set", "Split API", "2026-12-23", now, now);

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

    const content = Array.from({ length: 6 }, (_, index) => "line " + (index + 1)).join("\\n");
    const added = await call("POST", "/api/setlists/split-api-set/items", {
      kind: "text",
      title: "Split text",
      content,
      format: "text",
      maxLinesOverride: 4,
    });
    const itemId = added.body.setlist.items[0].id;
    const updated = await call(
      "PATCH",
      "/api/setlists/split-api-set/items/" + itemId,
      { pageSplits: { 0: { mode: "balanced" } } },
    );
    const preview = await call(
      "POST",
      "/api/setlists/split-api-set/items/" + itemId + "/pages-preview",
      {
        content,
        format: "text",
        maxLinesOverride: 4,
        pageSplits: { 0: { mode: "balanced" } },
      },
    );
    const expandedPreview = await call(
      "POST",
      "/api/setlists/split-api-set/items/" + itemId + "/pages-preview",
      {
        content,
        format: "text",
        maxLinesOverride: 4,
        pageSplits: { 0: { mode: "balanced", expanded: true } },
      },
    );
    const invalid = await call(
      "PATCH",
      "/api/setlists/split-api-set/items/" + itemId,
      { pageSplits: { 0: { mode: "sideways" } } },
    );

    console.log(JSON.stringify({
      addedSplits: added.body.setlist.items[0].pageSplits,
      updatedSplits: updated.body.setlist.items[0].pageSplits,
      preview: {
        maxLines: preview.body.maxLines,
        sources: preview.body.pages.map((page) => page.source),
        splits: preview.body.pages.map((page) => page.split),
      },
      expandedPreview: {
        sources: expandedPreview.body.pages.map((page) => page.source),
        split: expandedPreview.body.pages[0].split,
      },
      invalidStatus: invalid.status,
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

  assert.deepEqual(data.addedSplits, {});
  assert.deepEqual(data.updatedSplits, { 0: { mode: "balanced" } });
  assert.equal(data.preview.maxLines, 4);
  assert.deepEqual(data.preview.sources, [
    "line 1\nline 2\nline 3",
    "line 4\nline 5\nline 6",
  ]);
  assert.equal(data.preview.splits[0].mode, "balanced");
  assert.equal(data.preview.splits[0].pageCount, 2);
  assert.deepEqual(data.expandedPreview.sources, [
    "line 1\nline 2\nline 3\nline 4\nline 5\nline 6",
  ]);
  assert.equal(data.expandedPreview.split.expanded, true);
  assert.equal(data.expandedPreview.split.pageCount, 1);
  assert.equal(data.invalidStatus, 400);
});
