import test from "node:test";
import assert from "node:assert/strict";
import {
  fixLowercaseChords,
  formatVerseOrder,
  isSongChordToken,
  parseVerseOrder,
  simplifySongPageIds,
  songPageNameCandidates,
  songPageOrder,
  suggestSongPageId,
} from "@sm/shared";

test("suggests compact page IDs and shortens arbitrary page names", () => {
  assert.equal(
    simplifySongPageIds("[Verse 1]\nline\n\n[Chorus]\nline\n\n[Opening Prayer]\nline").lyrics,
    "[v1]\nline\n\n[c]\nline\n\n[op]\nline",
  );
});

test("parses semicolon orders with page names containing spaces", () => {
  assert.deepEqual(parseVerseOrder("Verse 1; Chorus; Verse 2; Chorus"), [
    "Verse 1",
    "Chorus",
    "Verse 2",
    "Chorus",
  ]);
  assert.deepEqual(parseVerseOrder("V1 C1 V2 C1"), ["v1", "c1", "v2", "c1"]);
  assert.deepEqual(parseVerseOrder("C V1 C"), ["c", "v1", "c"]);
  assert.equal(
    formatVerseOrder(["Verse 1", "Chorus", "Verse 2", "Chorus"]),
    "Verse 1; Chorus; Verse 2; Chorus",
  );
  assert.equal(formatVerseOrder([]), null);
});

test("recognises OpenLP pre-chorus page IDs such as p1", () => {
  assert.equal(suggestSongPageId("p1"), "p1");
  assert.deepEqual(songPageNameCandidates("[v1]\nline\n\n[p1]\nline\n\n[c1]\nline"), [
    "v1",
    "p1",
    "c1",
  ]);
  assert.equal(
    songPageOrder("[v1]\nline\n\n[p1]\nline\n\n[c1]\nline"),
    "v1; p1; c1",
  );
  assert.equal(simplifySongPageIds("[p1]\nline", "p1").verseOrder, "p1");
});

test("normalises uppercase compact page IDs such as V1 and V2", () => {
  assert.deepEqual(
    songPageNameCandidates("[V1]\nline\n\n[V2]\nline"),
    ["v1", "v2"],
  );
  assert.equal(songPageOrder("[V1]\nline\n\n[V2]\nline"), "v1; v2");
  assert.equal(simplifySongPageIds("[V1]\nline", "V1").verseOrder, "v1");
});

test("recognises OpenLP intro, outro and ending page IDs", () => {
  for (const page of ["i1", "o1", "e1"]) {
    assert.equal(suggestSongPageId(page), page);
  }
  assert.deepEqual(
    songPageNameCandidates("[i1]\nline\n\n[o1]\nline\n\n[e1]\nline"),
    ["i1", "o1", "e1"],
  );
  assert.equal(
    songPageOrder("[i1]\nline\n\n[o1]\nline\n\n[e1]\nline"),
    "i1; o1; e1",
  );
  assert.equal(simplifySongPageIds("[i1]\nline", "i1").verseOrder, "i1");
});

test("compacts legacy OpenLP full page labels and verse orders", () => {
  const simplified = simplifySongPageIds(
    "[Verse 1]\nfirst\n\n[Chorus 1]\nchorus\n\n[Verse 2]\nsecond",
    "V1; C1; V2; C1",
  );
  assert.equal(
    simplified.lyrics,
    "[v1]\nfirst\n\n[c1]\nchorus\n\n[v2]\nsecond",
  );
  assert.equal(simplified.verseOrder, "v1; c1; v2; c1");
});

test("uses configured shortcuts and keeps per-song IDs unique", () => {
  const simplified = simplifySongPageIds(
    "[Verse 1]\nline\n\n[Chorus]\nline",
    "V1 C",
    { "Verse 1": "vs1", Chorus: "vs1" },
  );
  assert.equal(simplified.lyrics, "[vs1]\nline\n\n[vs1_2]\nline");
  assert.equal(simplified.verseOrder, "vs1; vs1_2");
  assert.deepEqual(simplified.changes, [
    { from: "Verse 1", to: "vs1" },
    { from: "Chorus", to: "vs1_2" },
  ]);
});

test("leaves compact page IDs and plain chord markers alone", () => {
  const simplified = simplifySongPageIds("[v1]\nline\n\n[G]\nline", "v1");
  assert.equal(simplified.lyrics, "[v1]\nline\n\n[G]\nline");
  assert.equal(simplified.verseOrder, "v1");
  assert.deepEqual(simplified.changes, []);
});

