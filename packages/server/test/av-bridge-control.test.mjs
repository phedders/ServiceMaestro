import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("connects to the AV-WS-Bridge and sends mixer commands", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-av-bridge-"));
  const emptyEnv = path.join(dir, "empty.env");
  const config = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(config, "{}\n");

  const script = `
    import { WebSocketServer } from "ws";
    const base = process.env.SM_MODULE_BASE;
    const { saveIntegrationSettings } = await import(base + "integrations.js");
    const { saveAvBridgeSettings } = await import(base + "av-bridge-settings.js");
    const { getAvBridgeStatus, refreshAvBridgeStatus, resetAvBridgeConnection, sendAvBridgeCommand } =
      await import(base + "av-bridge-control.js");

    const requests = [];
    const paths = [];
    let state = {
      inputA: 1,
      inputB: 2,
      transformerA: false,
      transformerB: false,
      fader: 10,
      outputFade: 0,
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
      ws.send(JSON.stringify({ type: "hello", version: "0.5.0", model: "v1hd", modelDescription: "Roland V-1HD (MIDI)", midiSource: "/dev/snd/midiC1D0", midiChannel: 1 }));
      ws.send(JSON.stringify({ type: "state", state }));
      ws.on("message", (raw) => {
        const message = JSON.parse(raw.toString());
        requests.push(message);
        if (message.command === "input") {
          if (message.bank === "A") state = { ...state, inputA: message.input };
          else state = { ...state, inputB: message.input };
        } else if (message.command === "transformer") {
          if (message.bank === "A") state = { ...state, transformerA: message.active };
          else state = { ...state, transformerB: message.active };
        } else if (message.command === "fader") {
          state = { ...state, fader: message.value };
        } else if (message.command === "outputFade") {
          state = { ...state, outputFade: message.value };
        }
        ws.send(JSON.stringify({ type: "ack", id: message.id }));
        ws.send(JSON.stringify({ type: "state", state }));
      });
    });

    saveIntegrationSettings({
      songSelect: "off",
      churchSuite: "off",
      mqtt: "off",
      obs: "off",
      avBridge: "local",
    });
    saveAvBridgeSettings({
      url: "ws://127.0.0.1:" + port + "/ws/v1hd",
      token: "bridge-token",
    });
    const connected = await refreshAvBridgeStatus();
    await sendAvBridgeCommand({ command: "input", bank: "A", input: 3 });
    await sendAvBridgeCommand({ command: "transformer", bank: "B", active: true });
    await sendAvBridgeCommand({ command: "fader", value: 64 });
    await sendAvBridgeCommand({ command: "outputFade", value: 32 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    const status = getAvBridgeStatus();
    const beforeReset = structuredClone(status);
    resetAvBridgeConnection();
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
  assert.equal(data.connected.model, "v1hd");
  assert.equal(data.connected.modelDescription, "Roland V-1HD (MIDI)");
  assert.equal(data.connected.midiSource, "/dev/snd/midiC1D0");
  assert.equal(data.paths[0].startsWith("/ws/v1hd"), true);
  assert.equal(data.requests.length, 4);
  assert.deepEqual(
    data.requests.map((request) => request.command),
    ["input", "transformer", "fader", "outputFade"],
  );
  assert.equal(data.requests[0].bank, "A");
  assert.equal(data.requests[0].input, 3);
  assert.equal(data.requests[1].bank, "B");
  assert.equal(data.requests[1].active, true);
  assert.equal(data.requests[2].value, 64);
  assert.equal(data.requests[3].value, 32);
  assert.equal(data.beforeReset.state.inputA, 3);
  assert.equal(data.beforeReset.state.transformerB, true);
  assert.equal(data.beforeReset.state.fader, 64);
  assert.equal(data.beforeReset.state.outputFade, 32);

  fs.rmSync(dir, { recursive: true, force: true });
});
