import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, requirePermission } from "../auth.js";
import { hasSongApprovalPermission } from "../users.js";
import { importSongs, scanSongs } from "../importer.js";
import { parseSongFile } from "../importers/index.js";
import {
  applyOpenLpScan,
  discardOpenLpScan,
  downloadOpenLpRemote,
  previewOpenLpScan,
  storeOpenLpScan,
} from "../openlp-db.js";
import {
  getOpenLpRemoteCredentials,
  getOpenLpRemoteSettings,
  saveOpenLpRemoteSettings,
} from "../openlp-remote.js";
import { saveSharedSettingsToGit } from "../git-store.js";

const applySchema = z.object({
  paths: z.array(z.string().min(1).max(1000)).max(2000).optional(),
  decisions: z
    .array(
      z.object({
        path: z.string().min(1).max(1000),
        action: z.enum(["skip", "replace", "duplicate"]),
        title: z.string().trim().max(300).optional(),
        alternateTitles: z.string().trim().max(2000).optional().nullable(),
      }),
    )
    .max(2000)
    .optional(),
  simplifyPageIds: z.boolean().optional(),
});

const parseSchema = z.object({
  filename: z.string().min(1).max(500),
  content: z.string().min(1).max(2_000_000),
});

const openLpApplySchema = z.object({
  scanId: z.string().uuid(),
  sourceRefs: z.array(z.string().trim().min(1).max(200)).max(5000),
  approvedBy: z.string().trim().max(120).optional().nullable(),
});

const openLpRemoteSchema = z.object({
  url: z.string().trim().url().max(2000).nullable(),
  username: z.string().trim().max(200).optional().nullable(),
  password: z.string().max(500).optional(),
  clearPassword: z.boolean().optional(),
  ignoreChurchCcli: z.string().trim().regex(/^\d*$/).max(20).optional().nullable(),
});

export async function importRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    "/api/import/scan",
    { preHandler: [requireAuth, requirePermission("songs")] },
    async (_request, reply) => {
      try {
        return scanSongs();
      } catch (error) {
        return reply.code(400).send({ error: (error as Error).message });
      }
    },
  );

  app.post(
    "/api/import/apply",
    { preHandler: [requireAuth, requirePermission("songs")] },
    async (request, reply) => {
      const parsed = applySchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid import request", issues: parsed.error.issues });
      }
      try {
        return importSongs(
          parsed.data.paths,
          undefined,
          parsed.data.decisions,
          { simplifyPageIds: parsed.data.simplifyPageIds },
        );
      } catch (error) {
        return reply.code(400).send({ error: (error as Error).message });
      }
    },
  );

  app.get(
    "/api/import/openlp/remote",
    { preHandler: requireAuth },
    async () => getOpenLpRemoteSettings(),
  );

  app.put(
    "/api/import/openlp/remote",
    { preHandler: [requireAuth, requirePermission("settings")] },
    async (request, reply) => {
      const parsed = openLpRemoteSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid OpenLP remote settings", issues: parsed.error.issues });
      }
      try {
        const settings = saveOpenLpRemoteSettings(parsed.data);
        await saveSharedSettingsToGit().catch((error) =>
          request.log.warn({ err: error }, "shared OpenLP URL save failed"),
        );
        return settings;
      } catch (error) {
        return reply.code(400).send({ error: (error as Error).message });
      }
    },
  );

  app.post(
    "/api/import/openlp/download",
    { preHandler: [requireAuth, requirePermission("songs")] },
    async (_request, reply) => {
      try {
        const remote = getOpenLpRemoteCredentials();
        const downloaded = await downloadOpenLpRemote(
          remote.url,
          remote.username,
          remote.password,
        );
        const scanId = storeOpenLpScan(downloaded.buffer, downloaded.filename);
        try {
          return previewOpenLpScan(scanId, downloaded.filename);
        } catch (error) {
          discardOpenLpScan(scanId);
          throw error;
        }
      } catch (error) {
        return reply.code(400).send({ error: (error as Error).message });
      }
    },
  );

  app.post(
    "/api/import/openlp/sync",
    { preHandler: [requireAuth, requirePermission("songs")] },
    async (_request, reply) => {
      try {
        const remote = getOpenLpRemoteCredentials();
        const downloaded = await downloadOpenLpRemote(
          remote.url,
          remote.username,
          remote.password,
        );
        const scanId = storeOpenLpScan(downloaded.buffer, downloaded.filename);
        const preview = previewOpenLpScan(scanId, downloaded.filename);
        const selected = preview.songs
          .filter((song) => song.status !== "unchanged")
          .map((song) => song.sourceRef);
        const report = applyOpenLpScan(scanId, selected);
        return {
          preview: {
            total: preview.total,
            newCount: preview.newCount,
            changedCount: preview.changedCount,
            unchangedCount: preview.unchangedCount,
          },
          report,
        };
      } catch (error) {
        return reply.code(400).send({ error: (error as Error).message });
      }
    },
  );

  app.post(
    "/api/import/openlp/preview",
    { preHandler: [requireAuth, requirePermission("songs")] },
    async (request, reply) => {
      const file = await request.file();
      if (!file) return reply.code(400).send({ error: "Upload a songs.sqlite file" });
      const buffer = await file.toBuffer();
      if (
        buffer.length < 16 ||
        buffer.subarray(0, 16).toString("utf8") !== "SQLite format 3\u0000"
      ) {
        return reply.code(400).send({ error: "That file is not a SQLite database" });
      }
      const scanId = storeOpenLpScan(buffer, file.filename || "songs.sqlite");
      try {
        return previewOpenLpScan(scanId, file.filename || "songs.sqlite");
      } catch (error) {
        discardOpenLpScan(scanId);
        return reply.code(400).send({ error: (error as Error).message });
      }
    },
  );

  app.post(
    "/api/import/openlp/apply",
    { preHandler: [requireAuth, requirePermission("songs")] },
    async (request, reply) => {
      const parsed = openLpApplySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid import selection", issues: parsed.error.issues });
      }
      const approvedBy = parsed.data.approvedBy?.trim() || null;
      if (approvedBy && !hasSongApprovalPermission(request.user!)) {
        return reply.code(403).send({ error: "No song approval permission" });
      }
      try {
        return applyOpenLpScan(
          parsed.data.scanId,
          parsed.data.sourceRefs,
          approvedBy,
        );
      } catch (error) {
        return reply.code(400).send({ error: (error as Error).message });
      }
    },
  );

  app.post(
    "/api/import/parse",
    { preHandler: [requireAuth, requirePermission("songs")] },
    async (request, reply) => {
      const parsed = parseSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid file", issues: parsed.error.issues });
      }
      return { song: parseSongFile(parsed.data.filename, parsed.data.content) };
    },
  );
}
