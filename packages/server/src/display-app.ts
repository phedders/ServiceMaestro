import fs from "node:fs";
import path from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import fastifyStatic from "@fastify/static";
import { Server } from "socket.io";
import {
  CONTROL_DIST,
  COOKIE_NAME,
  DISPLAY_DIR,
  DISPLAY_REQUIRE_TOKEN,
  FONTS_DIR,
  LOG_LEVEL,
  OUTPUT_TOKEN,
  SSL_DIR,
  TRUST_PROXY,
} from "./config.js";
import { parseCookies, userForToken } from "./auth.js";
import { imageMime, resolveImage } from "./images.js";
import { resolveVideo, videoMime } from "./videos.js";
import { live } from "./live.js";
import { readPreview } from "./preview-store.js";
import { listDisplayOutputs, resolveDisplayOutput } from "./display-outputs.js";
import { getAsset } from "./assets.js";
import { outputSelectorDocument } from "./display-output-selector.js";
import { brandingLogo, getBranding } from "./branding.js";
import { installSecurityHeaders } from "./security.js";
import { registerRequestDiagnostics } from "./diagnostics.js";
import type { DisplayOutputEntry, DisplayOutputTemplate, LiveState } from "@sm/shared";

export const OUTPUT_SOCKET_PATH = "/display/socket.ro.io";

const OUTPUT_HTML_FILES: Record<DisplayOutputTemplate, string> = {
  main: "main.html",
  two_thirds: "two-thirds.html",
  full: "full.html",
  stage: "stage.html",
  chords: "chords.html",
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function displayAssetVersion(): string {
  return Math.max(
    fs.statSync(path.join(DISPLAY_DIR, "display.js")).mtimeMs,
    fs.statSync(path.join(DISPLAY_DIR, "display.css")).mtimeMs,
    fs.statSync(path.join(DISPLAY_DIR, "preview-bootstrap.js")).mtimeMs,
  ).toString(36);
}

function outputShell(output: DisplayOutputEntry): string {
  const version = displayAssetVersion();
  let html = fs
    .readFileSync(path.join(DISPLAY_DIR, OUTPUT_HTML_FILES[output.template]), "utf8")
    .replaceAll("/display/assets/display.js", `/display/assets/display.js?v=${version}`)
    .replaceAll("/display/assets/display.css", `/display/assets/display.css?v=${version}`);
  html = html.replace(
    /<title>[\s\S]*?<\/title>/i,
    `<title>Service Maestro — ${escapeHtml(output.label)}</title>`,
  );
  return html.replace(/<body\b([^>]*)>/i, (_match, attributes: string) => {
    const cleaned = attributes
      .replace(/\sdata-target="[^"]*"/i, "")
      .replace(/\sdata-output="[^"]*"/i, "");
    return `<body${cleaned} data-target="${output.template}" data-output="${escapeHtml(output.id)}">`;
  });
}

function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/**
 * Render a static display page that shows one live-state snapshot without a
 * socket connection. Used by the song editor's fullscreen preview.
 */
export function displayPreviewDocument(state: LiveState, outputId = "full"): string {
  const output =
    resolveDisplayOutput(outputId) ??
    listDisplayOutputs().find((entry) => entry.enabled && entry.template === "full") ??
    listDisplayOutputs().find((entry) => entry.enabled);
  if (!output) throw new Error("No display output is available for preview");

  const stub = `<script type="application/json" id="sm-preview-state">${scriptJson(
    state,
  )}</script><script src="/display/assets/preview-bootstrap.js?v=${displayAssetVersion()}"></script>`;

  let html = outputShell(output);
  const socketScript = '<script src="/display/socket.ro.io/socket.io.js"></script>';
  if (html.includes(socketScript)) {
    html = html.replace(socketScript, stub);
  } else {
    html = html.replace(
      /<script src="\/display\/assets\/display\.js[^"]*"><\/script>/,
      (match) => `${stub}${match}`,
    );
  }
  return html;
}

