import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { integrationSettingsSchema } from "@sm/shared";
import { requireAuth, requireRole } from "../auth.js";
import { getIntegrationSettings, saveIntegrationSettings } from "../integrations.js";
import { saveSharedSettingsToGit } from "../git-store.js";
import { live } from "../live.js";
import { reloadMqttBridge } from "../mqtt-bridge.js";
import { getMqttSettings, saveMqttSettings } from "../mqtt-settings.js";
import { resetObsConnection } from "../obs-control.js";
import { saveObsSettings } from "../obs-settings.js";
import { resetV1HdConnection } from "../v1hd-control.js";
import { saveV1HdSettings } from "../v1hd-settings.js";
import { readSharedSettings } from "../shared-settings.js";

export async function integrationRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/integrations/settings", { preHandler: requireAuth }, async () => ({
    settings: getIntegrationSettings(),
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
      if (settings.v1hd === "off") resetV1HdConnection();
      const shared =
        (before.mqtt !== "shared" && settings.mqtt === "shared") ||
        (before.obs !== "shared" && settings.obs === "shared") ||
        (before.v1hd !== "shared" && settings.v1hd === "shared")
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
        before.v1hd !== "shared" &&
        settings.v1hd === "shared" &&
        shared?.adapters?.v1hd
      ) {
        saveV1HdSettings({
          ...shared.adapters.v1hd,
          token: undefined,
        });
        resetV1HdConnection();
      }
      reloadMqttBridge();
      await saveSharedSettingsToGit().catch((error) =>
        request.log.warn({ err: error }, "shared adapter settings save failed"),
      );
      return { settings };
    },
  );
}
