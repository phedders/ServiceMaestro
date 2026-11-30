import test from "node:test";
import assert from "node:assert/strict";
import {
  isRepeatCountInstruction,
  italicizeRepeatInstructions,
  removeSongInstructions,
  songInstructionAnalysis,
} from "@sm/shared";

const LYRICS = `[in]
 [Am] [F] [C] [Dm7]

[v1]
To Him be the [Am]glory

[v2]
To Him be the [Am]glory again

[c1a]
Oh [C]look and see
And now we're free (Last time to Chorus 1b)
We sing (Oh oh)

[tr]
 [Am] [F]

[v3]
To Him be the [Am]glory, He's coming

[c1b]
Oh [C]look and see our God (Last time to Outro)

[b]
[Am]Glory, glory
(1st Ending) [Am]Glory, glory (To Bridge)
(2nd Ending) [Am]Glory, glory (To Chorus 1a)

[out]
 [Am] [F] [C]`;

test("finds SongSelect instructions and suggests a last-time verse order", () => {
  const analysis = songInstructionAnalysis(LYRICS);

  assert.equal(analysis.instructions.length, 6);
  assert.deepEqual(analysis.instructions[0], {
    text: "(Last time to Chorus 1b)",
    inner: "Last time to Chorus 1b",
    line: 12,
    section: "c1a",
    target: "c1b",
    kind: "last-time",
  });
  assert.equal(
    analysis.suggestedVerseOrder,
    "in; v1; c1a; v2; c1a; v3; c1a; c1b; tr; b; out",
  );
  assert.match(analysis.suggestedOrderReason ?? "", /repeat c1a after each verse/);
});

test("removes instructions but keeps ordinary lyric parentheses", () => {
  const result = removeSongInstructions(LYRICS);

  assert.equal(result.removed.length, 6);
  assert.equal(result.lyrics.includes("Last time"), false);
  assert.equal(result.lyrics.includes("1st Ending"), false);
  assert.equal(result.lyrics.includes("To Chorus"), false);
  assert.equal(result.lyrics.includes("(Oh oh)"), true);
  assert.match(result.lyrics, /And now we're free\nWe sing \(Oh oh\)/);
});

test("keeps repeat and count instructions as italic notes", () => {
  const lyrics = `[v1]
First line (repeat)
Second line (x2)
Third line (x3)
Fourth line (x4)
Fifth line (Last time to Chorus 1b)`;

  const analysis = songInstructionAnalysis(lyrics);
  const repeatInstructions = analysis.instructions.filter(isRepeatCountInstruction);
  assert.equal(repeatInstructions.length, 4);
  assert.equal(repeatInstructions[0].kind, "repeat");
  assert.equal(repeatInstructions[1].kind, "count");

  const result = italicizeRepeatInstructions(lyrics);
  assert.equal(result.italicized.length, 4);
  assert.match(result.lyrics, /\*\(repeat\)\*/);
  assert.match(result.lyrics, /\*\(x2\)\*/);
  assert.match(result.lyrics, /\*\(x4\)\*/);
  assert.match(result.lyrics, /\(Last time to Chorus 1b\)/);
  assert.doesNotMatch(result.lyrics, /\*\(Last time/);

  const again = italicizeRepeatInstructions(result.lyrics);
  assert.equal(again.lyrics, result.lyrics);

  const remaining = songInstructionAnalysis(result.lyrics);
  assert.equal(remaining.instructions.length, 1);
  assert.equal(remaining.instructions[0].kind, "last-time");

  const removed = removeSongInstructions(result.lyrics);
  assert.match(removed.lyrics, /\*\(repeat\)\*/);
  assert.match(removed.lyrics, /\*\(x2\)\*/);
  assert.doesNotMatch(removed.lyrics, /Last time/);
  assert.doesNotMatch(removed.lyrics, /\*\*/);
});

test("ignores instructions already wrapped in markup", () => {
  const marked = `[v1]
*(repeat)*
_(x2)_
**(x3)**
~~(x4)~~
\`(x5)\`
<em>(x6)</em>`;

  assert.equal(songInstructionAnalysis(marked).instructions.length, 0);
  const removed = removeSongInstructions(marked);
  assert.equal(removed.lyrics, marked);
  const italicized = italicizeRepeatInstructions(marked);
  assert.equal(italicized.lyrics, marked);
  assert.equal(italicized.italicized.length, 0);
});