export async function registerDisplayRoutes(
  app: FastifyInstance,
  options: { allowSessionImages?: boolean; requireToken?: boolean } = {},
): Promise<void> {
  const requireToken = options.requireToken !== false;
  await app.register(fastifyStatic, {
    root: DISPLAY_DIR,
    prefix: "/display/assets/",
    decorateReply: false,
    cacheControl: false,
    setHeaders(response) {
      // Revalidate display JS/CSS after deployments instead of relying on
      // browser heuristic caching, which otherwise keeps old transition code.
      response.header("cache-control", "no-cache");
    },
  });

  await app.register(fastifyStatic, {
    root: FONTS_DIR,
    prefix: "/display/fonts/",
    decorateReply: false,
    cacheControl: true,
    maxAge: "1d",
  });

  app.get("/display/icon.svg", async (_request, reply) => {
    const file = path.join(CONTROL_DIST, "icon.svg");
    if (!fs.existsSync(file)) return reply.code(204).send();
    return reply
      .type("image/svg+xml")
      .header("cache-control", "public, max-age=86400")
      .send(fs.readFileSync(file));
  });

  app.get("/display/favicon.ico", async (_request, reply) =>
    reply.redirect("/display/icon.svg"),
  );

  app.get("/display/ca.crt", async (_request, reply) => {
    const file = path.join(SSL_DIR, "ca.crt");
    if (!fs.existsSync(file)) {
      return reply.code(404).send({ error: "Local CA certificate not available" });
    }
    return reply
      .type("application/x-x509-ca-cert")
      .header("content-disposition", 'attachment; filename="service-maestro-ca.crt"')
      .header("cache-control", "public, max-age=86400")
      .send(fs.readFileSync(file));
  });

  app.get("/display/branding/logo", async (request, reply) => {
    const query = request.query as { token?: string };
    const cookies = parseCookies(request.headers.cookie);
    const user = options.allowSessionImages ? userForToken(cookies[COOKIE_NAME]) : null;
    if (!user && requireToken && query.token !== OUTPUT_TOKEN) {
      return reply.code(401).send({ error: "Unauthorized" });
    }
    const logo = brandingLogo();
    if (!logo) return reply.code(404).send({ error: "Logo not found" });
    return reply
      .type(logo.mime)
      .header("cache-control", "no-cache")
      .send(fs.readFileSync(logo.path));
  });

  app.get("/display/images/file", async (request, reply) => {
    const query = request.query as { path?: string; token?: string };
    const cookies = parseCookies(request.headers.cookie);
    const user = options.allowSessionImages ? userForToken(cookies[COOKIE_NAME]) : null;
    if (!user && requireToken && query.token !== OUTPUT_TOKEN) {
      return reply.code(401).send({ error: "Unauthorized" });
    }
    const absolute = query.path ? resolveImage(query.path) : null;
    if (!absolute || !fs.existsSync(absolute)) {
      return reply.code(404).send({ error: "Image not found" });
    }
    const mime = imageMime(query.path!);
    reply.type(mime).header("cache-control", "private, max-age=300");
    if (mime === "image/svg+xml") {
      reply.header("content-security-policy", "sandbox");
      reply.header(
        "content-disposition",
        `attachment; filename="${path.basename(absolute).replace(/["\\]/g, "_")}"`,
      );
    }
    return reply.send(fs.createReadStream(absolute));
  });

  app.get("/display/videos/file", async (request, reply) => {
    const query = request.query as { path?: string; token?: string };
    const cookies = parseCookies(request.headers.cookie);
    const user = options.allowSessionImages ? userForToken(cookies[COOKIE_NAME]) : null;
    if (!user && requireToken && query.token !== OUTPUT_TOKEN) {
      return reply.code(401).send({ error: "Unauthorized" });
    }
    const absolute = query.path ? resolveVideo(query.path) : null;
    if (!absolute || !fs.existsSync(absolute)) {
      return reply
        .code(404)
        .header("cache-control", "no-store")
        .send({ error: "Video not found" });
    }
    const stat = fs.statSync(absolute);
    const mime = videoMime(query.path!);
    const range = request.headers.range;
    reply
      .type(mime)
      .header("accept-ranges", "bytes")
      .header("cache-control", "no-store");
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match) return reply.code(416).send({ error: "Invalid range" });
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= stat.size) {
        return reply
          .code(416)
          .header("content-range", `bytes */${stat.size}`)
          .send({ error: "Range not satisfiable" });
      }
      return reply
        .code(206)
        .header("content-range", `bytes ${start}-${end}/${stat.size}`)
        .header("content-length", String(end - start + 1))
        .send(fs.createReadStream(absolute, { start, end }));
    }
    return reply
      .header("content-length", String(stat.size))
      .send(fs.createReadStream(absolute));
  });

  app.get("/display/song-files/:id", async (request, reply) => {
    const id = (request.params as { id: string }).id;
    const query = request.query as { token?: string };
    const cookies = parseCookies(request.headers.cookie);
    const user = options.allowSessionImages ? userForToken(cookies[COOKIE_NAME]) : null;
    if (!user && requireToken && query.token !== OUTPUT_TOKEN) {
      return reply.code(401).send({ error: "Unauthorized" });
    }
    const found = getAsset(id);
    if (!found || !fs.existsSync(found.absolutePath)) {
      return reply.code(404).send({ error: "Song file not found" });
    }
    const filename = `${found.asset.title.replace(/[^\w .-]/g, "_")}.${found.asset.format}`;
    return reply
      .type(found.asset.mime)
      .header("content-length", found.asset.bytes)
      .header("content-disposition", `inline; filename="${filename}"`)
      .header("cache-control", "private, max-age=300")
      .send(fs.createReadStream(found.absolutePath));
  });

  app.get("/display/song-preview/:token", async (request, reply) => {
    const token = (request.params as { token: string }).token;
    const html = readPreview(token);
    if (!html) return reply.code(404).send({ error: "Preview expired" });
    return reply.type("text/html; charset=utf-8").header("cache-control", "no-store").send(html);
  });

  app.get("/display/outputs", async (request, reply) => {
    const token = (request.query as { token?: string }).token ?? null;
    const branding = getBranding();
    return reply
      .type("text/html; charset=utf-8")
      .header("cache-control", "no-store")
      .send(
        outputSelectorDocument(
          listDisplayOutputs(),
          token,
          branding.navBackground,
          branding.logoUrl,
        ),
      );
  });

  app.get("/display/outputs/", async (request, reply) => {
    const token = (request.query as { token?: string }).token ?? null;
    const branding = getBranding();
    return reply
      .type("text/html; charset=utf-8")
      .header("cache-control", "no-store")
      .send(
        outputSelectorDocument(
          listDisplayOutputs(),
          token,
          branding.navBackground,
          branding.logoUrl,
        ),
      );
  });

  app.get("/display/:page", async (request, reply) => {
    const page = (request.params as { page: string }).page;
    const output = resolveDisplayOutput(page);
    if (!output) return reply.code(404).send({ error: "Unknown display" });
    return reply
      .type("text/html; charset=utf-8")
      .header("cache-control", "no-store")
      .send(outputShell(output));
  });
}

