import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("stores OpenLP remote credentials locally and sanitizes shared URLs", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-openlp-remote-"));
  const emptyEnv = path.join(dir, "empty.env");
  const emptyConfig = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(emptyConfig, "{}\n");
  fs.mkdirSync(path.join(dir, "fonts"));
  fs.mkdirSync(path.join(dir, "images"));

  const script = `
    const base = process.env.SM_MODULE_BASE;
    const { db } = await import(base + "db.js");
    db.prepare(
      "INSERT INTO app_settings (key, value, updated_at) VALUES ('openlp_remote_url', ?, ?)",
    ).run("https://olduser:oldpass@example.com/path/songs.sqlite", new Date().toISOString());
    const {
      getOpenLpRemoteSettings,
      getOpenLpRemoteCredentials,
      saveOpenLpRemoteSettings,
      sanitizeRemoteUrl,
    } = await import(base + "openlp-remote.js");

    const migrated = getOpenLpRemoteSettings();
    const rawUrl = db.prepare("SELECT value FROM app_settings WHERE key = 'openlp_remote_url'").get()?.value ?? null;
    const rawPassword = db.prepare("SELECT value FROM app_settings WHERE key = 'openlp_remote_password'").get()?.value ?? null;
    const credentials = getOpenLpRemoteCredentials();
    const inlineSaved = saveOpenLpRemoteSettings({
      url: "https://inline:secret@example.org/openlp/songs.sqlite",
    });
    const inlineCredentials = getOpenLpRemoteCredentials();
    const replaced = saveOpenLpRemoteSettings({
      url: "https://example.com/new/songs.sqlite",
      username: "newuser",
      password: "newpass",
    });
    const cleared = saveOpenLpRemoteSettings({
      url: "https://example.com/new/songs.sqlite",
      username: "newuser",
      clearPassword: true,
    });
    const ignored = saveOpenLpRemoteSettings({
      url: "https://example.com/new/songs.sqlite",
      ignoreChurchCcli: " 12 345 ",
    });
    console.log(JSON.stringify({
      migrated,
      rawUrl,
      rawPassword,
      credentials,
      sanitize: sanitizeRemoteUrl("https://user:pass@example.com/a/songs.sqlite"),
      inlineSaved,
      inlineCredentials,
      replaced,
      cleared,
      ignored,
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

  assert.deepEqual(data.migrated, {
    url: "https://example.com/path/songs.sqlite",
    username: "olduser",
    hasPassword: true,
    ignoreChurchCcli: "",
  });
  assert.equal(data.rawUrl, "https://example.com/path/songs.sqlite");
  assert.ok(data.rawPassword);
  assert.equal(data.rawPassword.includes("oldpass"), false);
  assert.deepEqual(data.credentials, {
    url: "https://example.com/path/songs.sqlite",
    username: "olduser",
    password: "oldpass",
  });
  assert.equal(data.sanitize, "https://example.com/a/songs.sqlite");
  assert.deepEqual(data.inlineSaved, {
    url: "https://example.org/openlp/songs.sqlite",
    username: "inline",
    hasPassword: true,
    ignoreChurchCcli: "",
  });
  assert.deepEqual(data.inlineCredentials, {
    url: "https://example.org/openlp/songs.sqlite",
    username: "inline",
    password: "secret",
  });
  assert.deepEqual(data.replaced, {
    url: "https://example.com/new/songs.sqlite",
    username: "newuser",
    hasPassword: true,
    ignoreChurchCcli: "",
  });
  assert.deepEqual(data.cleared, {
    url: "https://example.com/new/songs.sqlite",
    username: "newuser",
    hasPassword: false,
    ignoreChurchCcli: "",
  });
  assert.equal(data.ignored.ignoreChurchCcli, "12345");
  assert.equal(data.ignored.username, "newuser");
});
