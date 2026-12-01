import type { FastifyInstance } from "fastify";
import { obsSettingsInputSchema } from "@sm/shared";
import { requireAuth, requirePermission } from "../auth.js";
import {
  getObsStatus,
  listObsBrowserSources,
  listObsPublicControls,
  refreshObsStatus,
  resetObsConnection,
  sendObsControl,
  testObsConnection,
} from "../obs-control.js";
import { getObsSettings, saveObsSettings } from "../obs-settings.js";

export async function obsRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    "/api/obs/settings",
    { preHandler: [requireAuth, requirePermission("settings")] },
    async () => ({ settings: getObsSettings(), status: getObsStatus() }),
  );

  app.put(
    "/api/obs/settings",
    { preHandler: [requireAuth, requirePermission("settings")] },
    async (request, reply) => {
      const parsed = obsSettingsInputSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid OBS settings",
          issues: parsed.error.issues,
        });
      }
      const settings = saveObsSettings(parsed.data);
      resetObsConnection();
      return { settings, status: getObsStatus() };
    },
  );

  app.post(
    "/api/obs/test",
    { preHandler: [requireAuth, requirePermission("settings")] },
    async (_request, reply) => {
      try {
        return { status: await testObsConnection() };
      } catch (error) {
        return reply.code(502).send({
          error: error instanceof Error ? error.message : "Could not connect to OBS",
          status: getObsStatus(),
        });
      }
    },
  );

  app.get(
    "/api/obs/sources",
    { preHandler: [requireAuth, requirePermission("settings")] },
    async (_request, reply) => {
      try {
        return { sources: await listObsBrowserSources(), status: getObsStatus() };
      } catch (error) {
        return reply.code(502).send({
          error:
            error instanceof Error
              ? error.message
              : "Could not read the OBS browser source list",
          status: getObsStatus(),
        });
      }
    },
  );

  app.get("/api/obs/status", { preHandler: requireAuth }, async () => ({
    status: await refreshObsStatus(),
  }));

  app.get("/api/obs/controls", { preHandler: requireAuth }, async () => ({
    controls: listObsPublicControls(),
  }));

  app.post(
    "/api/obs/controls/:id/send",
    { preHandler: [requireAuth, requirePermission("live")] },
    async (request, reply) => {
      try {
        await sendObsControl((request.params as { id: string }).id);
        return { ok: true };
      } catch (error) {
        return reply.code(502).send({
          error: error instanceof Error ? error.message : "Could not send OBS command",
        });
      }
    },
  );
}
