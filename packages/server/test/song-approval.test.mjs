import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("records song approval and enforces the global approval policy", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-song-approval-"));
  const emptyEnv = path.join(dir, "empty.env");
  const emptyConfig = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(emptyConfig, "{}\n");
  fs.mkdirSync(path.join(dir, "fonts"));
  fs.mkdirSync(path.join(dir, "images"));

  const script = `
    const { default: Fastify } = await import("fastify");
    const base = process.env.SM_MODULE_BASE;
    const { db } = await import(base + "db.js");
    const { createSession } = await import(base + "auth.js");
    const { COOKIE_NAME } = await import(base + "config.js");
    const { getAppSettings, saveAppSettings } = await import(base + "settings.js");
    const { songRoutes } = await import(base + "routes/songs.js");
    const { setlistRoutes } = await import(base + "routes/setlists.js");

    const now = new Date().toISOString();
    const insertUser = db.prepare(
      "INSERT INTO users (id, username, password_hash, role, permissions_json, read_permissions_json, song_approval, created_at) VALUES (?, ?, 'x', ?, ?, NULL, ?, ?)",
    );
    insertUser.run(
      "approver",
      "approver",
      "editor",
      JSON.stringify({ songs: true, setlists: true }),
      1,
      now,
    );
    insertUser.run(
      "normal",
      "normal",
      "editor",
      JSON.stringify({ songs: true, setlists: true }),
      0,
      now,
    );
    insertUser.run(
      "approver-readonly",
      "approver-readonly",
      "editor",
      JSON.stringify({}),
      1,
      now,
    );
    const admin = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
    const cookieFor = (id) => COOKIE_NAME + "=" + createSession(id).token;
    const adminCookie = cookieFor(admin.id);
    const approverCookie = cookieFor("approver");
    const normalCookie = cookieFor("normal");
    const readonlyApproverCookie = cookieFor("approver-readonly");

    db.prepare(
      "INSERT INTO setlists (id, name, service_date, created_at, updated_at) VALUES ('sl', 'Approval test', '2026-11-30', ?, ?)",
    ).run(now, now);

    const app = Fastify();
    await app.register(songRoutes);
    await app.register(setlistRoutes);
    const request = async (method, url, cookie, payload) => {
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
    const createSong = async (title, approved) =>
      request("POST", "/api/songs", adminCookie, {
        title,
        lyrics: "line one\\nline two",
        ...(approved ? { approved: true } : {}),
      });
    const addSong = async (cookie, songId, confirm = false) =>
      request("POST", "/api/setlists/sl/items", cookie, {
        kind: "song",
        songId,
        ...(confirm ? { confirmUnapprovedSong: true } : {}),
      });

    const approvedSong = await createSong("Approved song", true);
    const unapprovedSong = await createSong("Unapproved song", false);
    const normalApproval = await request(
      "PATCH",
      "/api/songs/" + unapprovedSong.body.song.id,
      normalCookie,
      { approved: true },
    );
    const approverApproval = await request(
      "PATCH",
      "/api/songs/" + unapprovedSong.body.song.id,
      approverCookie,
      { approved: true },
    );

    const thirdSong = await createSong("Third unapproved", false);
    const readonlyApproval = await request(
      "PATCH",
      "/api/songs/" + thirdSong.body.song.id + "/approval",
      readonlyApproverCookie,
      { approved: true },
    );
    const readonlyMetadata = await request(
      "PATCH",
      "/api/songs/" + thirdSong.body.song.id,
      readonlyApproverCookie,
      { title: "Should not save" },
    );
    const secondUnapproved = await createSong("Second unapproved", false);
    const thirdUnapproved = await createSong("Third unapproved", false);

    saveAppSettings({ ...getAppSettings(), songApproval: "required" });
    const requiredBlocked = await addSong(normalCookie, secondUnapproved.body.song.id);
    const requiredApprover = await addSong(approverCookie, secondUnapproved.body.song.id);

    saveAppSettings({ ...getAppSettings(), songApproval: "warning" });
    const warningNeedsConfirm = await addSong(normalCookie, thirdUnapproved.body.song.id);
    const warningConfirmed = await addSong(normalCookie, thirdUnapproved.body.song.id, true);

    saveAppSettings({ ...getAppSettings(), songApproval: "not-required" });
    const disabledAllows = await addSong(normalCookie, thirdUnapproved.body.song.id);

    console.log(JSON.stringify({
      approvedBy: approvedSong.body.song.approvedBy,
      unapprovedBy: unapprovedSong.body.song.approvedBy,
      normalApproval: { status: normalApproval.status, error: normalApproval.body.error },
      approverApproval: {
        status: approverApproval.status,
        approvedBy: approverApproval.body.song?.approvedBy ?? null,
        approvedAt: Boolean(approverApproval.body.song?.approvedAt),
      },
      readonlyApproval: {
        status: readonlyApproval.status,
        approvedBy: readonlyApproval.body.song?.approvedBy ?? null,
      },
      readonlyMetadata: { status: readonlyMetadata.status },
      requiredBlocked: {
        status: requiredBlocked.status,
        code: requiredBlocked.body.code,
        mode: requiredBlocked.body.mode,
      },
      requiredApprover: { status: requiredApprover.status },
      warningNeedsConfirm: {
        status: warningNeedsConfirm.status,
        code: warningNeedsConfirm.body.code,
        mode: warningNeedsConfirm.body.mode,
        requiresConfirmation: warningNeedsConfirm.body.requiresConfirmation,
      },
      warningConfirmed: { status: warningConfirmed.status },
      disabledAllows: { status: disabledAllows.status },
    }));
  `;

  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      SM_ENV_FILE: emptyEnv,
      SM_CONFIG_FILE: emptyConfig,
      SM_DATA_DIR: dir,
      SM_FONTS_DIR: path.join(dir, "fonts"),
      SM_IMAGES_DIR: path.join(dir, "images"),
      SM_GIT_ENABLED: "false",
      SM_MODULE_BASE: moduleBase,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);

  assert.equal(data.approvedBy, "admin");
  assert.equal(data.unapprovedBy, null);
  assert.equal(data.normalApproval.status, 403);
  assert.equal(data.approverApproval.status, 200);
  assert.equal(data.approverApproval.approvedBy, "approver");
  assert.equal(data.approverApproval.approvedAt, true);
  assert.equal(data.readonlyApproval.status, 200);
  assert.equal(data.readonlyApproval.approvedBy, "approver-readonly");
  assert.equal(data.readonlyMetadata.status, 403);
  assert.equal(data.requiredBlocked.status, 409);
  assert.equal(data.requiredBlocked.code, "song-not-approved");
  assert.equal(data.requiredBlocked.mode, "required");
  assert.equal(data.requiredApprover.status, 201);
  assert.equal(data.warningNeedsConfirm.status, 409);
  assert.equal(data.warningNeedsConfirm.code, "song-not-approved");
  assert.equal(data.warningNeedsConfirm.mode, "warning");
  assert.equal(data.warningNeedsConfirm.requiresConfirmation, true);
  assert.equal(data.warningConfirmed.status, 201);
  assert.equal(data.disabledAllows.status, 201);
});
