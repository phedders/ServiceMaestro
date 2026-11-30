import test from "node:test";
import assert from "node:assert/strict";
import { httpsRedirectResponse } from "../dist/https-redirect.js";

test("creates an HTTPS redirect for a plain HTTP request", () => {
  assert.equal(
    httpsRedirectResponse(
      "GET /foo?x=1 HTTP/1.1\r\nHost: brix.foo:8899\r\nConnection: close\r\n\r\n",
    ),
    [
      "HTTP/1.1 308 Permanent Redirect",
      "Location: https://brix.foo:8899/foo?x=1",
      "Connection: close",
      "Content-Length: 0",
      "",
      "",
    ].join("\r\n"),
  );
  assert.equal(
    httpsRedirectResponse(
      "POST /api/live/command HTTP/1.1\r\nHost: example.com\r\nContent-Length: 2\r\n\r\n{}",
    ),
    [
      "HTTP/1.1 308 Permanent Redirect",
      "Location: https://example.com/api/live/command",
      "Connection: close",
      "Content-Length: 0",
      "",
      "",
    ].join("\r\n"),
  );
});

test("handles absolute request targets and IPv6 hosts", () => {
  assert.match(
    httpsRedirectResponse(
      "GET http://example.com/a?b=1 HTTP/1.1\r\nHost: example.com\r\n\r\n",
    ) ?? "",
    /^HTTP\/1\.1 308 Permanent Redirect\r\nLocation: https:\/\/example\.com\/a\?b=1\r\n/,
  );
  assert.match(
    httpsRedirectResponse("GET / HTTP/1.1\r\nHost: [::1]:8899\r\n\r\n") ?? "",
    /Location: https:\/\/\[::1\]:8899\/\r\n/,
  );
});

test("rejects request heads that cannot be redirected safely", () => {
  assert.equal(httpsRedirectResponse("GET / HTTP/1.1\r\n\r\n"), null);
  assert.equal(httpsRedirectResponse("not a request\r\n\r\n"), null);
  assert.equal(
    httpsRedirectResponse("GET / HTTP/1.1\r\nHost: bad host\r\n\r\n"),
    null,
  );
});
