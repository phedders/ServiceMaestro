import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("proxies Chromecast discovery and control to the streamer", async () => {
  const requests = [];
  const server = http.createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      requests.push({
        method: request.method,
        url: request.url,
        token: request.headers["x-streamer-token"],
        body: body ? JSON.parse(body) : null,
      });
      response.setHeader("content-type", "application/json");
      if (request.url === "/v1/cast/devices") {
        response.end(
          JSON.stringify({
            devices: [
              { id: "abc", name: "Lounge TV", host: "192.168.1.40", port: 8009 },
            ],
          }),
        );
        return;
      }
      if (request.url === "/v1/cast/start") {
        response.end(
          JSON.stringify({
            ok: true,
            cast: {
              outputId: "full",
              host: "192.168.1.40:8009",
              state: "starting",
              audio: true,
              frames: 0,
            },
          }),
        );
        return;
      }
      response.end(JSON.stringify({ ok: true }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const previousUrl = process.env.SM_STREAMER_URL;
  const previousToken = process.env.SM_STREAMER_TOKEN;
  process.env.SM_STREAMER_URL = `http://127.0.0.1:${address.port}`;
  process.env.SM_STREAMER_TOKEN = "secret";

  try {
    const { streamerCastDevices, streamerCastStart, streamerCastStop } =
      await import(`${moduleBase}streamer.js?cast-test`);
    const devices = await streamerCastDevices();
    const started = await streamerCastStart({
      outputId: "full",
      host: "192.168.1.40",
      audio: true,
      resolution: "1920x1080",
      fps: 30,
    });
    const stopped = await streamerCastStop({
      outputId: "full",
      host: "192.168.1.40:8009",
    });

    assert.equal(devices.devices[0].name, "Lounge TV");
    assert.equal(started.ok, true);
    assert.equal(started.cast.host, "192.168.1.40:8009");
    assert.equal(stopped.ok, true);
    assert.deepEqual(
      requests.map((entry) => entry.url),
      ["/v1/cast/devices", "/v1/cast/start", "/v1/cast/stop"],
    );
    assert.ok(requests.every((entry) => entry.token === "secret"));
    assert.equal(requests[1].body.audio, true);
    assert.equal(requests[2].body.host, "192.168.1.40:8009");
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (previousUrl === undefined) delete process.env.SM_STREAMER_URL;
    else process.env.SM_STREAMER_URL = previousUrl;
    if (previousToken === undefined) delete process.env.SM_STREAMER_TOKEN;
    else process.env.SM_STREAMER_TOKEN = previousToken;
  }
});
