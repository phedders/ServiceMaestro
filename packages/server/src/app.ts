import fs from "node:fs";
import path from "node:path";
import Fastify, { type FastifyInstance, type FastifyReply } from "fastify";
import cookie from "@fastify/cookie";
import fastifyStatic from "@fastify/static";
import multipart from "@fastify/multipart";
import { Server } from "socket.io";
import {
  displayConfigSchema,
  gitSettingsSchema,
  liveCommandSchema,
  quickTextSchema,
  type PermissionModule,
  type PublicUser,
} from "@sm/shared";
import {
  COOKIE_NAME,
  CONTROL_DIST,
  DISPLAY_DIR,
  GIT_ENABLED,
  LOG_LEVEL,
  OUTPUT_TOKEN,
  SSL_DIR,
  SSL_ENABLED,
  TRUST_PROXY,
} from "./config.js";
import {
  parseCookies,
  requireAuth,
  requirePermission,
  userForRequest,
  userForToken,
} from "./auth.js";
import { createOutputSocket, registerDisplayRoutes } from "./display-app.js";
import {
  diagnosticsSnapshot,
  healthSnapshot,
  registerRequestDiagnostics,
} from "./diagnostics.js";
import { sendHtmlFile } from "./send-html.js";
import { live } from "./live.js";
import { sendObsPage } from "./obs-control.js";
import { isObsEnabled } from "./integrations.js";
import { getDisplayConfig, saveDisplayConfig } from "./display-config.js";
import { getGitSettings, saveGitSettings } from "./settings.js";
import { getControlTlsStatus } from "./tls.js";
import { listDisplayOutputs } from "./display-outputs.js";
import {
  installSecurityHeaders,
  originAllowed,
  requestOriginAllowed,
} from "./security.js";
import { hasPermission, hasReadPermission } from "./users.js";
import { logActivity, logRequestActivity } from "./activity.js";
import { musiciansPathDecision } from "./musicians-paths.js";
import { markInsecureCookieRequest } from "./request-flags.js";
import { archiveRoutes } from "./routes/archives.js";
import { authRoutes } from "./routes/auth.js";
import { mixerMaestroRoutes } from "./routes/mixer-maestro.js";
import { userRoutes } from "./routes/users.js";
import { activityRoutes } from "./routes/activity.js";
import { songRoutes } from "./routes/songs.js";
import { setlistRoutes } from "./routes/setlists.js";
import { liveRoutes } from "./routes/live.js";
import { dashboardRoutes } from "./routes/dashboard.js";
import { importRoutes } from "./routes/imports.js";
import { bibleRoutes } from "./routes/bible.js";
import { assetRoutes } from "./routes/assets.js";
import { transferRoutes } from "./routes/transfer.js";
import { fontRoutes } from "./routes/fonts.js";
import { churchsuiteRoutes } from "./routes/churchsuite.js";
import { integrationRoutes } from "./routes/integrations.js";
import { mqttRoutes } from "./routes/mqtt.js";
import { obsRoutes } from "./routes/obs.js";
import { avBridgeRoutes } from "./routes/av-bridge.js";
import { x32Routes } from "./routes/x32.js";
import { midiRoutes } from "./routes/midi.js";
import { layoutRoutes } from "./routes/layout.js";
import { settingsRoutes } from "./routes/settings.js";
import { imageRoutes } from "./routes/images.js";
import { videoRoutes } from "./routes/videos.js";
import { tarpRoutes } from "./routes/tarp.js";
import { backgroundRoutes } from "./routes/backgrounds.js";
import { brandingRoutes } from "./routes/branding.js";
import { stingerRoutes } from "./routes/stingers.js";
import { songSelectRoutes } from "./routes/songselect.js";
import { siteScrapingRoutes } from "./routes/site-scraping.js";
import { outputRoutes } from "./routes/outputs.js";
import { reportRoutes } from "./routes/reports.js";
import { systemRoutes } from "./routes/system.js";
import {
  configureGitAutoSync,
  exportAllToGit,
  gitStatus,
  gitConflicts,
  initializeGitStorage,
  pullGitRepo,
  pushGit,
  pushGitRepo,
  resolveGitConflict,
  saveSharedSettingsToGit,
  syncGitFromRemotes,
} from "./git-store.js";

/**
 * Read access is enforced for module data routes. Shared data such as songs,
 * images and backgrounds remains readable when the user can read a module that
 * depends on it (for example, a set-list operator still needs the song list).
 */