export function createOutputSocket(
  app: FastifyInstance,
  options: { requireToken?: boolean } = {},
): Server {
  const requireToken = options.requireToken !== false;
  const io = new Server(app.server, {
    path: OUTPUT_SOCKET_PATH,
    cors: { origin: false, credentials: false },
  });

  io.use((socket, next) => {
    if (!requireToken) {
      socket.data.kind = "output";
      return next();
    }
    const auth = socket.handshake.auth as { outputToken?: string } | undefined;
    const query = socket.handshake.query as { token?: string } | undefined;
    const supplied = auth?.outputToken ?? query?.token;
    if (supplied && supplied === OUTPUT_TOKEN) {
      socket.data.kind = "output";
      return next();
    }
    return next(new Error("unauthorized"));
  });

  io.on("connection", (socket) => {
    socket.join("outputs");
    socket.emit("live:snapshot", live.getState());
    socket.on("video:status", (payload: unknown) => {
      live.reportVideoStatus(payload);
    });
    socket.on("backing:status", (payload: unknown) => {
      live.reportBackingStatus(payload);
    });
    socket.on("backing:ended", (payload: unknown) => {
      live.reportBackingTrackEnded(payload);
    });
  });

  live.attach(io);
  return io;
}

export async function buildDisplayApp(): Promise<{ app: FastifyInstance; io: Server }> {
  const app = Fastify({ logger: { level: LOG_LEVEL }, trustProxy: TRUST_PROXY });
  registerRequestDiagnostics(app, "display");
  installSecurityHeaders(app, true);
  await registerDisplayRoutes(app, { requireToken: DISPLAY_REQUIRE_TOKEN });

  app.get("/", async (_request, reply) => reply.redirect("/display/outputs"));

  app.setNotFoundHandler(async (_request, reply) =>
    reply.code(404).send({ error: "Not found" }),
  );

  const io = createOutputSocket(app, { requireToken: DISPLAY_REQUIRE_TOKEN });
  return { app, io };
}
