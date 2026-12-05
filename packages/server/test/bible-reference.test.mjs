import test from "node:test";
import assert from "node:assert/strict";
import {
  applyBiblePartRange,
  parseBibleReference,
  parseBibleReferences,
  resolveBibleBook,
  verseFromPart,
} from "../dist/bible-reference.js";

test("parses Bible references with verse-part suffixes", () => {
  assert.deepEqual(parseBibleReference("1 Corinthians 14:33b-40"), {
    bookName: "1 Corinthians",
    chapter: 14,
    from: 33,
    to: 40,
    fromPart: "b",
    toPart: null,
  });
  assert.deepEqual(parseBibleReference("1 Corinthians 14:33b–40a"), {
    bookName: "1 Corinthians",
    chapter: 14,
    from: 33,
    to: 40,
    fromPart: "b",
    toPart: "a",
  });
  assert.equal(parseBibleReference("1 Corinthians 14")?.from, null);
});

test("splits combined Bible readings joined with and", () => {
  assert.deepEqual(
    parseBibleReferences("Isaiah 7:10-17 and Matthew 1:18-25"),
    [
      {
        bookName: "Isaiah",
        chapter: 7,
        from: 10,
        to: 17,
        fromPart: null,
        toPart: null,
      },
      {
        bookName: "Matthew",
        chapter: 1,
        from: 18,
        to: 25,
        fromPart: null,
        toPart: null,
      },
    ],
  );
  assert.deepEqual(parseBibleReferences("Reading: Isaiah 7:10–17 & Matthew 1:18–25"), [
    {
      bookName: "Isaiah",
      chapter: 7,
      from: 10,
      to: 17,
      fromPart: null,
      toPart: null,
    },
    {
      bookName: "Matthew",
      chapter: 1,
      from: 18,
      to: 25,
      fromPart: null,
      toPart: null,
    },
  ]);
  assert.equal(
    parseBibleReferences("Isaiah 7:10-17 and something else").length,
    0,
  );
});

test("starts a verse at the second sentence when the reference says b", () => {
  const text = "First sentence. Second sentence! Third sentence?";
  assert.equal(verseFromPart(text, "b"), "Second sentence! Third sentence?");
  assert.equal(verseFromPart(text, "c"), "Third sentence?");
  assert.equal(verseFromPart(text, "a"), text);
  assert.equal(verseFromPart("No sentence break", "b"), "No sentence break");

  const commaClause =
    "for God is not [a God] of confusion but of peace, as in all the churches of the saints.";
  assert.equal(
    verseFromPart(commaClause, "b"),
    "as in all the churches of the saints.",
  );

  const verses = applyBiblePartRange(
    [
      { number: 33, text: "First sentence. Second sentence." },
      { number: 34, text: "Whole verse." },
    ],
    "b",
    null,
  );
  assert.equal(verses[0].text, "Second sentence.");
  assert.equal(verses[1].text, "Whole verse.");
});

test("resolves common full and abbreviated book names", () => {
  const books = [
    { number: 1, name: "Genesis" },
    { number: 18, name: "Job" },
    { number: 19, name: "Psalms" },
    { number: 22, name: "Song of Solomon" },
    { number: 29, name: "Joel" },
    { number: 32, name: "Jonah" },
    { number: 43, name: "John" },
    { number: 46, name: "1 Corinthians" },
    { number: 50, name: "Philippians" },
    { number: 55, name: "2 Timothy" },
    { number: 57, name: "Philemon" },
    { number: 66, name: "Revelation" },
  ];

  assert.equal(resolveBibleBook("2 Tim", books)?.name, "2 Timothy");
  assert.equal(resolveBibleBook("2 timothy", books)?.name, "2 Timothy");
  assert.equal(resolveBibleBook("1 Cor", books)?.name, "1 Corinthians");
  assert.equal(resolveBibleBook("Jn", books)?.name, "John");
  assert.equal(resolveBibleBook("Gen", books)?.name, "Genesis");
  assert.equal(resolveBibleBook("Ps", books)?.name, "Psalms");
  assert.equal(resolveBibleBook("Psalm", books)?.name, "Psalms");
  assert.equal(resolveBibleBook("Phil", books)?.name, "Philippians");
  assert.equal(resolveBibleBook("Phlm", books)?.name, "Philemon");
  assert.equal(resolveBibleBook("Song of Songs", books)?.name, "Song of Solomon");
  assert.equal(resolveBibleBook("Rev", books)?.name, "Revelation");
  assert.equal(resolveBibleBook("jo", books), null);
  assert.equal(resolveBibleBook("Unknown", books), null);
});

test("parses a short numbered reference such as 2 Tim 4:9-22", () => {
  assert.deepEqual(parseBibleReference("2 Tim 4:9-22"), {
    bookName: "2 Tim",
    chapter: 4,
    from: 9,
    to: 22,
    fromPart: null,
    toPart: null,
  });
});