const READ_RULES: Array<{ prefix: string; modules: PermissionModule[] }> = [
  { prefix: "/api/songs", modules: ["songs", "setlists", "churchsuite"] },
  { prefix: "/api/assets", modules: ["songs", "setlists"] },
  { prefix: "/api/setlists", modules: ["setlists"] },
  { prefix: "/api/bible", modules: ["bible", "setlists"] },
  { prefix: "/api/images", modules: ["images", "setlists", "tarp"] },
  { prefix: "/api/videos", modules: ["videos", "setlists", "live"] },
  { prefix: "/api/backgrounds", modules: ["backgrounds", "setlists", "tarp"] },
  { prefix: "/api/stingers", modules: ["stingers", "setlists"] },
  { prefix: "/api/tarp", modules: ["tarp"] },
  { prefix: "/api/outputs", modules: ["settings"] },
  { prefix: "/api/settings", modules: ["settings", "setlists", "bible"] },
  { prefix: "/api/fonts", modules: ["settings"] },
  { prefix: "/api/display/config", modules: ["settings", "live"] },
  { prefix: "/api/git", modules: ["settings"] },
  { prefix: "/api/archives", modules: ["songs", "setlists", "tarp"] },
  { prefix: "/api/churchsuite", modules: ["churchsuite", "setlists", "settings"] },
  { prefix: "/api/transfer", modules: ["setlists"] },
  { prefix: "/api/reports", modules: ["reports"] },
];

function readRuleForPath(pathname: string) {
  return READ_RULES.find(
    (rule) => pathname === rule.prefix || pathname.startsWith(`${rule.prefix}/`),
  );
}

function sendMusiciansIndex(reply: FastifyReply, musiciansOnly: boolean): FastifyReply {
  const file = path.join(CONTROL_DIST, "index.html");
  if (!musiciansOnly || !fs.existsSync(file)) return sendHtmlFile(reply, file);
  const html = fs
    .readFileSync(file, "utf8")
    .replace("</head>", '<meta name="sm-musicians-only" content="true" /></head>');
  return reply.type("text/html; charset=utf-8").send(html);
}

