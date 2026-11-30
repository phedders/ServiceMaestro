import type { FastifyInstance } from "fastify";
import { requireAuth } from "../auth.js";
import { getSystemInfo } from "../system-info.js";

export async function systemRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/system/info", { preHandler: requireAuth }, async () => getSystemInfo());
}
