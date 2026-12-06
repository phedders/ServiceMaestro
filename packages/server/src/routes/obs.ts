import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { obsSettingsInputSchema, obsSourceNameSchema } from "@sm/shared";
import { requireAuth, requirePermission } from "../auth.js";
import { getIntegrationSettings, isObsEnabled } from "../integrations.js";
import { saveSharedSettingsToGit } from "../git-store.js";
import {
  getObsStatus,
  listObsBrowserSources,
  listObsPublicControls,
  listObsScenes,
  refreshObsStatus,
  resetObsConnection,
  sendObsControl,
  testObsConnection,
} from "../obs-control.js";
import {
  getObsSettings,
  saveObsSettings,
  saveObsSourceName,
} from "../obs-settings.js";

async function requireObs(
  _request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  if (!isObsEnabled()) {
    await reply.code(404).send({ error: "OBS adapter is disabled" });
  }
}

export async function obsRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    "/api/obs/settings",
    { preHandler: [requireAuth, requirePermission("settings"), requireObs] },
    async () => ({ settings: getObsSettings(), status: getObsStatus() }),
  );

  app.put(
    "/api/obs/settings",
    { preHandler: [requireAuth, requirePermission("settings"), requireObs] },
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
      if (getIntegrationSettings().obs === "shared") {
        await saveSharedSettingsToGit().catch((error) =>
          request.log.warn({ err: error }, "shared OBS settings save failed"),
        );
      }
      return { settings, status: getObsStatus() };
    },
  );

  app.post(
    "/api/obs/test",
    { preHandler: [requireAuth, requirePermission("settings"), requireObs] },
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
    { preHandler: [requireAuth, requireObs] },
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

  app.get(
    "/api/obs/scenes",
    { preHandler: [requireAuth, requirePermission("settings"), requireObs] },
    async (_request, reply) => {
      try {
        return { sceneList: await listObsScenes(), status: getObsStatus() };
      } catch (error) {
        return reply.code(502).send({
          error:
            error instanceof Error
              ? error.message
              : "Could not read the OBS scene list",
          status: getObsStatus(),
        });
      }
    },
  );

  app.get("/api/obs/status", { preHandler: [requireAuth, requireObs] }, async () => ({
    status: await refreshObsStatus(),
  }));

  app.get("/api/obs/controls", { preHandler: [requireAuth, requireObs] }, async () => {
    const settings = getObsSettings();
    try {
      await refreshObsStatus();
    } catch {
      // Listing controls still works while OBS is disconnected.
    }
    return {
      controls: listObsPublicControls(),
      sourceOverride: {
        enabled: settings.sourceNameOverride,
        sourceName: settings.sourceName,
      },
      status: getObsStatus(),
    };
  });

  app.put(
    "/api/obs/source-name",
    { preHandler: [requireAuth, requirePermission("live"), requireObs] },
    async (request, reply) => {
      const parsed = obsSourceNameSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid OBS source name" });
      }
      const settings = getObsSettings();
      if (!settings.sourceNameOverride) {
        return reply.code(400).send({ error: "Enable OBS source-name override first" });
      }
      const saved = saveObsSourceName(parsed.data.sourceName);
      return {
        sourceOverride: {
          enabled: saved.sourceNameOverride,
          sourceName: saved.sourceName,
        },
      };
    },
  );

  app.post(
    "/api/obs/controls/:id/send",
    { preHandler: [requireAuth, requirePermission("live"), requireObs] },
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
