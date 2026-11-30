import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_DISPLAY_OUTPUTS } from "@sm/shared";
import { outputSelectorDocument } from "../dist/display-output-selector.js";

function entries() {
  return DEFAULT_DISPLAY_OUTPUTS.map((output) => ({ ...output, scope: "shared" }));
}

test("lists enabled outputs by friendly name and carries the token", () => {
  const html = outputSelectorDocument(entries(), "secret-token");
  assert.match(html, />Stage monitor</);
  assert.match(html, />Chord charts</);
  assert.match(html, />Lower-third lyrics</);
  assert.doesNotMatch(html, />Stage</);
  assert.match(html, /value="\/display\/stage\?token=secret-token"/);
  assert.match(html, /value="\/display\/chords\?token=secret-token"/);
});

test("falls back to the label, skips disabled outputs and escapes names", () => {
  const outputs = entries();
  const lower = outputs.find((output) => output.id === "lowerthird");
  assert.ok(lower);
  lower.friendlyName = "";
  lower.label = 'Main "overlay" <screen>';
  const stage = outputs.find((output) => output.id === "stage");
  assert.ok(stage);
  stage.enabled = false;
  const html = outputSelectorDocument(outputs);
  assert.match(html, /Main &quot;overlay&quot; &lt;screen&gt;/);
  assert.doesNotMatch(html, /Stage monitor/);
  assert.doesNotMatch(html, /token=/);
});

test("shows an empty state when no outputs are enabled", () => {
  const html = outputSelectorDocument(
    entries().map((output) => ({ ...output, enabled: false })),
  );
  assert.match(html, /No enabled outputs are configured/);
  assert.doesNotMatch(html, /<select id="sm-output-select"/);
});
