import type { FastifyInstance } from "fastify";
import { displayOutputSchema } from "@sm/shared";
import { requireAuth, requirePermission } from "../auth.js";
import {
  createDisplayOutput,
  deleteDisplayOutput,
  listDisplayOutputs,
  updateDisplayOutput,
} from "../display-outputs.js";
import { saveSharedSettingsToGit } from "../git-store.js";
import { getDisplayConfig } from "../display-config.js";
import { live } from "../live.js";
import {
  pushStreamerConfig,
  streamerCastDevices,
  streamerCastStart,
  streamerCastStop,
  streamerStatus,
} from "../streamer.js";

function scope(value: unknown): "shared" | "local" {
  return value === "local" ? "local" : "shared";
}

export async function outputRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/outputs", { preHandler: requireAuth }, async () => ({
    outputs: listDisplayOutputs(),
  }));

  app.get("/api/streamer/status", { preHandler: requireAuth }, async () => ({
    streamer: await streamerStatus(),
  }));

  app.get(
    "/api/streamer/cast/devices",
    { preHandler: [requireAuth, requirePermission("settings")] },
    async () => streamerCastDevices(),
  );

  app.post(
    "/api/streamer/cast/start",
    { preHandler: [requireAuth, requirePermission("settings")] },
    async (request, reply) => {
      const body = request.body as
        | {
            outputId?: unknown;
            host?: unknown;
            name?: unknown;
            audio?: unknown;
            resolution?: unknown;
            fps?: unknown;
          }
        | undefined;
      const outputId = typeof body?.outputId === "string" ? body.outputId.trim() : "";
      const host = typeof body?.host === "string" ? body.host.trim() : "";
      if (!outputId || !host) {
        return reply.code(400).send({ error: "Choose an output and a Chromecast" });
      }
      // Make sure a just-created or just-restarted streamer knows the output.
      await pushStreamerConfig().catch(() => false);
      const result = await streamerCastStart({
        outputId,
        host,
        name: typeof body?.name === "string" ? body.name : undefined,
        audio: typeof body?.audio === "boolean" ? body.audio : undefined,
        resolution: typeof body?.resolution === "string" ? body.resolution : undefined,
        fps: typeof body?.fps === "number" ? body.fps : undefined,
      });
      if (!result.ok) {
        return reply.code(502).send({ error: result.error ?? "Could not start the cast" });
      }
      return result;
    },
  );

  app.post(
    "/api/streamer/cast/stop",
    { preHandler: [requireAuth, requirePermission("settings")] },
    async (request, reply) => {
      const body = request.body as { outputId?: unknown; host?: unknown } | undefined;
      const outputId = typeof body?.outputId === "string" ? body.outputId.trim() : "";
      if (!outputId) {
        return reply.code(400).send({ error: "Choose an output to stop casting" });
      }
      const result = await streamerCastStop({
        outputId,
        host: typeof body?.host === "string" ? body.host : undefined,
      });
      if (!result.ok) {
        return reply.code(502).send({ error: result.error ?? "Could not stop the cast" });
      }
      return result;
    },
  );

  app.post(
    "/api/outputs",
    { preHandler: [requireAuth, requirePermission("settings")] },
    async (request, reply) => {
      const body = request.body as { output?: unknown; scope?: unknown } | undefined;
      const parsed = displayOutputSchema.safeParse(body?.output);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid output", issues: parsed.error.issues });
      }
      try {
        const output = createDisplayOutput(parsed.data, scope(body?.scope));
        if (output.scope === "shared") {
          await saveSharedSettingsToGit().catch((error) =>
            request.log.warn({ err: error }, "shared output save failed"),
          );
        }
        live.updateDisplayConfig(getDisplayConfig());
        void pushStreamerConfig();
        return reply.code(201).send({ output, outputs: listDisplayOutputs() });
      } catch (error) {
        return reply.code(400).send({
          error: error instanceof Error ? error.message : "Could not create output",
        });
      }
    },
  );

  app.put(
    "/api/outputs/:id",
    { preHandler: [requireAuth, requirePermission("settings")] },
    async (request, reply) => {
      const id = (request.params as { id: string }).id;
      const body = request.body as { output?: unknown } | undefined;
      const parsed = displayOutputSchema.safeParse(body?.output);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid output", issues: parsed.error.issues });
      }
      try {
        const output = updateDisplayOutput(id, parsed.data);
        if (output.scope === "shared") {
          await saveSharedSettingsToGit().catch((error) =>
            request.log.warn({ err: error }, "shared output save failed"),
          );
        }
        live.updateDisplayConfig(getDisplayConfig());
        void pushStreamerConfig();
        return { output, outputs: listDisplayOutputs() };
      } catch (error) {
        return reply.code(400).send({
          error: error instanceof Error ? error.message : "Could not update output",
        });
      }
    },
  );

  app.delete(
    "/api/outputs/:id",
    { preHandler: [requireAuth, requirePermission("settings")] },
    async (request, reply) => {
      const id = (request.params as { id: string }).id;
      const existing = listDisplayOutputs().find((output) => output.id === id);
      if (!existing) return reply.code(404).send({ error: "Output not found" });
      deleteDisplayOutput(id);
      if (existing.scope === "shared") {
        await saveSharedSettingsToGit().catch((error) =>
          request.log.warn({ err: error }, "shared output save failed"),
        );
      }
      live.updateDisplayConfig(getDisplayConfig());
      void pushStreamerConfig();
      return { ok: true, outputs: listDisplayOutputs() };
    },
  );
}
