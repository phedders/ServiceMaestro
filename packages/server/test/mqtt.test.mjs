import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("stores MQTT credentials encrypted and exposes only public controls", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-mqtt-"));
  const emptyEnv = path.join(dir, "empty.env");
  const config = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(config, "{}\n");

  const script = `
    const { db } = await import(process.env.SM_MODULE_BASE + "db.js");
    const {
      getMqttRuntimeSettings,
      getMqttSettings,
      saveMqttSettings,
    } = await import(process.env.SM_MODULE_BASE + "mqtt-settings.js");
    const {
      getIntegrationSettings,
      saveIntegrationSettings,
    } = await import(process.env.SM_MODULE_BASE + "integrations.js");
    const {
      isAllowedMqttApiPath,
      listMqttControls,
      mqttControlPayload,
      mqttControlTopic,
      mqttFeedbackIsActive,
      mqttFeedbackTopic,
    } = await import(process.env.SM_MODULE_BASE + "mqtt-bridge.js");

    const initialIntegrations = getIntegrationSettings();
    saveIntegrationSettings({
      songSelect: "local",
      churchSuite: "local",
      mqtt: "shared",
    });
    const saved = saveMqttSettings({
      brokerUrl: "broker.example.test:8883",
      protocol: "mqtts",
      username: "maestro",
      clientId: "sm-test",
      password: "very-secret-password",
      incomingPrefix: "sm/in",
      mappings: [{
        id: "next",
        enabled: true,
        command: "live/next",
        method: "POST",
        path: "/api/live/command",
        bodyTemplate: '{"type":"next"}',
        sourceClients: ["operator-a"],
      }],
      outgoingPrefix: "sm/out",
      publishDebug: true,
      publishInformation: true,
      publishEvents: false,
      controls: [{
        id: "lights",
        enabled: true,
        label: "Lights",
        path: "lights/scene",
        usePrefix: true,
        type: "select",
        payload: "",
        options: [
          { label: "Welcome", payload: "scene-1" },
          { label: "Sermon", payload: "scene-2" },
        ],
        placement: "live",
        group: "Lighting",
        feedbackTopic: "lights/state",
        feedbackOnValue: "on,active",
        feedbackColour: "#22c55e",
        min: 0,
        max: 100,
      }, {
        id: "volume",
        enabled: true,
        label: "Volume",
        path: "volume",
        usePrefix: true,
        type: "slider",
        payload: '{"level":{{value}}}',
        options: [],
        placement: "live",
        feedbackTopic: "volume/state",
        feedbackOnValue: "on",
        feedbackColour: "#f59e0b",
        min: 0,
        max: 127,
      }],
    });
    const runtime = getMqttRuntimeSettings();
    const lights = saved.controls.find((control) => control.id === "lights");
    const volume = saved.controls.find((control) => control.id === "volume");
    const passwordRow = db
      .prepare("SELECT value FROM app_settings WHERE key = 'mqtt_password'")
      .get();
    const controls = listMqttControls();
    const cleared = saveMqttSettings({
      ...runtime,
      password: undefined,
      clearPassword: true,
    });

    console.log(JSON.stringify({
      initialIntegrations,
      integrations: getIntegrationSettings(),
      saved,
      runtimePassword: runtime.password,
      encryptedPassword: passwordRow.value,
      controls,
      clearedHasPassword: cleared.hasPassword,
      allowedLive: isAllowedMqttApiPath("/api/live/command"),
      blockedAuth: isAllowedMqttApiPath("/api/auth/login"),
      blockedUsers: isAllowedMqttApiPath("/api/users/abc"),
      blockedTraversal: isAllowedMqttApiPath("/api/live/../users"),
      blockedEncodedTraversal: isAllowedMqttApiPath("/api/live/%2e%2e/users"),
      prefixedTopic: mqttControlTopic("sm/out", "lights/scene", true),
      absoluteTopic: mqttControlTopic("sm/out", "/lighting/scene", false),
      controlUsePrefix: saved.controls[0]?.usePrefix,
      volumeRange: volume ? [volume.min, volume.max] : null,
      feedbackTopic: lights ? mqttFeedbackTopic(saved.outgoingPrefix, lights) : null,
      feedbackActive: lights ? mqttFeedbackIsActive(lights, "ACTIVE") : null,
      feedbackInactive: lights ? mqttFeedbackIsActive(lights, "off") : null,
      selectPayload: lights ? mqttControlPayload(lights, 1) : null,
      sliderPayload: volume ? mqttControlPayload(volume, undefined, 64) : null,
      clampedSliderPayload: volume ? mqttControlPayload(volume, undefined, 200) : null,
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

  assert.deepEqual(data.initialIntegrations, {
    songSelect: "local",
    churchSuite: "local",
    mqtt: "off",
    obs: "off",
    avBridge: "off",
    x32: "off",
    midi: "off",
  });
  assert.equal(data.integrations.mqtt, "shared");
  assert.equal(data.saved.hasPassword, true);
  assert.equal(data.saved.brokerUrl, "broker.example.test:8883");
  assert.equal(data.saved.protocol, "mqtts");
  assert.equal(data.runtimePassword, "very-secret-password");
  assert.equal(data.encryptedPassword.includes("very-secret-password"), false);
  assert.deepEqual(data.controls, [
    {
      id: "lights",
      label: "Lights",
      type: "select",
      placement: "live",
      group: "Lighting",
      options: [{ label: "Welcome" }, { label: "Sermon" }],
      min: 0,
      max: 100,
      feedback: null,
    },
    {
      id: "volume",
      label: "Volume",
      type: "slider",
      placement: "live",
      group: "",
      options: [],
      min: 0,
      max: 127,
      feedback: null,
    },
  ]);
  assert.equal(data.clearedHasPassword, false);
  assert.equal(data.allowedLive, true);
  assert.equal(data.blockedAuth, false);
  assert.equal(data.blockedUsers, false);
  assert.equal(data.blockedTraversal, false);
  assert.equal(data.blockedEncodedTraversal, false);
  assert.equal(data.prefixedTopic, "sm/out/lights/scene");
  assert.equal(data.absoluteTopic, "/lighting/scene");
  assert.equal(data.controlUsePrefix, true);
  assert.deepEqual(data.volumeRange, [0, 127]);
  assert.equal(data.feedbackTopic, "sm/out/lights/state");
  assert.equal(data.feedbackActive, true);
  assert.equal(data.feedbackInactive, false);
  assert.equal(data.selectPayload, "scene-2");
  assert.equal(data.sliderPayload, '{"level":64}');
  assert.equal(data.clampedSliderPayload, '{"level":127}');
});
