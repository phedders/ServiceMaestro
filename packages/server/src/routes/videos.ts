import type { FastifyInstance } from "fastify";
import { requireAuth, requirePermission } from "../auth.js";
import { deleteVideo, listVideos, saveVideo } from "../videos.js";

function fieldValue(fields: Record<string, unknown>, name: string): string | undefined {
  const value = fields[name] as { value?: unknown } | { value?: unknown }[] | undefined;
  if (Array.isArray(value)) return value[0]?.value == null ? undefined : String(value[0].value);
  return value?.value == null ? undefined : String(value.value);
}

export async function videoRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/videos", { preHandler: requireAuth }, async (request, reply) => {
    reply.header("cache-control", "no-store");
    return {
      root: "videos",
      videos: listVideos((request.query as { q?: string }).q),
    };
  });

  app.post(
    "/api/videos",
    { preHandler: [requireAuth, requirePermission("videos")] },
    async (request, reply) => {
      const file = await request.file({
        limits: { fileSize: 4 * 1024 * 1024 * 1024, files: 1 },
      });
      if (!file) return reply.code(400).send({ error: "No video uploaded" });
      try {
        const fields = file.fields as unknown as Record<string, unknown>;
        const video = await saveVideo({
          stream: file.file,
          filename: file.filename,
          folder: fieldValue(fields, "folder") ?? "uploads",
        });
        return reply.code(201).send({ video });
      } catch (error) {
        return reply.code(400).send({ error: (error as Error).message });
      }
    },
  );

  app.delete(
    "/api/videos",
    { preHandler: [requireAuth, requirePermission("videos")] },
    async (request, reply) => {
      const relative = (request.query as { path?: string }).path;
      if (!relative || !deleteVideo(relative)) {
        return reply.code(404).send({ error: "Video not found" });
      }
      return { ok: true };
    },
  );
}
