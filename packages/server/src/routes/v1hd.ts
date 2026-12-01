import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { v1hdCommandSchema, v1hdSettingsInputSchema } from "@sm/shared";
import { requireAuth, requirePermission } from "../auth.js";
import { saveSharedSettingsToGit } from "../git-store.js";
import { getIntegrationSettings, isV1HdEnabled } from "../integrations.js";
import {
  getV1HdStatus,
  refreshV1HdStatus,
  resetV1HdConnection,
  sendV1HdCommand,
} from "../v1hd-control.js";
import { getV1HdSettings, saveV1HdSettings } from "../v1hd-settings.js";

async function requireV1Hd(
  _request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  if (!isV1HdEnabled()) {
    await reply.code(404).send({ error: "V-1HD adapter is disabled" });
  }
}

export async function v1hdRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    "/api/v1hd/settings",
    { preHandler: [requireAuth, requirePermission("settings"), requireV1Hd] },
    async () => ({ settings: getV1HdSettings(), status: getV1HdStatus() }),
  );

  app.put(
    "/api/v1hd/settings",
    { preHandler: [requireAuth, requirePermission("settings"), requireV1Hd] },
    async (request, reply) => {
      const parsed = v1hdSettingsInputSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid V-1HD settings",
          issues: parsed.error.issues,
        });
      }
      const settings = saveV1HdSettings(parsed.data);
      resetV1HdConnection();
      if (getIntegrationSettings().v1hd === "shared") {
        await saveSharedSettingsToGit().catch((error) =>
          request.log.warn({ err: error }, "shared V-1HD settings save failed"),
        );
      }
      return { settings, status: getV1HdStatus() };
    },
  );

  app.post(
    "/api/v1hd/test",
    { preHandler: [requireAuth, requirePermission("settings"), requireV1Hd] },
    async (_request, reply) => {
      try {
        return { status: await refreshV1HdStatus() };
      } catch (error) {
        return reply.code(502).send({
          error: error instanceof Error ? error.message : "Could not connect to the Vision Mixer Bridge",
          status: getV1HdStatus(),
        });
      }
    },
  );

  app.get(
    "/api/v1hd/status",
    { preHandler: [requireAuth, requireV1Hd] },
    async () => ({ status: await refreshV1HdStatus() }),
  );

  app.post(
    "/api/v1hd/command",
    { preHandler: [requireAuth, requirePermission("live"), requireV1Hd] },
    async (request, reply) => {
      const parsed = v1hdCommandSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid V-1HD command",
          issues: parsed.error.issues,
        });
      }
      try {
        await sendV1HdCommand(parsed.data);
        return { ok: true, status: getV1HdStatus() };
      } catch (error) {
        return reply.code(502).send({
          error: error instanceof Error ? error.message : "Could not send the V-1HD command",
          status: getV1HdStatus(),
        });
      }
    },
  );
}
