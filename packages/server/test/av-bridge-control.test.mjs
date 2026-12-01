import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("connects multiple AV-WS-Bridge connections and devices", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-av-bridge-"));
  const emptyEnv = path.join(dir, "empty.env");
  const config = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(config, "{}\n");

  const script = `
    import http from "node:http";
    import Fastify from "fastify";
    import { WebSocketServer } from "ws";
    const base = process.env.SM_MODULE_BASE;
    const { saveIntegrationSettings } = await import(base + "integrations.js");
    const { saveAvBridgeSettings, getAvBridgeSettings } = await import(base + "av-bridge-settings.js");
    const {
      discoverAvBridgeDevices,
      getAvBridgeStatus,
      refreshAvBridgeStatus,
      resetAvBridgeConnection,
      sendAvBridgeCommand,
      startAvBridgeControl,
    } = await import(base + "av-bridge-control.js");
    const { startMidiController, stopMidiController } = await import(base + "midi-control.js");

    const hits = [];
    const app = Fastify();
    app.post("/api/test-av-midi", async (request) => {
      hits.push(request.body);
      return { ok: true };
    });
    startMidiController(app);

    async function bridgeServer({ device, model, modelDescription, token, state }) {
      const requests = [];
      const paths = [];
      const server = http.createServer((request, response) => {
        if (request.url.startsWith("/devices")) {
          response.setHeader("content-type", "application/json");
          response.end(JSON.stringify({
            defaultDevice: device,
            devices: [{ device, model, modelDescription, connected: true, midiSource: "/dev/snd/test", midiChannel: 1, state: {} }],
          }));
          return;
        }
        response.statusCode = 404;
        response.end();
      });
      const wss = new WebSocketServer({ server });
      wss.on("connection", (ws, request) => {
        paths.push(request.url);
        const supplied = new URL(request.url, "http://localhost").searchParams.get("token");
        if (supplied !== token) {
          ws.close(4001, "bad token");
          return;
        }
        ws.send(JSON.stringify({ type: "hello", device, connected: true, version: "0.7.1", model, modelDescription, midiSource: "/dev/snd/test", midiChannel: 1 }));
        ws.send(JSON.stringify({ type: "state", state }));
        ws.on("message", (raw) => {
          const message = JSON.parse(raw.toString());
          requests.push(message);
          if (message.command === "input") {
            if (message.bank === "A") state.inputA = message.input;
            else state.inputB = message.input;
          } else if (message.command === "transformer") {
            if (message.bank === "A") state.transformerA = message.active;
            else state.transformerB = message.active;
          } else if (message.command === "fader") {
            if (message.target) state.faders[message.target + message.number] = message.value;
            else state.fader = message.value;
          } else if (message.command === "outputFade") {
            state.outputFade = message.value;
          }
          ws.send(JSON.stringify({ type: "ack", id: message.id }));
          ws.send(JSON.stringify({ type: "state", state }));
        });
      });
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      return { server, wss, requests, paths, port: server.address().port };
    }

    const v1 = await bridgeServer({
      device: "v1hd",
      model: "v1hd",
      modelDescription: "Roland V-1HD (MIDI)",
      token: "token-a",
      state: { inputA: 1, inputB: 2, transformerA: false, transformerB: false, fader: 10, outputFade: 0 },
    });
    const x32 = await bridgeServer({
      device: "x32",
      model: "x32",
      modelDescription: "Behringer X32 / M32 (MIDI)",
      token: "token-b",
      state: { faders: { dca1: 10 }, mutes: {}, pans: {} },
    });

    const generic = await bridgeServer({
      device: "generic",
      model: "generic",
      modelDescription: "Generic MIDI controller (all MIDI events)",
      token: "token-g",
      state: {},
    });
    const genericServer = generic.wss;
    genericServer.on("connection", (ws) => {
      setTimeout(() => {
        ws.send(JSON.stringify({
          type: "midi",
          device: "generic",
          events: [
            { type: "chord", chord: ["note:1:36", "note:1:38"], chordName: "Note 36 (ch 1) + Note 38 (ch 1)" },
          ],
        }));
      }, 120);
    });

    saveIntegrationSettings({
      songSelect: "off",
      churchSuite: "off",
      mqtt: "off",
      obs: "off",
      avBridge: "local",
      x32: "off",
      midi: "off",
    });
    saveAvBridgeSettings({
      connections: [
        { id: "a", url: "http://127.0.0.1:" + v1.port, token: "token-a" },
        { id: "b", url: "ws://127.0.0.1:" + x32.port + "/ws", token: "token-b" },
        { id: "g", url: "http://127.0.0.1:" + generic.port, token: "token-g" },
      ],
      devices: [
        { connectionId: "a", id: "v1hd", enabled: true, model: "v1hd", modelDescription: "Roland V-1HD (MIDI)", x32Sliders: [], mappings: [] },
        { connectionId: "b", id: "x32", enabled: true, model: "x32", modelDescription: "Behringer X32 / M32 (MIDI)", x32Sliders: [], mappings: [] },
        { connectionId: "g", id: "generic", enabled: true, model: "generic", modelDescription: "Generic MIDI controller (all MIDI events)", x32Sliders: [], mappings: [{
          id: "chord-map", enabled: true, label: "Chord", eventType: "chord", channel: null, number: null, value: null,
          chordName: "Note 36 (ch 1) + Note 38 (ch 1)", method: "POST", path: "/api/test-av-midi",
          bodyTemplate: '{"chord":"{{chordName}}","type":"{{type}}"}',
        }] },
      ],
    });
    startAvBridgeControl();

    const discoveredA = await discoverAvBridgeDevices({ connectionId: "a" });
    const discoveredB = await discoverAvBridgeDevices({ connectionId: "b" });
    await refreshAvBridgeStatus();
    for (let index = 0; index < 80; index++) {
      const status = getAvBridgeStatus();
      if (status.devices.every((device) => device.connected)) break;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }

    await sendAvBridgeCommand({ connectionId: "a", deviceId: "v1hd", command: "input", bank: "A", input: 3 });
    await sendAvBridgeCommand({ connectionId: "a", deviceId: "v1hd", command: "transformer", bank: "B", active: true });
    await sendAvBridgeCommand({ connectionId: "a", deviceId: "v1hd", command: "fader", value: 64 });
    await sendAvBridgeCommand({ connectionId: "a", deviceId: "v1hd", command: "outputFade", value: 32 });
    await sendAvBridgeCommand({ connectionId: "b", deviceId: "x32", command: "fader", target: "dca", number: 1, value: 95 });
    await new Promise((resolve) => setTimeout(resolve, 250));

    const settings = getAvBridgeSettings();
    const status = getAvBridgeStatus();
    const beforeReset = structuredClone(status);
    resetAvBridgeConnection();
    stopMidiController();
    await app.close();
    await new Promise((resolve) => v1.wss.close(resolve));
    await new Promise((resolve) => x32.wss.close(resolve));
    await new Promise((resolve) => generic.wss.close(resolve));
    await new Promise((resolve) => v1.server.close(resolve));
    await new Promise((resolve) => x32.server.close(resolve));
    await new Promise((resolve) => generic.server.close(resolve));

    console.log(JSON.stringify({
      discoveredA,
      discoveredB,
      settings,
      status,
      beforeReset,
      v1Port: v1.port,
      x32Port: x32.port,
      v1Paths: v1.paths,
      x32Paths: x32.paths,
      v1Requests: v1.requests,
      x32Requests: x32.requests,
      hits,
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
      SM_SSL_ENABLED: "false",
      SM_MODULE_BASE: moduleBase,
    },
    timeout: 30_000,
  });
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);

  assert.equal(data.discoveredA.length, 1);
  assert.equal(data.discoveredA[0].id, "v1hd");
  assert.equal(data.discoveredB.length, 1);
  assert.equal(data.discoveredB[0].id, "x32");
  assert.equal(data.settings.connections[0].hasToken, true);
  assert.equal(data.settings.connections[1].hasToken, true);
  assert.equal(data.settings.connections[0].url, "http://127.0.0.1:" + data.v1Port);
  assert.equal(data.settings.connections[1].url, "ws://127.0.0.1:" + data.x32Port + "/ws");
  assert.equal(data.status.connections.length, 3);
  assert.equal(data.status.connections[0].connectedDevices, 1);
  assert.equal(data.status.connections[1].connectedDevices, 1);
  assert.equal(data.status.connections[2].connectedDevices, 1);
  assert.equal(data.status.devices.length, 3);
  assert.equal(data.v1Paths[0].startsWith("/ws/v1hd"), true);
  assert.equal(data.x32Paths[0].startsWith("/ws/x32"), true);
  assert.deepEqual(data.v1Requests.map((request) => request.command), ["input", "transformer", "fader", "outputFade"]);
  assert.equal(data.x32Requests[0].command, "fader");
  assert.equal(data.x32Requests[0].target, "dca");
  assert.equal(data.x32Requests[0].value, 95);
  assert.equal(data.beforeReset.devices[0].state.inputA, 3);
  assert.equal(data.beforeReset.devices[0].state.transformerB, true);
  assert.equal(data.beforeReset.devices[0].state.fader, 64);
  assert.equal(data.beforeReset.devices[0].state.outputFade, 32);
  assert.equal(data.beforeReset.devices[1].state.faders.dca1, 95);
  assert.equal(data.hits.length, 1);
  assert.equal(data.hits[0].chord, "Note 36 (ch 1) + Note 38 (ch 1)");

  fs.rmSync(dir, { recursive: true, force: true });
});

test("does not crash when an AV-WS-Bridge connection is unavailable", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-av-bridge-down-"));
  const emptyEnv = path.join(dir, "empty.env");
  const config = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(config, "{}\n");

  const script = `
    const base = process.env.SM_MODULE_BASE;
    const { saveIntegrationSettings } = await import(base + "integrations.js");
    const { saveAvBridgeSettings } = await import(base + "av-bridge-settings.js");
    const { getAvBridgeStatus, resetAvBridgeConnection, startAvBridgeControl } =
      await import(base + "av-bridge-control.js");

    saveIntegrationSettings({
      songSelect: "off",
      churchSuite: "off",
      mqtt: "off",
      obs: "off",
      avBridge: "local",
      x32: "off",
      midi: "off",
    });
    saveAvBridgeSettings({
      connections: [{ id: "down", url: "http://127.0.0.1:1", token: "" }],
      devices: [{
        connectionId: "down",
        id: "v1hd",
        enabled: true,
        model: "v1hd",
        modelDescription: "Roland V-1HD (MIDI)",
        x32Sliders: [],
        mappings: [],
      }],
    });
    startAvBridgeControl();
    await new Promise((resolve) => setTimeout(resolve, 500));
    const status = getAvBridgeStatus();
    resetAvBridgeConnection();
    console.log(JSON.stringify(status));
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
  const status = JSON.parse(result.stdout);
  assert.equal(status.connections[0].connected, false);
  assert.equal(status.devices[0].connected, false);
  assert.match(status.devices[0].lastError ?? "", /ECONNREFUSED|connect/i);

  fs.rmSync(dir, { recursive: true, force: true });
});
