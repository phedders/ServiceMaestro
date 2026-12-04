import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { integrationSettingsSchema } from "@sm/shared";
import { requireAuth, requireRole } from "../auth.js";
import { getIntegrationSettings, saveIntegrationSettings } from "../integrations.js";
import { getAdapterPlacements } from "../integration-placements.js";
import { MIXER_MAESTRO_URL } from "../config.js";
import { saveSharedSettingsToGit } from "../git-store.js";
import { live } from "../live.js";
import { reloadMqttBridge } from "../mqtt-bridge.js";
import { getMqttSettings, saveMqttSettings } from "../mqtt-settings.js";
import { resetObsConnection } from "../obs-control.js";
import { saveObsSettings } from "../obs-settings.js";
import { reloadAvBridgeConnections, resetAvBridgeConnection } from "../av-bridge-control.js";
import { saveAvBridgeSettings } from "../av-bridge-settings.js";
import { resetX32Connection } from "../x32-control.js";
import { saveX32Settings } from "../x32-settings.js";
import { refreshMidiStatus, resetMidiConnection } from "../midi-control.js";
import { saveMidiSettings } from "../midi-settings.js";
import { readSharedSettings } from "../shared-settings.js";

export async function integrationRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/integrations/settings", { preHandler: requireAuth }, async () => ({
    settings: getIntegrationSettings(),
    placements: getAdapterPlacements(),
    mixerMaestroUrl: MIXER_MAESTRO_URL,
  }));

  app.put(
    "/api/integrations/settings",
    { preHandler: [requireAuth, requireRole("admin")] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const parsed = integrationSettingsSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid adapter settings", issues: parsed.error.issues });
      }
      const before = getIntegrationSettings();
      const settings = saveIntegrationSettings(parsed.data);
      if (settings.obs === "off") live.command({ type: "obsForward", value: false });
      if (settings.avBridge === "off") resetAvBridgeConnection();
      if (settings.avBridge !== "off") void reloadAvBridgeConnections();
      if (settings.x32 === "off") resetX32Connection();
      if (settings.midi === "off") resetMidiConnection();
      if (settings.midi !== "off") void refreshMidiStatus();
      const shared =
        (before.mqtt !== "shared" && settings.mqtt === "shared") ||
        (before.obs !== "shared" && settings.obs === "shared") ||
        (before.avBridge !== "shared" && settings.avBridge === "shared") ||
        (before.x32 !== "shared" && settings.x32 === "shared") ||
        (before.midi !== "shared" && settings.midi === "shared")
          ? readSharedSettings()
          : null;
      if (before.mqtt !== "shared" && settings.mqtt === "shared" && shared?.adapters?.mqtt) {
        saveMqttSettings({
          ...shared.adapters.mqtt,
          clientId: getMqttSettings().clientId,
          password: undefined,
        });
      }
      if (before.obs !== "shared" && settings.obs === "shared" && shared?.adapters?.obs) {
        saveObsSettings({
          ...shared.adapters.obs,
          password: undefined,
        });
        resetObsConnection();
      }
      if (
        before.avBridge !== "shared" &&
        settings.avBridge === "shared" &&
        shared?.adapters?.avBridge
      ) {
        saveAvBridgeSettings(shared.adapters.avBridge);
        reloadAvBridgeConnections();
      }
      if (before.x32 !== "shared" && settings.x32 === "shared" && shared?.adapters?.x32) {
        saveX32Settings({
          ...shared.adapters.x32,
          token: undefined,
        });
        resetX32Connection();
      }
      if (before.midi !== "shared" && settings.midi === "shared" && shared?.adapters?.midi) {
        saveMidiSettings({
          ...shared.adapters.midi,
          token: undefined,
        });
        resetMidiConnection();
      }
      reloadMqttBridge();
      await saveSharedSettingsToGit().catch((error) =>
        request.log.warn({ err: error }, "shared adapter settings save failed"),
      );
      return { settings };
    },
  );
}
