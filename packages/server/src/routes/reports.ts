import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { REPORT_EXPORT_FORMATS, type ReportExportFormat } from "@sm/shared";
import { requireAuth } from "../auth.js";
import { reportExport, songUsageReport } from "../reports.js";

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const usageQuerySchema = z.object({
  from: dateSchema.optional(),
  to: dateSchema.optional(),
});

const exportQuerySchema = usageQuerySchema.extend({
  format: z.enum(REPORT_EXPORT_FORMATS).default("csv"),
});

function defaultRange(): { from: string; to: string } {
  const to = new Date();
  const from = new Date(to);
  from.setUTCFullYear(from.getUTCFullYear() - 1);
  from.setUTCDate(from.getUTCDate() + 1);
  return {
    from: from.toISOString().slice(0, 10),
    to: to.toISOString().slice(0, 10),
  };
}

function resolveRange(query: { from?: string; to?: string }) {
  const defaults = defaultRange();
  return { from: query.from ?? defaults.from, to: query.to ?? defaults.to };
}

export async function reportRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    "/api/reports/song-usage",
    { preHandler: requireAuth },
    async (request, reply) => {
      const parsed = usageQuerySchema.safeParse(request.query ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid report range", issues: parsed.error.issues });
      }
      const { from, to } = resolveRange(parsed.data);
      if (from > to) {
        return reply.code(400).send({ error: "The start date must be before the end date" });
      }
      return songUsageReport(from, to);
    },
  );

  app.get(
    "/api/reports/song-usage/export",
    { preHandler: requireAuth },
    async (request, reply) => {
      const parsed = exportQuerySchema.safeParse(request.query ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid report export", issues: parsed.error.issues });
      }
      const { from, to } = resolveRange(parsed.data);
      if (from > to) {
        return reply.code(400).send({ error: "The start date must be before the end date" });
      }
      const format = parsed.data.format as ReportExportFormat;
      const report = songUsageReport(from, to);
      const exported = await reportExport(report, format);
      return reply
        .header("content-type", exported.contentType)
        .header("content-disposition", `attachment; filename="${exported.filename}"`)
        .header("cache-control", "no-store")
        .send(exported.buffer);
    },
  );
}
