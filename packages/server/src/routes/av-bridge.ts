import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  avBridgeCommandSchema,
  avBridgeDiscoverSchema,
  avBridgeSettingsInputSchema,
} from "@sm/shared";
import { requireAuth, requirePermission } from "../auth.js";
import { saveSharedSettingsToGit } from "../git-store.js";
import { getIntegrationSettings, isAvBridgeEnabled } from "../integrations.js";
import {
  discoverAvBridgeDevices,
  getAvBridgeStatus,
  refreshAvBridgeStatus,
  reloadAvBridgeConnections,
  sendAvBridgeCommand,
} from "../av-bridge-control.js";
import { getAvBridgeSettings, saveAvBridgeSettings } from "../av-bridge-settings.js";

async function requireAvBridge(
  _request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  if (!isAvBridgeEnabled()) {
    await reply.code(404).send({ error: "AV Bridge adapter is disabled" });
  }
}

export async function avBridgeRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    "/api/av-bridge/settings",
    { preHandler: [requireAuth, requirePermission("settings"), requireAvBridge] },
    async () => ({ settings: getAvBridgeSettings(), status: getAvBridgeStatus() }),
  );

  app.put(
    "/api/av-bridge/settings",
    { preHandler: [requireAuth, requirePermission("settings"), requireAvBridge] },
    async (request, reply) => {
      const parsed = avBridgeSettingsInputSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid AV Bridge settings",
          issues: parsed.error.issues,
        });
      }
      const settings = saveAvBridgeSettings(parsed.data);
      const status = reloadAvBridgeConnections();
      if (getIntegrationSettings().avBridge === "shared") {
        await saveSharedSettingsToGit().catch((error) =>
          request.log.warn({ err: error }, "shared AV Bridge settings save failed"),
        );
      }
      return { settings, status };
    },
  );

  app.post(
    "/api/av-bridge/discover",
    { preHandler: [requireAuth, requirePermission("settings"), requireAvBridge] },
    async (request, reply) => {
      const parsed = avBridgeDiscoverSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid AV Bridge discovery request",
          issues: parsed.error.issues,
        });
      }
      try {
        return { devices: await discoverAvBridgeDevices(parsed.data) };
      } catch (error) {
        return reply.code(502).send({
          error:
            error instanceof Error ? error.message : "Could not discover AV-WS-Bridge devices",
        });
      }
    },
  );

  app.post(
    "/api/av-bridge/test",
    { preHandler: [requireAuth, requirePermission("settings"), requireAvBridge] },
    async (_request, reply) => {
      try {
        return { status: await refreshAvBridgeStatus() };
      } catch (error) {
        return reply.code(502).send({
          error: error instanceof Error ? error.message : "Could not connect to the AV-WS-Bridge",
          status: getAvBridgeStatus(),
        });
      }
    },
  );

  app.get(
    "/api/av-bridge/status",
    { preHandler: [requireAuth, requireAvBridge] },
    async () => ({ status: await refreshAvBridgeStatus() }),
  );

  app.post(
    "/api/av-bridge/command",
    { preHandler: [requireAuth, requirePermission("live"), requireAvBridge] },
    async (request, reply) => {
      const parsed = avBridgeCommandSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid AV Bridge command",
          issues: parsed.error.issues,
        });
      }
      try {
        await sendAvBridgeCommand(parsed.data);
        return { ok: true, status: getAvBridgeStatus() };
      } catch (error) {
        return reply.code(502).send({
          error: error instanceof Error ? error.message : "Could not send the AV Bridge command",
          status: getAvBridgeStatus(),
        });
      }
    },
  );
}