export async function buildApp(
  tls: { key: Buffer; cert: Buffer } | null,
  options: { musiciansOnly?: boolean; initializeStorage?: boolean } = {},
): Promise<{
  app: FastifyInstance;
  io: Server;
  outputIo: Server;
}> {
  const app = Fastify({
    logger: { level: LOG_LEVEL },
    trustProxy: TRUST_PROXY,
    ...(tls ? { https: tls } : {}),
  });
  app.decorateRequest("smInsecureCookie", false);

  installSecurityHeaders(app, false, true);
  registerRequestDiagnostics(app, "control");
  app.addHook("onRequest", async (request, reply) => {
    if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return;
    if (!requestOriginAllowed(request)) {
      return reply.code(403).send({ error: "Cross-origin request rejected" });
    }
  });
  if (options.musiciansOnly) {
    if (!tls) {
      app.addHook("onRequest", async (request) => {
        // A direct plain-HTTP musicians listener needs a non-Secure cookie so
        // login works. Behind a TLS proxy with TRUST_PROXY, request.protocol
        // is https and the cookie should stay Secure.
        if (!(TRUST_PROXY && request.protocol === "https")) {
          markInsecureCookieRequest(request);
        }
      });
    }
    app.addHook("onRequest", async (request, reply) => {
      const pathname = request.url.split("?")[0] ?? request.url;
      const decision = musiciansPathDecision(pathname);
      if (decision.action === "redirect") return reply.redirect(decision.location);
      if (decision.action === "reject") return reply.code(404).send({ error: "Not found" });
    });
  }

  app.addHook("onResponse", async (request, reply) => {
    logRequestActivity(request, reply.statusCode);
  });

  app.addHook("preHandler", async (request, reply) => {
    if (request.method !== "GET" && request.method !== "HEAD") return;
    const pathname = request.url.split("?")[0] ?? request.url;
    if (!pathname.startsWith("/api/")) return;
    const rule = readRuleForPath(pathname);
    if (!rule) return;
    const user = request.user ?? userForRequest(request);
    if (!user) return;
    if (!rule.modules.some((module) => hasReadPermission(user, module))) {
      return reply.code(403).send({ error: "No read access to this module" });
    }
  });

  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: 50 * 1024 * 1024, files: 1, fields: 10 } });

  const controlAssets = path.join(CONTROL_DIST, "assets");
  if (fs.existsSync(controlAssets)) {
    await app.register(fastifyStatic, {
      root: controlAssets,
      prefix: "/assets/",
      decorateReply: false,
      cacheControl: true,
      maxAge: "1h",
    });
  }

  await app.register(authRoutes);
  await app.register(mixerMaestroRoutes);
  await app.register(userRoutes);
  await app.register(archiveRoutes);
  await app.register(activityRoutes);
  await app.register(songRoutes);
  await app.register(setlistRoutes);
  await app.register(liveRoutes);
  await app.register(dashboardRoutes);
  await app.register(importRoutes);
  await app.register(bibleRoutes);
  await app.register(assetRoutes);
  await app.register(transferRoutes);
  await app.register(fontRoutes);
  await app.register(churchsuiteRoutes);
  await app.register(integrationRoutes);
  await app.register(mqttRoutes);
  await app.register(obsRoutes);
  await app.register(avBridgeRoutes);
  await app.register(x32Routes);
  await app.register(midiRoutes);
  await app.register(layoutRoutes);
  await app.register(settingsRoutes);
  await app.register(imageRoutes);
  await app.register(videoRoutes);
  await app.register(tarpRoutes);
  await app.register(backgroundRoutes);
  await app.register(brandingRoutes);
  await app.register(stingerRoutes);
  await app.register(songSelectRoutes);
  await app.register(siteScrapingRoutes);
  await app.register(outputRoutes);
  await app.register(reportRoutes);
  await app.register(systemRoutes);

  app.get("/", async (_request, reply) => sendHtmlFile(reply, path.join(CONTROL_DIST, "index.html")));
  app.get("/login", async (_request, reply) => sendHtmlFile(reply, path.join(CONTROL_DIST, "index.html")));
  app.get("/musicians", async (_request, reply) =>
    sendMusiciansIndex(reply, options.musiciansOnly === true),
  );
  app.get("/musicians/", async (_request, reply) =>
    sendMusiciansIndex(reply, options.musiciansOnly === true),
  );
  app.get("/icon.svg", async (_request, reply) => {
    const file = path.join(CONTROL_DIST, "icon.svg");
    if (!fs.existsSync(file)) return reply.code(204).send();
    return reply.type("image/svg+xml").send(fs.readFileSync(file));
  });
  app.get("/favicon.ico", async (_request, reply) => reply.code(204).send());

  await registerDisplayRoutes(app, { allowSessionImages: true });

  app.get("/obs-main", async (_request, reply) => sendHtmlFile(reply, path.join(DISPLAY_DIR, "main.html")));
  app.get("/obs-lower", async (_request, reply) => sendHtmlFile(reply, path.join(DISPLAY_DIR, "main.html")));
  app.get("/obs-lowerthird", async (_request, reply) => sendHtmlFile(reply, path.join(DISPLAY_DIR, "main.html")));
  app.get("/obs-twothirds", async (_request, reply) => sendHtmlFile(reply, path.join(DISPLAY_DIR, "main.html")));
  app.get("/obs-mainfull", async (_request, reply) => sendHtmlFile(reply, path.join(DISPLAY_DIR, "full.html")));
  app.get("/obs-fullscreen", async (_request, reply) => sendHtmlFile(reply, path.join(DISPLAY_DIR, "full.html")));
  app.get("/obs-two-thirds", async (_request, reply) => sendHtmlFile(reply, path.join(DISPLAY_DIR, "two-thirds.html")));
  app.get("/obs-stage", async (_request, reply) => sendHtmlFile(reply, path.join(DISPLAY_DIR, "stage.html")));
  app.get("/obs-chords", async (_request, reply) => sendHtmlFile(reply, path.join(DISPLAY_DIR, "chords.html")));

  app.get("/api/health", async () => healthSnapshot());

  app.get("/api/diagnostics", { preHandler: requireAuth }, async () =>
    diagnosticsSnapshot(),
  );

  app.get("/api/ssl/status", { preHandler: requireAuth }, async () => ({
    enabled: SSL_ENABLED,
    status: getControlTlsStatus(),
  }));

  app.get("/api/ssl/ca.crt", { preHandler: requireAuth }, async (_request, reply) => {
    const file = path.join(SSL_DIR, "ca.crt");
    if (!fs.existsSync(file)) {
      return reply.code(404).send({ error: "Local CA certificate not available" });
    }
    reply.header("content-type", "application/x-x509-ca-cert");
    reply.header("content-disposition", 'attachment; filename="service-maestro-ca.crt"');
    return reply.send(fs.readFileSync(file));
  });

  app.get("/api/display/views", { preHandler: requireAuth }, async () => {
    const token = encodeURIComponent(OUTPUT_TOKEN);
    return {
      views: [
        ...listDisplayOutputs()
          .filter((output) => output.enabled)
          .map((output) => ({
            id: output.id,
            label: output.label,
            menuTitle: output.friendlyName.trim() || null,
            url: `/display/${encodeURIComponent(output.id)}?token=${token}`,
            kind: "display" as const,
            showInLivePreviews: output.showIn.livePreviews,
            showInOutputsMenu: output.showIn.outputsMenu,
            showInMusicians: output.showIn.musicians,
          })),
        { id: "musicians", label: "Musicians view", url: "/musicians", kind: "app" as const },
      ],
    };
  });

  app.get("/api/display/config", { preHandler: requireAuth }, async () => ({
    config: getDisplayConfig(),
  }));

  app.put(
    "/api/display/config",
    { preHandler: [requireAuth, requirePermission("settings")] },
    async (request, reply) => {
      const parsed = displayConfigSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid display config", issues: parsed.error.issues });
      }
      const config = saveDisplayConfig(parsed.data);
      await saveSharedSettingsToGit().catch((error) =>
        request.log.warn({ err: error }, "shared settings save failed"),
      );
      const state = live.updateDisplayConfig(config);
      return { config, state };
    },
  );

  app.get("/api/git/status", { preHandler: requireAuth }, async () => {
    const settings = getGitSettings();
    return {
      enabled: GIT_ENABLED,
      ...settings,
      repositories: gitStatus(),
    };
  });

  app.put(
    "/api/git/settings",
    { preHandler: [requireAuth, requirePermission("settings")] },
    async (request, reply) => {
      const parsed = gitSettingsSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid Git settings", issues: parsed.error.issues });
      }
      const settings = saveGitSettings(parsed.data);
      configureGitAutoSync();
      return { settings, repositories: gitStatus() };
    },
  );

  app.post(
    "/api/git/sync",
    { preHandler: [requireAuth, requirePermission("settings")] },
    async () => {
      await syncGitFromRemotes();
      return { ok: true, repositories: gitStatus() };
    },
  );

  app.post(
    "/api/git/export",
    { preHandler: [requireAuth, requirePermission("settings")] },
    async () => {
      await exportAllToGit();
      await pushGit();
      return { ok: true, repositories: gitStatus() };
    },
  );

  app.post(
    "/api/git/repos/:name/pull",
    { preHandler: [requireAuth, requirePermission("settings")] },
    async (request, reply) => {
      try {
        await pullGitRepo((request.params as { name: string }).name);
        return { ok: true, repositories: gitStatus() };
      } catch (error) {
        return reply.code(400).send({
          error: error instanceof Error ? error.message : "Could not pull Git repository",
        });
      }
    },
  );

  app.post(
    "/api/git/repos/:name/push",
    { preHandler: [requireAuth, requirePermission("settings")] },
    async (request, reply) => {
      try {
        await pushGitRepo((request.params as { name: string }).name);
        return { ok: true, repositories: gitStatus() };
      } catch (error) {
        return reply.code(400).send({
          error: error instanceof Error ? error.message : "Could not push Git repository",
        });
      }
    },
  );

  app.get(
    "/api/git/conflicts",
    { preHandler: [requireAuth, requirePermission("settings")] },
    async () => ({ conflicts: gitConflicts() }),
  );

  app.post(
    "/api/git/conflicts/:id/resolve",
    { preHandler: [requireAuth, requirePermission("settings")] },
    async (request, reply) => {
      const body = (request.body ?? {}) as Record<string, unknown>;
      const action = body.action;
      if (
        action !== "pull" &&
        action !== "retry" &&
        action !== "discard-local" &&
        action !== "conflict-copy" &&
        action !== "take-remote"
      ) {
        return reply.code(400).send({ error: "Invalid conflict resolution action" });
      }
      if (action === "discard-local" && body.confirm !== true) {
        return reply.code(400).send({ error: "Discarding local commits requires confirmation" });
      }
      const id = (request.params as { id: string }).id;
      const conflict = gitConflicts().find((entry) => entry.id === id);
      if (!conflict) {
        return reply.code(404).send({ error: "Git conflict not found" });
      }
      try {
        await resolveGitConflict(conflict.repository, action);
        return { ok: true, repositories: gitStatus() };
      } catch (error) {
        return reply.code(400).send({
          error: error instanceof Error ? error.message : "Could not resolve Git conflict",
        });
      }
    },
  );

  app.post(
    "/api/git/repos/:name/resolve",
    { preHandler: [requireAuth, requirePermission("settings")] },
    async (request, reply) => {
      const body = (request.body ?? {}) as Record<string, unknown>;
      const action = body.action;
      if (
        action !== "pull" &&
        action !== "retry" &&
        action !== "discard-local" &&
        action !== "conflict-copy" &&
        action !== "take-remote"
      ) {
        return reply.code(400).send({ error: "Invalid conflict resolution action" });
      }
      if (action === "discard-local" && body.confirm !== true) {
        return reply.code(400).send({ error: "Discarding local commits requires confirmation" });
      }
      try {
        await resolveGitConflict(
          (request.params as { name: string }).name,
          action,
        );
        return { ok: true, repositories: gitStatus() };
      } catch (error) {
        return reply.code(400).send({
          error: error instanceof Error ? error.message : "Could not resolve Git conflict",
        });
      }
    },
  );

  app.setNotFoundHandler(async (request, reply) => {
    if (
      request.url.startsWith("/api/") ||
      request.url.startsWith("/socket.io") ||
      request.url === "/display" ||
      request.url.startsWith("/display/") ||
      request.url.startsWith("/display-assets") ||
      request.url.startsWith("/fonts/")
    ) {
      return reply.code(404).send({ error: "Not found" });
    }
    return sendHtmlFile(reply, path.join(CONTROL_DIST, "index.html"));
  });

  const io = new Server(app.server, {
    path: "/socket.io",
    cors: { origin: false, credentials: true },
  });

  io.use((socket, next) => {
    if (
      !originAllowed(
        socket.handshake.headers.origin,
        socket.handshake.headers,
        SSL_ENABLED ? "https" : "http",
      )
    ) {
      return next(new Error("unauthorized"));
    }
    const cookies = parseCookies(socket.handshake.headers.cookie);
    const user = userForToken(cookies[COOKIE_NAME]);
    if (!user) return next(new Error("unauthorized"));
    socket.data.user = user;
    return next();
  });

  io.on("connection", (socket) => {
    socket.join("control");
    socket.emit("live:snapshot", live.getState());

    const user = socket.data.user as PublicUser;
    socket.on("live:command", (payload: unknown) => {
      if (!hasPermission(user, "live")) return;
      const parsed = liveCommandSchema.safeParse(payload);
      if (parsed.success) {
        logActivity({
          user,
          action: "live_command",
          module: "live",
          detail: JSON.stringify(parsed.data).slice(0, 2000),
        });
        const state = live.getState();
        if (
          state.obsForward &&
          isObsEnabled() &&
          parsed.data.type === "page" &&
          parsed.data.delta !== 0
        ) {
          const direction = parsed.data.delta > 0 ? 1 : -1;
          const times = Math.min(50, Math.abs(parsed.data.delta));
          void (async () => {
            for (let index = 0; index < times; index += 1) {
              await sendObsPage(direction);
            }
          })().catch((error) => {
            app.log.warn({ err: error }, "OBS page forward failed");
          });
          return;
        }
        live.command(parsed.data);
      }
    });
    socket.on("live:quickText", (payload: unknown) => {
      if (!hasPermission(user, "live")) return;
      const parsed = quickTextSchema.safeParse(payload);
      if (parsed.success) {
        logActivity({
          user,
          action: "live_quick_text",
          module: "live",
          detail: parsed.data.text.slice(0, 500),
        });
        if (parsed.data.replace) live.quickTextNow(parsed.data.text);
        else live.quickText(parsed.data.text);
      }
    });
  });

  live.attach(io);
  const outputIo = createOutputSocket(app);

  app.get("/api/live/state", { preHandler: requireAuth }, async () => ({ state: live.getState() }));

  if (options.initializeStorage !== false) await initializeGitStorage();

  return { app, io, outputIo };
}
