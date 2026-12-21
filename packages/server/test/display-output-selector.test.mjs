import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_DISPLAY_OUTPUTS } from "@sm/shared";
import { outputSelectorDocument } from "../dist/display-output-selector.js";

function entries() {
  return DEFAULT_DISPLAY_OUTPUTS.map((output) => ({ ...output, scope: "shared" }));
}

test("lists enabled outputs by Outputs menu title and carries the token", () => {
  const html = outputSelectorDocument(entries(), "secret-token");
  assert.match(html, />Stage monitor</);
  assert.match(html, />Chord charts</);
  assert.match(html, />Lower-third lyrics</);
  assert.match(html, />Choose a display type</);
  assert.doesNotMatch(html, />Choose an output</);
  assert.doesNotMatch(html, />Stage</);
  assert.match(html, /href="\/display\/stage\?token=secret-token"/);
  assert.match(html, /href="\/display\/chords\?token=secret-token"/);
});

test("skips empty titles and disabled outputs, and escapes menu titles", () => {
  const outputs = entries();
  const lower = outputs.find((output) => output.id === "lowerthird");
  assert.ok(lower);
  lower.friendlyName = "";
  lower.label = 'Main "overlay" <screen>';
  const stage = outputs.find((output) => output.id === "stage");
  assert.ok(stage);
  stage.enabled = false;
  const chords = outputs.find((output) => output.id === "chords");
  assert.ok(chords);
  chords.showIn.outputsMenu = false;
  const full = outputs.find((output) => output.id === "full");
  assert.ok(full);
  full.friendlyName = 'Main "screen" <big>';
  const html = outputSelectorDocument(outputs);
  assert.match(html, /Main &quot;screen&quot; &lt;big&gt;/);
  assert.doesNotMatch(html, /Stage monitor/);
  assert.doesNotMatch(html, /Chord charts/);
  assert.doesNotMatch(html, /Main &quot;overlay&quot;/);
  assert.doesNotMatch(html, /token=/);
});

test("shows an empty state when no outputs are enabled", () => {
  const html = outputSelectorDocument(
    entries().map((output) => ({ ...output, enabled: false })),
  );
  assert.match(html, /No enabled display types are configured/);
  assert.doesNotMatch(html, /class="output-button"/);
});

test("uses the branding navigation background and logo", () => {
  const html = outputSelectorDocument(
    entries(),
    null,
    "#123456",
    "/branding/logo?v=1",
  );
  assert.match(html, /background: #123456/);
  assert.match(html, /<img class="chooser-logo" src="\/display\/branding\/logo\?v=1"/);
  assert.doesNotMatch(html, /src="\/branding\/logo/);
  const withToken = outputSelectorDocument(
    entries(),
    "secret-token",
    "#123456",
    "/branding/logo?v=1",
  );
  assert.match(
    withToken,
    /<img class="chooser-logo" src="\/display\/branding\/logo\?v=1&amp;token=secret-token"/,
  );
  const fallback = outputSelectorDocument(entries());
  assert.match(fallback, /<img class="chooser-logo" src="\/display\/icon.svg"/);
});
