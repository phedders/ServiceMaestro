import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("connects to the AV-WS-Bridge X32 and sends fader commands", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-x32-"));
  const emptyEnv = path.join(dir, "empty.env");
  const config = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(config, "{}\n");

  const script = `
    import { WebSocketServer } from "ws";
    const base = process.env.SM_MODULE_BASE;
    const { saveIntegrationSettings } = await import(base + "integrations.js");
    const { saveX32Settings } = await import(base + "x32-settings.js");
    const { getX32Status, refreshX32Status, resetX32Connection, sendX32Command } =
      await import(base + "x32-control.js");

    const requests = [];
    const paths = [];
    let state = {
      faders: { dca1: 95, ch1: 100 },
      mutes: { dca1: false },
      pans: { matrix6: 64 },
    };
    const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await new Promise((resolve) => wss.once("listening", resolve));
    const port = wss.address().port;
    wss.on("connection", (ws, request) => {
      paths.push(request.url);
      const token = new URL(request.url, "http://localhost").searchParams.get("token");
      if (token !== "bridge-token") {
        ws.close(4001, "bad token");
        return;
      }
      ws.send(JSON.stringify({ type: "hello", version: "0.7.1", model: "x32", modelDescription: "Behringer X32 / M32 (MIDI)", midiSource: "/dev/snd/midiC2D0", midiChannel: 1 }));
      ws.send(JSON.stringify({ type: "state", state }));
      ws.on("message", (raw) => {
        const message = JSON.parse(raw.toString());
        requests.push(message);
        const prefixes = { channel: "ch", dca: "dca", matrix: "matrix", bus: "bus", aux: "aux", fx: "fx" };
        const key = message.target === "main" || message.target === "mainc"
          ? message.target
          : prefixes[message.target] + message.number;
        if (message.command === "fader") state = { ...state, faders: { ...state.faders, [key]: message.value } };
        if (message.command === "mute") state = { ...state, mutes: { ...state.mutes, [key]: message.active } };
        if (message.command === "pan") state = { ...state, pans: { ...state.pans, [key]: message.value } };
        ws.send(JSON.stringify({ type: "ack", id: message.id }));
        ws.send(JSON.stringify({ type: "state", state }));
      });
    });

    saveIntegrationSettings({
      songSelect: "off",
      churchSuite: "off",
      mqtt: "off",
      obs: "off",
      avBridge: "off",
      x32: "local",
    });
    saveX32Settings({
      url: "ws://127.0.0.1:" + port + "/ws/x32",
      token: "bridge-token",
    });
    const connected = await refreshX32Status();
    await sendX32Command({ command: "fader", target: "dca", number: 2, value: 80 });
    await sendX32Command({ command: "mute", target: "dca", number: 2, active: true });
    await sendX32Command({ command: "pan", target: "matrix", number: 6, value: 32 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    const status = getX32Status();
    const beforeReset = structuredClone(status);
    resetX32Connection();
    await new Promise((resolve) => wss.close(resolve));

    console.log(JSON.stringify({ connected, requests, paths, beforeReset }));
  `;

  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      SM_ENV_FILE: emptyEnv,
      SM_CONFIG_FILE: config,
      SM_DATA_DIR: dir,
      SM_GIT_ENABLED: "false",
      SM_SSL_ENABLED: "false",
      SM_MODULE_BASE: moduleBase,
    },
    timeout: 30_000,
  });
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);

  assert.equal(data.connected.connected, true);
  assert.equal(data.connected.model, "x32");
  assert.equal(data.connected.modelDescription, "Behringer X32 / M32 (MIDI)");
  assert.equal(data.connected.midiSource, "/dev/snd/midiC2D0");
  assert.equal(data.paths[0].startsWith("/ws/x32"), true);
  assert.equal(data.requests.length, 3);
  assert.deepEqual(
    data.requests.map((request) => request.command),
    ["fader", "mute", "pan"],
  );
  assert.equal(data.requests[0].target, "dca");
  assert.equal(data.requests[0].number, 2);
  assert.equal(data.requests[0].value, 80);
  assert.equal(data.requests[1].active, true);
  assert.equal(data.requests[2].target, "matrix");
  assert.equal(data.requests[2].number, 6);
  assert.equal(data.requests[2].value, 32);
  assert.equal(data.beforeReset.state.faders.dca2, 80);
  assert.equal(data.beforeReset.state.mutes.dca2, true);
  assert.equal(data.beforeReset.state.pans.matrix6, 32);

  fs.rmSync(dir, { recursive: true, force: true });
});
