import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { midiSettingsInputSchema } from "@sm/shared";
import { requireAuth, requirePermission } from "../auth.js";
import { saveSharedSettingsToGit } from "../git-store.js";
import { getIntegrationSettings, isMidiEnabled } from "../integrations.js";
import {
  discoverMidiDevices,
  getMidiStatus,
  refreshMidiStatus,
  resetMidiConnection,
} from "../midi-control.js";
import { getMidiSettings, saveMidiSettings } from "../midi-settings.js";

async function requireMidi(
  _request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  if (!isMidiEnabled()) {
    await reply.code(404).send({ error: "MIDI controller adapter is disabled" });
  }
}

export async function midiRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    "/api/midi/settings",
    { preHandler: [requireAuth, requirePermission("settings"), requireMidi] },
    async () => ({ settings: getMidiSettings(), status: getMidiStatus() }),
  );

  app.put(
    "/api/midi/settings",
    { preHandler: [requireAuth, requirePermission("settings"), requireMidi] },
    async (request, reply) => {
      const parsed = midiSettingsInputSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid MIDI controller settings",
          issues: parsed.error.issues,
        });
      }
      const settings = saveMidiSettings(parsed.data);
      resetMidiConnection();
      if (getIntegrationSettings().midi === "shared") {
        await saveSharedSettingsToGit().catch((error) =>
          request.log.warn({ err: error }, "shared MIDI controller settings save failed"),
        );
      }
      return { settings, status: await refreshMidiStatus() };
    },
  );

  app.get(
    "/api/midi/discover",
    { preHandler: [requireAuth, requirePermission("settings"), requireMidi] },
    async (_request, reply) => {
      try {
        return { devices: await discoverMidiDevices() };
      } catch (error) {
        return reply.code(502).send({
          error:
            error instanceof Error ? error.message : "Could not discover MIDI devices",
        });
      }
    },
  );

  app.get(
    "/api/midi/status",
    { preHandler: [requireAuth, requireMidi] },
    async () => ({ status: await refreshMidiStatus() }),
  );
}
