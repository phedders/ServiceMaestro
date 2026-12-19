import test from "node:test";
import assert from "node:assert/strict";
import { musiciansPathDecision } from "../dist/musicians-paths.js";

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
    "/icon.svg",
  ]) {
    assert.deepEqual(musiciansPathDecision(allowed), { action: "allow" }, allowed);
  }
  for (const blocked of ["/settings", "/outputs", "/songs", "/mqtt"]) {
    assert.deepEqual(musiciansPathDecision(blocked), { action: "reject" }, blocked);
  }
});
