import type { FastifyInstance } from "fastify";
import { requireAuth, requirePermission } from "../auth.js";
import { deleteVideo, listVideos, saveVideo } from "../videos.js";
import { downloadYouTubeMedia, getYtDlpStatus } from "../youtube-import.js";
import {
  getVideoConversion,
  listActiveVideoConversions,
  startVideoConversion,
} from "../video-conversion.js";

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
      conversions: listActiveVideoConversions(),
      ytDlp: await getYtDlpStatus(),
    };
  });

  app.post(
    "/api/videos/convert",
    { preHandler: [requireAuth, requirePermission("videos")] },
    async (request, reply) => {
      const body = request.body as { path?: unknown } | undefined;
      const relative = typeof body?.path === "string" ? body.path.trim() : "";
      if (!relative) {
        return reply.code(400).send({ error: "Choose a video to convert" });
      }
      try {
        const job = startVideoConversion(relative);
        return reply.code(202).send({ job });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Could not start conversion";
        const status = message.includes("already running") ? 409 : message.includes("not found") ? 404 : 400;
        return reply.code(status).send({ error: message });
      }
    },
  );

  app.get(
    "/api/videos/convert/:id",
    { preHandler: requireAuth },
    async (request, reply) => {
      const job = getVideoConversion((request.params as { id: string }).id);
      if (!job) return reply.code(404).send({ error: "Conversion not found" });
      reply.header("cache-control", "no-store");
      return { job };
    },
  );

  app.post(
    "/api/videos",
    { preHandler: [requireAuth, requirePermission("videos")] },
    async (request, reply) => {
      let file: Awaited<ReturnType<typeof request.file>>;
      try {
        file = await request.file({
          limits: { fileSize: 4 * 1024 * 1024 * 1024, files: 1 },
        });
      } catch (error) {
        request.log.warn({ err: error }, "media upload parsing failed");
        return reply.code(400).send({
          error: error instanceof Error ? error.message : "Could not read the uploaded file",
        });
      }
      if (!file) return reply.code(400).send({ error: "No media uploaded" });
      try {
        const fields = file.fields as unknown as Record<string, unknown>;
        const extractAudioValue = (fieldValue(fields, "extractAudio") ?? "").toLowerCase();
        const video = await saveVideo({
          stream: file.file,
          filename: file.filename,
          folder: fieldValue(fields, "folder") ?? "uploads",
          extractAudio: extractAudioValue === "1" || extractAudioValue === "true",
        });
        return reply.code(201).send({ video });
      } catch (error) {
        // Consume the remaining multipart body when saveVideo rejects before
        // reading the stream (for example an unsupported extension or a
        // read-only library). Otherwise browsers can leave the upload pending.
        try {
          file.file.resume();
        } catch {
          // The upload stream may already be closed.
        }
        request.log.warn(
          { err: error, filename: file.filename },
          "media upload failed",
        );
        return reply.code(400).send({ error: (error as Error).message });
      }
    },
  );

  app.post(
    "/api/videos/youtube",
    { preHandler: [requireAuth, requirePermission("videos")] },
    async (request, reply) => {
      const body = request.body as
        | { url?: unknown; folder?: unknown; extractAudio?: unknown }
        | undefined;
      const url = typeof body?.url === "string" ? body.url.trim() : "";
      if (!url) return reply.code(400).send({ error: "Enter a YouTube URL" });
      try {
        const video = await downloadYouTubeMedia({
          url,
          folder: typeof body?.folder === "string" ? body.folder : undefined,
          extractAudio: body?.extractAudio === true,
        });
        return reply.code(201).send({ video });
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Could not pull from YouTube";
        return reply
          .code(message.includes("not installed") ? 503 : 400)
          .send({ error: message });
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
