import test from "node:test";
import assert from "node:assert/strict";
import { buildPages } from "../dist/render.js";

const options = {
  maxLines: 4,
  maxWords: 90,
  smartPageSplits: true,
  smartWrapModules: ["songs", "text", "bible"],
  smartWrapMinWords: 15,
  textScale: 1,
};

function textItem(lines, pageSplits) {
  return {
    kind: "text",
    title: "Split test",
    content: lines.join("\n"),
    format: "text",
    contentSource: "text",
    transpose: 0,
    maxLines: 4,
    pageSplits,
  };
}

function sources(pages) {
  return pages.map((page) => page.source);
}

test("split pages carry split metadata and default to logical", () => {
  const lines = Array.from({ length: 6 }, (_, index) => `line ${index + 1}`);
  const pages = buildPages(textItem(lines), 0, options);
  assert.deepEqual(sources(pages), [
    "line 1\nline 2\nline 3\nline 4",
    "line 5\nline 6",
  ]);
  assert.deepEqual(
    pages.map((page) => ({
      pageNumber: page.split?.pageNumber,
      pageCount: page.split?.pageCount,
      mode: page.split?.mode,
      expanded: page.split?.expanded,
      maxLines: page.split?.maxLines,
    })),
    [
      { pageNumber: 1, pageCount: 2, mode: "logical", expanded: false, maxLines: 4 },
      { pageNumber: 2, pageCount: 2, mode: "logical", expanded: false, maxLines: 4 },
    ],
  );

  const withSentence = ["One", "Two", "Three.", "Four", "Five", "Six"];
  const logicalDefault = buildPages(textItem(withSentence), 0, options);
  assert.deepEqual(sources(logicalDefault), [
    "One\nTwo\nThree.",
    "Four\nFive\nSix",
  ]);
  assert.equal(logicalDefault[0].split?.mode, "logical");

  const single = buildPages(textItem(["line 1", "line 2"]), 0, options);
  assert.equal(single.length, 1);
  assert.equal(single[0].split, undefined);
});

test("fill first can still be selected explicitly", () => {
  const lines = ["One", "Two", "Three.", "Four", "Five", "Six"];
  const pages = buildPages(
    textItem(lines, { 0: { mode: "fill" } }),
    0,
    options,
  );
  assert.deepEqual(sources(pages), [
    "One\nTwo\nThree.\nFour",
    "Five\nSix",
  ]);
  assert.ok(pages.every((page) => page.split?.mode === "fill"));
});

test("balanced split mode balances the split pages", () => {
  const lines = Array.from({ length: 6 }, (_, index) => `line ${index + 1}`);
  const pages = buildPages(
    textItem(lines, { 0: { mode: "balanced" } }),
    0,
    options,
  );
  assert.deepEqual(sources(pages), [
    "line 1\nline 2\nline 3",
    "line 4\nline 5\nline 6",
  ]);
  assert.ok(pages.every((page) => page.split?.mode === "balanced"));
});

test("logical split mode prefers sentence boundaries over an even split", () => {
  const lined = Array.from({ length: 6 }, (_, index) => `Line ${index + 1}`);
  const noCue = buildPages(
    textItem(lined, { 0: { mode: "logical" } }),
    0,
    options,
  );
  assert.deepEqual(sources(noCue), [
    "Line 1\nLine 2\nLine 3\nLine 4",
    "Line 5\nLine 6",
  ]);

  const withSentence = ["One", "Two", "Three.", "Four", "Five", "Six"];
  const pages = buildPages(
    textItem(withSentence, { 0: { mode: "logical" } }),
    0,
    options,
  );
  assert.deepEqual(sources(pages), [
    "One\nTwo\nThree.",
    "Four\nFive\nSix",
  ]);
});

test("logical split mode prefers a conjunction at the start of the next page", () => {
  const lines = ["First line", "Second line", "Third line", "And then this", "Fifth line", "Sixth line"];
  const pages = buildPages(
    textItem(lines, { 0: { mode: "logical" } }),
    0,
    options,
  );
  assert.deepEqual(sources(pages), [
    "First line\nSecond line\nThird line",
    "And then this\nFifth line\nSixth line",
  ]);
});

test("expand page only lets the chosen page exceed maxLines", () => {
  const six = Array.from({ length: 6 }, (_, index) => `line ${index + 1}`);
  const expandedFirst = buildPages(
    textItem(six, { 0: { expanded: true } }),
    0,
    options,
  );
  assert.equal(expandedFirst.length, 1);
  assert.equal(expandedFirst[0].source, six.join("\n"));
  assert.equal(expandedFirst[0].split?.pageCount, 1);
  assert.equal(expandedFirst[0].split?.expanded, true);

  const ten = Array.from({ length: 10 }, (_, index) => `line ${index + 1}`);
  const expandedSecond = buildPages(
    textItem(ten, { 1: { expanded: true } }),
    0,
    options,
  );
  assert.deepEqual(sources(expandedSecond), [
    ten.slice(0, 4).join("\n"),
    ten.slice(4).join("\n"),
  ]);
  assert.equal(expandedSecond[0].split?.expanded, false);
  assert.equal(expandedSecond[1].split?.expanded, true);
});
