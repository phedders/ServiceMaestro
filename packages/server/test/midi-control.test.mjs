import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("discovers a bridge controller and receives MIDI and chord events", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-midi-"));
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
    const { saveMidiSettings } = await import(base + "midi-settings.js");
    const {
      discoverMidiDevices,
      getMidiStatus,
      isAllowedMidiApiPath,
      matchesMidiMapping,
      refreshMidiStatus,
      resetMidiConnection,
      startMidiController,
      stopMidiController,
    } = await import(base + "midi-control.js");

    const hits = [];
    const app = Fastify();
    app.post("/api/test-midi", async (request) => {
      hits.push(request.body);
      return { ok: true };
    });

    const server = http.createServer((request, response) => {
      if (request.url.startsWith("/devices")) {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          defaultDevice: "generic",
          devices: [{
            device: "generic",
            model: "generic",
            modelDescription: "Generic MIDI controller (all MIDI events)",
            connected: true,
            midiSource: "/dev/snd/midiC3D0",
            midiChannel: 1,
            state: {},
          }],
        }));
        return;
      }
      response.statusCode = 404;
      response.end();
    });
    const wss = new WebSocketServer({ server });
    wss.on("connection", (ws, request) => {
      if (!request.url.startsWith("/ws/generic")) {
        ws.close(4004, "wrong device");
        return;
      }
      ws.send(JSON.stringify({
        type: "hello",
        device: "generic",
        connected: true,
        version: "0.8.0",
        model: "generic",
        modelDescription: "Generic MIDI controller (all MIDI events)",
        midiSource: "/dev/snd/midiC3D0",
        midiChannel: 1,
      }));
      setTimeout(() => {
        ws.send(JSON.stringify({
          type: "midi",
          device: "generic",
          events: [
            { type: "noteOn", channel: 1, number: 36, value: 127, status: 144, raw: [144, 36, 127] },
            { type: "noteOn", channel: 1, number: 38, value: 127, status: 144, raw: [144, 38, 127] },
            { type: "noteOff", channel: 1, number: 36, value: 0, status: 128, raw: [128, 36, 0] },
            { type: "programChange", channel: 1, number: 0, status: 192, raw: [192, 0] },
            { type: "chord", chord: ["note:1:36", "note:1:38"], chordName: "Note 36 (ch 1) + Note 38 (ch 1)" },
          ],
        }));
      }, 80);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const bridgeUrl = "http://127.0.0.1:" + address.port;

    saveIntegrationSettings({
      songSelect: "off",
      churchSuite: "off",
      mqtt: "off",
      obs: "off",
      avBridge: "off",
      x32: "off",
      midi: "local",
    });
    saveMidiSettings({
      bridgeUrl,
      deviceId: "generic",
      token: "bridge-token",
      mappings: [{
        id: "chord-map",
        enabled: true,
        label: "Chord",
        eventType: "chord",
        channel: null,
        number: null,
        value: null,
        chordName: "Note 36 (ch 1) + Note 38 (ch 1)",
        method: "POST",
        path: "/api/test-midi",
        bodyTemplate: '{"chord":"{{chordName}}","type":"{{type}}"}',
      }],
    });
    startMidiController(app);

    const discovered = await discoverMidiDevices();
    const connected = await refreshMidiStatus();
    await new Promise((resolve) => setTimeout(resolve, 250));
    const status = getMidiStatus();
    const mapping = {
      id: "chord-map",
      enabled: true,
      label: "Chord",
      eventType: "chord",
      channel: null,
      number: null,
      value: null,
      chordName: "Note 36 (ch 1) + Note 38 (ch 1)",
      method: "POST",
      path: "/api/live/command",
      bodyTemplate: '{"type":"next"}',
    };
    const chordEvent = status.events.find((event) => event.type === "chord");
    const programEvent = status.events.find((event) => event.type === "programChange");
    const programMapping = {
      ...mapping,
      eventType: "programChange",
      chordName: null,
      number: 0,
      value: null,
    };
    const programMatchesZero = matchesMidiMapping(programMapping, programEvent);
    const programMatchesAny = matchesMidiMapping({ ...programMapping, number: null }, programEvent);
    const programRejectsOne = matchesMidiMapping({ ...programMapping, number: 1 }, programEvent);
    const programMatchesNoValue = matchesMidiMapping({ ...programMapping, value: "none" }, programEvent);
    const programRejectsNoNumber = matchesMidiMapping({ ...programMapping, number: "none" }, programEvent);
    const programRejectsValueZero = matchesMidiMapping({ ...programMapping, value: 0 }, programEvent);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const matched = matchesMidiMapping(mapping, chordEvent);
    const unmatched = matchesMidiMapping({ ...mapping, chordName: "other" }, chordEvent);
    const allowedLive = isAllowedMidiApiPath("/api/live/command");
    const blockedMidi = isAllowedMidiApiPath("/api/midi/settings");
    const blockedTraversal = isAllowedMidiApiPath("/api/live/../users");
    resetMidiConnection();
    stopMidiController();
    await app.close();
    await new Promise((resolve) => wss.close(resolve));
    await new Promise((resolve) => server.close(resolve));

    console.log(JSON.stringify({
      discovered,
      connected,
      status,
      matched,
      unmatched,
      programNumber: programEvent?.number,
      programHasValue: programEvent?.value !== undefined,
      programMatchesZero,
      programMatchesAny,
      programRejectsOne,
      programMatchesNoValue,
      programRejectsNoNumber,
      programRejectsValueZero,
      allowedLive,
      blockedMidi,
      blockedTraversal,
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

  assert.equal(data.discovered.length, 1);
  assert.equal(data.discovered[0].id, "generic");
  assert.equal(data.discovered[0].model, "generic");
  assert.equal(data.connected.connected, true);
  assert.equal(data.connected.deviceConnected, true);
  assert.equal(data.status.connected, true);
  assert.equal(data.status.events.length, 5);
  assert.equal(data.status.events[0].type, "noteOn");
  assert.equal(data.status.events[3].type, "programChange");
  assert.equal(data.status.events[4].type, "chord");
  assert.equal(data.status.events[4].chordName, "Note 36 (ch 1) + Note 38 (ch 1)");
  assert.equal(data.matched, true);
  assert.equal(data.unmatched, false);
  assert.equal(data.programNumber, 0);
  assert.equal(data.programHasValue, false);
  assert.equal(data.programMatchesZero, true);
  assert.equal(data.programMatchesAny, true);
  assert.equal(data.programRejectsOne, false);
  assert.equal(data.programMatchesNoValue, true);
  assert.equal(data.programRejectsNoNumber, false);
  assert.equal(data.programRejectsValueZero, false);
  assert.equal(data.allowedLive, true);
  assert.equal(data.blockedMidi, false);
  assert.equal(data.blockedTraversal, false);
  assert.equal(data.hits.length, 1);
  assert.equal(data.hits[0].chord, "Note 36 (ch 1) + Note 38 (ch 1)");
  assert.equal(data.hits[0].type, "chord");

  fs.rmSync(dir, { recursive: true, force: true });
});
