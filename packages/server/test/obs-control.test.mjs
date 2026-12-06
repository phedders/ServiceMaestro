import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("sends OBS page and custom commands with optional source override", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-obs-control-"));
  const emptyEnv = path.join(dir, "empty.env");
  const config = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(config, "{}\n");
  fs.mkdirSync(path.join(dir, "fonts"));
  fs.mkdirSync(path.join(dir, "images"));

  const script = `
    import { createHash } from "node:crypto";
    import { WebSocketServer } from "ws";
    const base = process.env.SM_MODULE_BASE;
    const { saveObsSettings, saveObsSourceName } = await import(base + "obs-settings.js");
    const { saveIntegrationSettings } = await import(base + "integrations.js");
    const { getSystemInfo } = await import(base + "system-info.js");
    saveIntegrationSettings({
      songSelect: "off",
      churchSuite: "off",
      mqtt: "off",
      obs: "local",
    });
    const {
      listObsBrowserSources,
      listObsPublicControls,
      listObsScenes,
      refreshObsStatus,
      resetObsConnection,
      sendObsControl,
      sendObsPage,
      testObsConnection,
    } = await import(base + "obs-control.js");

    const PASSWORD = "websok";
    const SALT = "salt-value";
    const CHALLENGE = "challenge-value";
    const expected = (() => {
      const secret = createHash("sha256").update(PASSWORD + SALT).digest("base64");
      return createHash("sha256").update(secret + CHALLENGE).digest("base64");
    })();
    const requests = [];
    let identifyEventSubscriptions;
    let studioMode = true;
    const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await new Promise((resolve) => wss.once("listening", resolve));
    const port = wss.address().port;
    wss.on("connection", (ws) => {
      ws.send(JSON.stringify({
        op: 0,
        d: {
          obsWebSocketVersion: "5.7.6",
          rpcVersion: 1,
          authentication: { challenge: CHALLENGE, salt: SALT },
        },
      }));
      ws.on("message", (raw) => {
        const frame = JSON.parse(raw.toString());
        if (frame.op === 1) {
          identifyEventSubscriptions = frame.d.eventSubscriptions;
          if (frame.d.authentication !== expected) {
            ws.close(4009, "Authentication failed");
            return;
          }
          ws.send(JSON.stringify({ op: 2, d: { negotiatedRpcVersion: 1 } }));
          return;
        }
        if (frame.op !== 6) return;
        requests.push({
          requestType: frame.d.requestType,
          requestData: frame.d.requestData,
        });
        let responseData = {};
        if (frame.d.requestType === "GetVersion") {
          responseData = { obsVersion: "33.0.1", obsWebSocketVersion: "5.7.6" };
        }
        if (frame.d.requestType === "GetInputList") {
          responseData = {
            inputs: [
              { inputName: "Zulu", inputKind: "browser_source" },
              { inputName: "alpha", inputKind: "browser_source" },
              { inputName: "SM Main", inputKind: "browser_source" },
            ],
          };
        }
        if (frame.d.requestType === "GetStreamStatus") {
          responseData = { outputActive: true, outputReconnecting: false };
        }
        if (frame.d.requestType === "GetSceneList") {
          responseData = {
            scenes: [
              { sceneName: "Scene A", sceneIndex: 0 },
              { sceneName: "Scene B", sceneIndex: 1 },
            ],
            currentProgramSceneName: "Scene A",
            currentPreviewSceneName: "Scene B",
          };
        }
        if (frame.d.requestType === "GetStudioModeEnabled") {
          responseData = { studioModeEnabled: studioMode };
        }
        ws.send(JSON.stringify({
          op: 7,
          d: {
            requestType: frame.d.requestType,
            requestId: frame.d.requestId,
            requestStatus: { result: true, code: 100 },
            responseData,
          },
        }));
      });
    });

    saveObsSettings({
      host: "127.0.0.1:" + port,
      protocol: "ws",
      password: PASSWORD,
      sourceNameOverride: false,
    });
    await sendObsPage(-1);
    await sendObsPage(1);

    saveObsSettings({
      host: "127.0.0.1:" + port,
      protocol: "ws",
      password: PASSWORD,
      sourceNameOverride: true,
      sourceName: "Presentation",
      commands: [
        {
          id: "space",
          enabled: true,
          label: "Space",
          command: JSON.stringify({
            vendorName: "obs-browser-hid",
            requestType: "SendKey",
            requestData: { sourceName: "current", key: "space" },
          }),
        },
        {
          id: "version",
          enabled: true,
          label: "Version",
          command: JSON.stringify({ requestType: "GetVersion", requestData: {} }),
        },
        {
          id: "stream",
          enabled: true,
          label: "Stream",
          command: JSON.stringify({ requestType: "ToggleStream", requestData: {} }),
          group: "Streaming",
          confirm: "off",
        },
        {
          id: "scene",
          enabled: true,
          label: "Scene B",
          command: JSON.stringify({ action: "select-scene", sceneName: "Scene B" }),
          action: "scene",
          sceneName: "Scene B",
          group: "Scenes",
          confirm: "always",
        },
        {
          id: "disabled",
          enabled: false,
          label: "Disabled",
          command: JSON.stringify({ requestType: "GetVersion", requestData: {} }),
        },
      ],
    });
    resetObsConnection();
    await sendObsPage(1);
    await sendObsControl("space");
    await sendObsControl("version");
    saveObsSourceName("browsersource2");
    await sendObsPage(1);
    const sceneList = await listObsScenes();
    await sendObsControl("scene");
    studioMode = false;
    await sendObsControl("scene");
    let disabledError = "";
    try {
      await sendObsControl("disabled");
    } catch (error) {
      disabledError = error.message;
    }
    const sources = await listObsBrowserSources();
    const status = await testObsConnection();
    const streamStatus = await refreshObsStatus();
    const obsSystemInfo = getSystemInfo().obs;
    saveIntegrationSettings({
      songSelect: "off",
      churchSuite: "off",
      mqtt: "off",
      obs: "off",
    });
    const disabledControls = listObsPublicControls();
    saveIntegrationSettings({
      songSelect: "off",
      churchSuite: "off",
      mqtt: "off",
      obs: "local",
    });
    const controls = listObsPublicControls();
    resetObsConnection();
    await new Promise((resolve) => wss.close(resolve));

    console.log(
      JSON.stringify({
        requests,
        identifyEventSubscriptions,
        status,
        streamStatus,
        obsSystemInfo,
        sources,
        sceneList,
        controls,
        disabledControls,
        disabledError,
      }),
    );
  `;

  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      SM_ENV_FILE: emptyEnv,
      SM_CONFIG_FILE: config,
      SM_DATA_DIR: dir,
      SM_FONTS_DIR: path.join(dir, "fonts"),
      SM_IMAGES_DIR: path.join(dir, "images"),
      SM_GIT_ENABLED: "false",
      SM_SSL_ENABLED: "false",
      SM_MODULE_BASE: moduleBase,
    },
    timeout: 30_000,
  });
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);

  assert.equal(data.requests.length, 20);
  assert.equal(data.identifyEventSubscriptions, undefined);
  assert.deepEqual(data.sources, ["alpha", "SM Main", "Zulu"]);
  assert.deepEqual(data.sceneList.scenes, ["Scene A", "Scene B"]);
  assert.equal(data.sceneList.studioMode, true);
  assert.equal(data.sceneList.programScene, "Scene A");
  assert.equal(data.sceneList.previewScene, "Scene B");
  assert.deepEqual(
    data.requests
      .filter((request) => request.requestType === "SetCurrentPreviewScene")
      .map((request) => request.requestData),
    [{ sceneName: "Scene B" }],
  );
  assert.deepEqual(
    data.requests
      .filter((request) => request.requestType === "SetCurrentProgramScene")
      .map((request) => request.requestData),
    [{ sceneName: "Scene B" }],
  );
  assert.equal(data.streamStatus.streaming, true);
  assert.equal(data.streamStatus.studioMode, false);
  assert.equal(data.streamStatus.programScene, "Scene A");
  assert.equal(data.streamStatus.previewScene, "Scene B");
  assert.equal(data.obsSystemInfo.mode, "local");
  assert.equal(data.obsSystemInfo.connected, true);
  assert.equal(data.obsSystemInfo.streaming, true);
  assert.equal(data.obsSystemInfo.host, data.status.host);
  assert.deepEqual(data.disabledControls, []);
  assert.deepEqual(
    data.controls.map((control) => [
      control.label,
      control.streamAction,
      control.sceneName,
      control.group,
      control.confirm,
      control.targetState,
    ]),
    [
      ["Space", null, null, "", "never", "unknown"],
      ["Version", null, null, "", "never", "unknown"],
      ["Stream", "toggle", null, "Streaming", "off", "off"],
      ["Scene B", null, "Scene B", "Scenes", "always", "on"],
    ],
  );
  const vendorCalls = data.requests.filter(
    (request) => request.requestType === "CallVendorRequest",
  );
  assert.equal(vendorCalls.length, 5);
  assert.deepEqual(
    vendorCalls.slice(0, 2).map((request) => request.requestData.requestData),
    [
      { sourceName: "current", key: "Left" },
      { sourceName: "current", key: "Right" },
    ],
  );
  assert.deepEqual(
    vendorCalls.slice(2).map((request) => request.requestData.requestData),
    [
      { sourceName: "Presentation", key: "Right" },
      { sourceName: "Presentation", key: "space" },
      { sourceName: "browsersource2", key: "Right" },
    ],
  );
  assert.equal(
    data.requests.find((request) => request.requestType === "GetVersion")?.requestType,
    "GetVersion",
  );
  assert.equal(data.status.connected, true);
  assert.equal(data.status.obsVersion, "33.0.1");
  assert.match(data.disabledError, /Unknown or disabled OBS control/);

  fs.rmSync(dir, { recursive: true, force: true });
});
