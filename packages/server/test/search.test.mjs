import test from "node:test";
import assert from "node:assert/strict";
import { normalizeSearchText } from "@sm/shared";

test("normalizes accents and case for search", () => {
  assert.equal(normalizeSearchText("Café"), "cafe");
  assert.equal(normalizeSearchText("  CRÈME Brûlée  "), "creme brulee");
  assert.equal(normalizeSearchText("São Paulo"), "sao paulo");
  assert.ok(normalizeSearchText("Café").includes(normalizeSearchText("cafe")));
});
