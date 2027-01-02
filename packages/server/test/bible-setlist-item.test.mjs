import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("Bible set-list items keep their reference and cached pages", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-bible-item-"));
  const emptyEnv = path.join(dir, "empty.env");
  const config = path.join(dir, "config.yaml");
  const bibleDir = path.join(dir, "bible");
  fs.mkdirSync(bibleDir, { recursive: true });
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(config, "{}\n");
  const words = [
    "one",
    "two",
    "three",
    "four",
    "five",
    "six",
    "seven",
    "eight",
  ];
  fs.writeFileSync(
    path.join(bibleDir, "TA.json"),
    JSON.stringify(
      words.map((word, index) => ({
        translation: "TA",
        book: 1,
        chapter: 1,
        verse: index + 1,
        text: `Fixture verse ${word}.`,
      })),
    ),
  );

  const script = `
    const fs = await import("node:fs");
    const base = process.env.SM_MODULE_BASE;
    const { default: Fastify } = await import("fastify");
    const { db } = await import(base + "db.js");
    const { createSession } = await import(base + "auth.js");
    const { COOKIE_NAME } = await import(base + "config.js");
    const { setlistRoutes } = await import(base + "routes/setlists.js");
    const { buildSetlistExport } = await import(base + "setlist-transfer.js");
    const { live } = await import(base + "live.js");
    const { reloadBibleCatalog } = await import(base + "bible.js");

    const admin = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
    const cookie = COOKIE_NAME + "=" + createSession(admin.id).token;
    const app = Fastify();
    await app.register(setlistRoutes);
    const request = async (method, url, payload) => {
      const response = await app.inject({
        method,
        url,
        headers: {
          cookie,
          ...(payload ? { "content-type": "application/json" } : {}),
        },
        ...(payload ? { payload: JSON.stringify(payload) } : {}),
      });
      return {
        status: response.statusCode,
        body: response.body ? JSON.parse(response.body) : null,
      };
    };

    const setlist = await request("POST", "/api/setlists", {
      name: "Bible set",
      serviceDate: "2027-01-10",
    });
    const setlistId = setlist.body.setlist.id;
    const reference = {
      translation: "TA",
      translationName: "TA",
      book: 1,
      bookName: "Genesis",
      chapter: 1,
      toChapter: null,
      from: 1,
      to: 4,
      layout: "paragraph",
      includeReference: true,
      separateReference: true,
    };
    const added = await request("POST", "/api/setlists/" + setlistId + "/items", {
      kind: "bible",
      bibleReference: reference,
    });
    const itemId = added.body.setlist.items[0].id;
    const createdItem = added.body.setlist.items[0];
    const exported = buildSetlistExport(setlistId, false).manifest.items[0];
    const updated = await request(
      "PATCH",
      "/api/setlists/" + setlistId + "/items/" + itemId,
      {
        bibleReference: {
          ...reference,
          from: 2,
          to: 6,
          layout: "verses",
          includeReference: true,
          separateReference: false,
        },
      },
    );
    const updatedItem = updated.body.setlist.items[0];

    fs.unlinkSync(process.env.SM_BIBLE_DIR + "/TA.json");
    reloadBibleCatalog();
    const failedUpdate = await request(
      "PATCH",
      "/api/setlists/" + setlistId + "/items/" + itemId,
      { bibleReference: reference },
    );
    const afterFailedUpdate = await request("GET", "/api/setlists/" + setlistId);
    const started = live.start(setlistId, "live");
    live.command({
      type: "editPage",
      itemIndex: 0,
      pageIndex: 0,
      source: "Local Bible page edit",
      target: "setlist",
    });
    const afterEdit = live.getState();
    live.command({ type: "goto", pageIndex: 0 });
    const reloaded = live.getState();
    const storedCache = db
      .prepare("SELECT cached_pages_json FROM setlist_items WHERE id = ?")
      .get(itemId).cached_pages_json;
    const exportedAfterEdit = buildSetlistExport(setlistId, false).manifest.items[0];
    console.log(JSON.stringify({
      createdItem,
      exported: {
        kind: exported.kind,
        bibleReference: exported.bibleReference,
        cachedPages: exported.cachedPages,
      },
      updatedStatus: updated.status,
      updatedItem,
      failedStatus: failedUpdate.status,
      failedError: failedUpdate.body.error,
      afterFailedUpdate: afterFailedUpdate.body.setlist.items[0],
      livePages: started.pages,
      edit: {
        outOfDatePages: afterEdit.outOfDatePages,
        pageHtml: reloaded.pages[0]?.html ?? "",
        storedCache,
        exportedCache: exportedAfterEdit.cachedPages?.[0]?.html ?? "",
      },
    }));
  `;

  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      SM_ENV_FILE: emptyEnv,
      SM_CONFIG_FILE: config,
      SM_DATA_DIR: dir,
      SM_BIBLE_DIR: bibleDir,
      SM_GIT_ENABLED: "false",
      SM_MODULE_BASE: moduleBase,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);

  assert.equal(data.createdItem.kind, "bible");
  assert.equal(data.createdItem.bibleReference.bookName, "Genesis");
  assert.equal(data.createdItem.bibleReference.toChapter, null);
  assert.ok(data.createdItem.cachedPages.length >= 2);
  assert.match(data.createdItem.cachedPages[0].html, /Genesis 1:1–4 \(TA\)/);
  assert.match(
    data.createdItem.cachedPages.map((page) => page.html).join(""),
    /sm-bible-verse/,
  );
  assert.equal(data.exported.kind, "bible");
  assert.equal(data.exported.bibleReference.from, 1);
  assert.equal(data.exported.cachedPages.length, data.createdItem.cachedPages.length);

  assert.equal(data.updatedStatus, 200);
  assert.equal(data.updatedItem.kind, "bible");
  assert.equal(data.updatedItem.title, "Genesis 1:2–6 (TA)");
  assert.equal(data.updatedItem.bibleReference.from, 2);
  assert.equal(data.updatedItem.bibleReference.to, 6);
  assert.equal(data.updatedItem.bibleReference.layout, "verses");
  assert.match(data.updatedItem.content, /Fixture verse two\./);
  assert.doesNotMatch(data.updatedItem.content, /Fixture verse one\./);
  assert.ok(data.updatedItem.cachedPages.length >= 1);

  assert.equal(data.failedStatus, 400);
  assert.match(data.failedError, /not available/);
  assert.equal(data.afterFailedUpdate.kind, "bible");
  assert.equal(data.afterFailedUpdate.bibleReference.from, 2);
  assert.match(data.afterFailedUpdate.content, /Fixture verse six\./);

  assert.ok(data.livePages.length >= 1);
  assert.match(data.livePages.map((page) => page.html).join(""), /Fixture verse two\./);
  assert.doesNotMatch(data.livePages.map((page) => page.html).join(""), /Fixture verse one\./);

  assert.ok(data.edit.outOfDatePages.includes(0));
  assert.match(data.edit.pageHtml, /Local Bible page edit/);
  assert.match(data.edit.storedCache, /Local Bible page edit/);
  assert.match(data.edit.exportedCache, /Local Bible page edit/);
});
