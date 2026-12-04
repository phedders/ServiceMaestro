import type { FastifyInstance } from "fastify";
import { requireAuth } from "../auth.js";
import { createMixerMaestroAssertion } from "../mixer-maestro-assertion.js";

export async function mixerMaestroRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    "/api/auth/mixer-maestro/assertion",
    { preHandler: requireAuth },
    async (request, reply) => {
      try {
        const assertion = createMixerMaestroAssertion(request.user!);
        reply.header("Cache-Control", "no-store");
        reply.header("Pragma", "no-cache");
        // Lets an nginx auth_request (or equivalent proxy) copy the token into
        // the downstream request without parsing the JSON response body.
        reply.header("X-Mixer-Maestro-Assertion", assertion.token);
        reply.header("X-Mixer-Maestro-Expires", assertion.expiresAt);
        return assertion;
      } catch (error) {
        return reply.code(503).send({
          error:
            error instanceof Error
              ? error.message
              : "Mixer Maestro assertions are not configured",
        });
      }
    },
  );
}
