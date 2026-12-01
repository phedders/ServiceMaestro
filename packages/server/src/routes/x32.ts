import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { x32CommandSchema, x32SettingsInputSchema } from "@sm/shared";
import { requireAuth, requirePermission } from "../auth.js";
import { saveSharedSettingsToGit } from "../git-store.js";
import { getIntegrationSettings, isX32Enabled } from "../integrations.js";
import {
  getX32Status,
  refreshX32Status,
  resetX32Connection,
  sendX32Command,
} from "../x32-control.js";
import { getX32Settings, saveX32Settings } from "../x32-settings.js";

async function requireX32(
  _request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  if (!isX32Enabled()) {
    await reply.code(404).send({ error: "X32 adapter is disabled" });
  }
}

export async function x32Routes(app: FastifyInstance): Promise<void> {
  app.get(
    "/api/x32/settings",
    { preHandler: [requireAuth, requirePermission("settings"), requireX32] },
    async () => ({ settings: getX32Settings(), status: getX32Status() }),
  );

  app.put(
    "/api/x32/settings",
    { preHandler: [requireAuth, requirePermission("settings"), requireX32] },
    async (request, reply) => {
      const parsed = x32SettingsInputSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid X32 settings",
          issues: parsed.error.issues,
        });
      }
      const settings = saveX32Settings(parsed.data);
      resetX32Connection();
      if (getIntegrationSettings().x32 === "shared") {
        await saveSharedSettingsToGit().catch((error) =>
          request.log.warn({ err: error }, "shared X32 settings save failed"),
        );
      }
      return { settings, status: getX32Status() };
    },
  );

  app.post(
    "/api/x32/test",
    { preHandler: [requireAuth, requirePermission("settings"), requireX32] },
    async (_request, reply) => {
      try {
        return { status: await refreshX32Status() };
      } catch (error) {
        return reply.code(502).send({
          error: error instanceof Error ? error.message : "Could not connect to the AV-WS-Bridge",
          status: getX32Status(),
        });
      }
    },
  );

  app.get(
    "/api/x32/status",
    { preHandler: [requireAuth, requireX32] },
    async () => ({ status: await refreshX32Status() }),
  );

  app.post(
    "/api/x32/command",
    { preHandler: [requireAuth, requirePermission("live"), requireX32] },
    async (request, reply) => {
      const parsed = x32CommandSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid X32 command",
          issues: parsed.error.issues,
        });
      }
      try {
        await sendX32Command(parsed.data);
        return { ok: true, status: getX32Status() };
      } catch (error) {
        return reply.code(502).send({
          error: error instanceof Error ? error.message : "Could not send the X32 command",
          status: getX32Status(),
        });
      }
    },
  );
}
