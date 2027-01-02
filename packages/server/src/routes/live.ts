import type { FastifyInstance, FastifyReply } from "fastify";
import {
  liveCommandSchema,
  liveApplySchema,
  livePagePreviewSchema,
  quickImageSchema,
  quickVideoSchema,
  quickSongSchema,
  quickTextSchema,
  startSessionSchema,
} from "@sm/shared";
import { requireAuth, requirePermission } from "../auth.js";
import { live } from "../live.js";
import { sendObsPage } from "../obs-control.js";
import { isObsEnabled } from "../integrations.js";

async function remoteClicker(direction: -1 | 1, reply: FastifyReply) {
  const state = live.getState();
  if (state.obsForward || state.rClickerTarget === "obs") {
    if (!isObsEnabled()) {
      return reply.code(409).send({ error: "OBS is not enabled" });
    }
    try {
      await sendObsPage(direction);
    } catch (error) {
      return reply.code(502).send({
        error:
          error instanceof Error
            ? `OBS forward failed: ${error.message}`
            : "OBS forward failed",
      });
    }
    return { state: live.getState() };
  }
  return { state: live.command({ type: "page", delta: direction }) };
}

export async function liveRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/live", { preHandler: requireAuth }, async () => {
    return { state: live.getState() };
  });

  app.get("/api/live/refresh-debug", { preHandler: requireAuth }, async () => {
    return live.refreshDebug();
  });

  app.post(
    "/api/live/start",
    { preHandler: [requireAuth, requirePermission("live")] },
    async (request, reply) => {
      const parsed = startSessionSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: "Invalid start request" });
      try {
        return { state: live.start(parsed.data.setlistId, parsed.data.status, request.user?.id ?? null) };
      } catch (error) {
        return reply.code(400).send({ error: (error as Error).message });
      }
    },
  );

  app.post(
    "/api/live/command",
    { preHandler: [requireAuth, requirePermission("live")] },
    async (request, reply) => {
      const parsed = liveCommandSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: "Invalid command", issues: parsed.error.issues });
      const state = live.getState();
      if (
        state.obsForward &&
        isObsEnabled() &&
        parsed.data.type === "page" &&
        parsed.data.delta !== 0
      ) {
        try {
          const direction = parsed.data.delta > 0 ? 1 : -1;
          const times = Math.min(50, Math.abs(parsed.data.delta));
          for (let index = 0; index < times; index += 1) {
            await sendObsPage(direction);
          }
          return { state: live.getState() };
        } catch (error) {
          return reply.code(502).send({
            error:
              error instanceof Error
                ? `OBS forward failed: ${error.message}`
                : "OBS forward failed",
          });
        }
      }
      return { state: live.command(parsed.data) };
    },
  );

  app.post(
    "/api/live/r-prev",
    { preHandler: [requireAuth, requirePermission("live")] },
    async (_request, reply) => remoteClicker(-1, reply),
  );

  app.post(
    "/api/live/r-next",
    { preHandler: [requireAuth, requirePermission("live")] },
    async (_request, reply) => remoteClicker(1, reply),
  );

  app.post(
    "/api/live/page-preview",
    { preHandler: [requireAuth, requirePermission("live")] },
    async (request, reply) => {
      const parsed = livePagePreviewSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid page preview", issues: parsed.error.issues });
      }
      try {
        return live.previewPageSource(
          parsed.data.itemIndex,
          parsed.data.source,
          parsed.data.format ?? null,
        );
      } catch (error) {
        return reply.code(400).send({ error: (error as Error).message });
      }
    },
  );

  app.post(
    "/api/live/quick-text",
    { preHandler: [requireAuth, requirePermission("live")] },
    async (request, reply) => {
      const parsed = quickTextSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: "Invalid text" });
      return {
        state: parsed.data.replace
          ? live.quickTextNow(parsed.data.text)
          : live.quickText(parsed.data.text),
      };
    },
  );

  app.post(
    "/api/live/quick-song",
    { preHandler: [requireAuth, requirePermission("live")] },
    async (request, reply) => {
      const parsed = quickSongSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid song", issues: parsed.error.issues });
      }
      try {
        const options = {
          keyOverride: parsed.data.keyOverride,
          transpose: parsed.data.transpose,
          verseOrder: parsed.data.verseOrder,
        };
        return {
          state:
            parsed.data.mode === "append"
              ? live.appendSong(parsed.data.songId, options)
              : live.quickSong(parsed.data.songId, options),
        };
      } catch (error) {
        const message = (error as Error).message;
        return reply
          .code(message === "Song not found" ? 404 : /live session/.test(message) ? 409 : 500)
          .send({ error: message });
      }
    },
  );

  app.post(
    "/api/live/quick-image",
    { preHandler: [requireAuth, requirePermission("live")] },
    async (request, reply) => {
      const parsed = quickImageSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid image", issues: parsed.error.issues });
      }
      try {
        return { state: live.quickImage(parsed.data.path, parsed.data.title) };
      } catch (error) {
        return reply.code(400).send({ error: (error as Error).message });
      }
    },
  );

  app.post(
    "/api/live/quick-video",
    { preHandler: [requireAuth, requirePermission("live")] },
    async (request, reply) => {
      const parsed = quickVideoSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid video", issues: parsed.error.issues });
      }
      try {
        return { state: live.quickVideo(parsed.data.path, parsed.data.title) };
      } catch (error) {
        return reply.code(400).send({ error: (error as Error).message });
      }
    },
  );

  app.post(
    "/api/live/apply",
    { preHandler: [requireAuth, requirePermission("live")] },
    async (request, reply) => {
      const parsed = liveApplySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid apply request", issues: parsed.error.issues });
      }
      try {
        const state = parsed.data.revisionId
          ? live.applyRevision(parsed.data.revisionId, parsed.data.mode)
          : live.applyCurrent(parsed.data.setlistId!, parsed.data.mode, request.user?.id ?? null);
        return { state };
      } catch (error) {
        return reply.code(400).send({ error: (error as Error).message });
      }
    },
  );

  app.post(
    "/api/live/stop",
    { preHandler: [requireAuth, requirePermission("live")] },
    async () => {
      return { state: live.stop() };
    },
  );

  app.post(
    "/api/live/refresh",
    { preHandler: [requireAuth, requirePermission("live")] },
    async (_request, reply) => {
      try {
        return { state: live.refreshItems() };
      } catch (error) {
        return reply.code(400).send({
          error: error instanceof Error ? error.message : "Could not refresh live items",
        });
      }
    },
  );
}
