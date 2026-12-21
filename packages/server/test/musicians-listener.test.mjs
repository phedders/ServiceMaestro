import test from "node:test";
import assert from "node:assert/strict";
import { musiciansPathDecision } from "../dist/musicians-paths.js";
import { originAllowed } from "../dist/security.js";

test("musicians listener serves only the musicians view and its required resources", () => {
  assert.deepEqual(musiciansPathDecision("/"), { action: "redirect", location: "/musicians" });
  assert.deepEqual(musiciansPathDecision("/login"), {
    action: "redirect",
    location: "/musicians",
  });
  for (const allowed of [
    "/musicians",
    "/musicians/",
    "/assets/index.js",
    "/api/health",
    "/api/songs",
    "/display/full",
    "/branding/logo",
    "/icon.svg",
  ]) {
    assert.deepEqual(musiciansPathDecision(allowed), { action: "allow" }, allowed);
  }
  for (const blocked of ["/settings", "/outputs", "/songs", "/mqtt"]) {
    assert.deepEqual(musiciansPathDecision(blocked), { action: "reject" }, blocked);
  }
});

test("same-origin browser requests pass the origin check behind a proxy", () => {
  const proxiedHeaders = {
    host: "127.0.0.1:8082",
    "sec-fetch-site": "same-origin",
  };
  assert.equal(
    originAllowed("https://musicians.example.org", proxiedHeaders, "http"),
    true,
  );
  assert.equal(
    originAllowed("https://musicians.example.org", { host: "127.0.0.1:8082" }, "http"),
    false,
  );
  assert.equal(
    originAllowed(
      "https://evil.example",
      { host: "musicians.example.org", "sec-fetch-site": "cross-site" },
      "https",
    ),
    false,
  );
});
