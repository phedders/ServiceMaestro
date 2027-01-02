import os from "node:os";
import { monitorEventLoopDelay, type IntervalHistogram } from "node:perf_hooks";
import type { FastifyInstance, FastifyRequest } from "fastify";

interface ActiveRequest {
  id: string;
  label: string;
  method: string;
  path: string;
  startedAt: number;
}

interface SlowRequest {
  id: string;
  label: string;
  method: string;
  path: string;
  statusCode: number;
  durationMs: number;
  at: string;
}

function envMs(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

const eventLoopWarnMs = envMs("SM_EVENT_LOOP_WARN_MS", 500);
const slowRequestWarnMs = envMs("SM_SLOW_REQUEST_WARN_MS", 2_000);
const startedAt = Date.now();
const activeRequests = new Map<FastifyRequest, ActiveRequest>();
const slowRequests: SlowRequest[] = [];

let histogram: IntervalHistogram | null = null;
let monitorTimer: ReturnType<typeof setInterval> | null = null;
let totalRequests = 0;
let peakActiveRequests = 0;
let maxObservedLagMs = 0;
let lastEventLoop = {
  meanMs: 0,
  maxMs: 0,
  p99Ms: 0,
  at: new Date().toISOString(),
};

function round(value: number): number {
  return Number.isFinite(value) ? Math.round(value * 10) / 10 : 0;
}

function pathOnly(url: string): string {
  return (url.split("?")[0] || url).slice(0, 300);
}

function memorySnapshot() {
  const memory = process.memoryUsage();
  return {
    rssMb: round(memory.rss / 1024 / 1024),
    heapUsedMb: round(memory.heapUsed / 1024 / 1024),
    heapTotalMb: round(memory.heapTotal / 1024 / 1024),
    externalMb: round(memory.external / 1024 / 1024),
  };
}

function activeResourceCounts(): Record<string, number> {
  try {
    const resources = process.getActiveResourcesInfo();
    const counts: Record<string, number> = {};
    for (const resource of resources) {
      counts[resource] = (counts[resource] ?? 0) + 1;
    }
    return counts;
  } catch {
    return {};
  }
}

function activeRequestList() {
  const now = Date.now();
  return [...activeRequests.values()]
    .map((entry) => ({
      ...entry,
      ageMs: Math.max(0, now - entry.startedAt),
    }))
    .sort((a, b) => b.ageMs - a.ageMs)
    .slice(0, 20);
}

export function registerRequestDiagnostics(
  app: FastifyInstance,
  label = "control",
): void {
  app.addHook("onRequest", async (request) => {
    const entry: ActiveRequest = {
      id: request.id,
      label,
      method: request.method,
      path: pathOnly(request.url),
      startedAt: Date.now(),
    };
    activeRequests.set(request, entry);
    totalRequests += 1;
    peakActiveRequests = Math.max(peakActiveRequests, activeRequests.size);
  });

  app.addHook("onResponse", async (request, reply) => {
    const entry = activeRequests.get(request);
    activeRequests.delete(request);
    if (!entry) return;
    const durationMs = Math.max(0, Date.now() - entry.startedAt);
    if (durationMs < slowRequestWarnMs) return;
    const slow: SlowRequest = {
      id: entry.id,
      label: entry.label,
      method: entry.method,
      path: entry.path,
      statusCode: reply.statusCode,
      durationMs,
      at: new Date().toISOString(),
    };
    slowRequests.push(slow);
    if (slowRequests.length > 50) slowRequests.shift();
    app.log.warn(
      {
        requestId: entry.id,
        method: entry.method,
        path: entry.path,
        statusCode: reply.statusCode,
        durationMs,
        activeRequests: activeRequests.size,
      },
      "Slow request detected",
    );
  });
}

export function startDiagnostics(logger: {
  warn: (details: Record<string, unknown>, message?: string) => void;
}): () => void {
  if (histogram) return () => undefined;
  histogram = monitorEventLoopDelay({ resolution: 20 });
  histogram.enable();
  monitorTimer = setInterval(() => {
    if (!histogram) return;
    const meanMs = histogram.mean / 1e6;
    const maxMs = histogram.max / 1e6;
    const p99Ms = histogram.percentile(99) / 1e6;
    histogram.reset();
    const now = new Date().toISOString();
    lastEventLoop = {
      meanMs: round(meanMs),
      maxMs: round(maxMs),
      p99Ms: round(p99Ms),
      at: now,
    };
    if (Number.isFinite(maxMs) && maxMs > maxObservedLagMs) {
      maxObservedLagMs = maxMs;
    }
    if (Number.isFinite(maxMs) && maxMs >= eventLoopWarnMs) {
      logger.warn(
        {
          eventLoopLagMs: round(maxMs),
          eventLoopMeanLagMs: round(meanMs),
          eventLoopP99LagMs: round(p99Ms),
          memory: memorySnapshot(),
          activeRequests: activeRequestList(),
          activeResources: activeResourceCounts(),
        },
        "Event loop lag detected",
      );
    }
  }, 5_000);
  monitorTimer.unref?.();
  return () => {
    if (monitorTimer) clearInterval(monitorTimer);
    monitorTimer = null;
    histogram?.disable();
    histogram = null;
  };
}

export function diagnosticsSnapshot() {
  return {
    generatedAt: new Date().toISOString(),
    pid: process.pid,
    hostname: os.hostname(),
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    startedAt: new Date(startedAt).toISOString(),
    uptimeSeconds: Math.round(process.uptime()),
    memory: memorySnapshot(),
    cpu: process.cpuUsage(),
    eventLoop: {
      monitoring: Boolean(histogram),
      lastInterval: lastEventLoop,
      maxObservedLagMs: round(maxObservedLagMs),
      warnThresholdMs: eventLoopWarnMs,
    },
    requests: {
      total: totalRequests,
      activeCount: activeRequests.size,
      peakActive: peakActiveRequests,
      slowThresholdMs: slowRequestWarnMs,
      active: activeRequestList(),
      recentSlow: slowRequests.slice(-20),
    },
    activeResources: activeResourceCounts(),
  };
}

export function healthSnapshot() {
  return {
    ok: true,
    name: "service-maestro",
    uptimeSeconds: Math.round(process.uptime()),
    eventLoopLagMs: lastEventLoop.maxMs,
    activeRequests: activeRequests.size,
  };
}