test("scans distinct page names from song lyrics", () => {
  const names = songPageNameCandidates(
    "[Verse 1]\nline\n\n[Chorus]\nline\n\n[Verse 1]\nline\r\n[Opening Prayer]\nline",
  );
  assert.deepEqual(names, ["Verse 1", "Chorus", "Opening Prayer"]);
});

test("recognises compact turnaround page IDs", () => {
  const lyrics = "[tr]\n[Ab] [Db/F] [Ab/Eb] [Ab] [Db2]";
  assert.equal(simplifySongPageIds(lyrics).lyrics, lyrics);
  assert.deepEqual(songPageNameCandidates(lyrics), ["tr"]);
});

test("recognises compact intro and outro page IDs", () => {
  assert.equal(songPageOrder("[in]\n[C] [G]\n\n[out]\n[C] [G]"), "in; out");
  assert.deepEqual(
    songPageNameCandidates("[in]\n[C] [G]\n\n[out]\n[C] [G]"),
    ["in", "out"],
  );
});

test("fixes lowercase chord roots but leaves section labels alone", () => {
  const lyrics = [
    "[c1]",
    "[c]Lord O my [G]soul",
    "",
    "[c]",
    "chorus words",
    "",
    "[c] [g]",
    "",
    "[v1] [c]",
    "",
    "[am]azing [e]ternity",
    "",
    "[b]",
    "bridge words",
    "",
    "[e1]",
    "",
    "How [c2]gratitude stays",
    "",
    "[g]",
  ].join("\n");
  const fixed = fixLowercaseChords(lyrics);
  assert.equal(
    fixed.lyrics,
    [
      "[c1]",
      "[C]Lord O my [G]soul",
      "",
      "[c]",
      "chorus words",
      "",
      "[C] [G]",
      "",
      "[v1] [c]",
      "",
      "[Am]azing [E]ternity",
      "",
      "[b]",
      "bridge words",
      "",
      "[e1]",
      "",
      "How [C2]gratitude stays",
      "",
      "[G]",
    ].join("\n"),
  );
  assert.deepEqual(fixed.changes, [
    { from: "c", to: "C", count: 2 },
    { from: "g", to: "G", count: 2 },
    { from: "am", to: "Am", count: 1 },
    { from: "c2", to: "C2", count: 1 },
    { from: "e", to: "E", count: 1 },
  ]);
});

test("recognises a dot as a chord continuation marker", () => {
  assert.equal(isSongChordToken("."), true);
  assert.equal(isSongChordToken(".."), false);
});

test("fixes suffix chords on chord lines but keeps standalone numeric sections", () => {
  const lyrics = [
    "[Gmaj7] [.] [G/B] [c2] [Gmaj7] [.] [G/B] [c2]",
    "",
    "[c2]",
    "",
    "[c2] [v1]",
    "",
    "How [c2]gratitude stays",
  ].join("\n");
  const fixed = fixLowercaseChords(lyrics);
  assert.equal(
    fixed.lyrics,
    [
      "[Gmaj7] [.] [G/B] [C2] [Gmaj7] [.] [G/B] [C2]",
      "",
      "[c2]",
      "",
      "[c2] [v1]",
      "",
      "How [C2]gratitude stays",
    ].join("\n"),
  );
  assert.deepEqual(fixed.changes, [{ from: "c2", to: "C2", count: 3 }]);
});

test("lists pages in source order for a set-list verse order", () => {
  assert.equal(
    songPageOrder(
      "[Verse 1]\nline\n\n[Chorus]\nline\n\n[Verse 2]\nline\n\n[Chorus]\nline\n\n[Tag]\nline\n\n[tr]\n[Ab] [Db/F]",
    ),
    "Verse 1; Chorus; Verse 2; Chorus; Tag; tr",
  );
  assert.equal(songPageOrder("[v1]\nline\n\n[c]\nline\n\n[i]\nline\n\n[o]\nline"), "v1; c; i; o");
  assert.equal(songPageOrder("[Opening Prayer]\nline\n\n[Verse 1]\nline"), "Opening Prayer; Verse 1");
  assert.equal(songPageOrder("[C]\nline\n\n[G/B]\nline\n\n[Verse 1]\nline"), "Verse 1");
});
