import type { FastifyInstance } from "fastify";
import { layoutSaveSchema } from "@sm/shared";
import { requireAuth, requireRole } from "../auth.js";
import { saveSharedLayoutToGit } from "../git-store.js";
import {
  getLayoutState,
  normalizeLayout,
  saveLocalLayout,
  saveSharedLayoutState,
} from "../layout-settings.js";

export async function layoutRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/layout", { preHandler: requireAuth }, async () => getLayoutState());

  app.put(
    "/api/layout",
    { preHandler: [requireAuth, requireRole("admin")] },
    async (request, reply) => {
      const parsed = layoutSaveSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid layout configuration",
          issues: parsed.error.issues,
        });
      }
      const config = normalizeLayout(parsed.data.config);
      if (parsed.data.target === "shared") {
        try {
          await saveSharedLayoutToGit(config);
        } catch (error) {
          return reply.code(400).send({
            error:
              error instanceof Error
                ? error.message
                : "Could not save the shared layout",
          });
        }
        return saveSharedLayoutState(config);
      }
      return saveLocalLayout(config);
    },
  );
}
