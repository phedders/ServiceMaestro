import test from "node:test";
import assert from "node:assert/strict";
import { transposeChord, keyDelta, buildPages, renderLine, parseTextContent, extractTextFormat } from "../dist/render.js";

test("transposes simple and slash chords", () => {
  assert.equal(transposeChord("C", 2), "D");
  assert.equal(transposeChord("G/B", 2), "A/C#");
  assert.equal(transposeChord("F#m7", 1), "Gm7");
  assert.equal(transposeChord("N.C.", 2), "N.C.");
});

test("computes the nearest key change", () => {
  assert.equal(keyDelta("G", "A"), 2);
  assert.equal(keyDelta("A", "G"), -2);
  assert.equal(keyDelta("C", "C"), 0);
});

test("renders chord spans and escapes lyrics", () => {
  const html = renderLine("A[C]mazing <grace>", 2);
  assert.match(html, /class="chord"/);
  assert.match(html, /D/);
  assert.match(html, /&lt;grace&gt;/);
});

test("renders a dot chord continuation as a chord, not literal brackets", () => {
  const html = renderLine("[Gmaj7] [.] [G/B] [C2]", 0);
  assert.match(html, /data-chord="\."/);
  assert.doesNotMatch(html, /\[\.\]/);
});

test("renders formatted text items for fullscreen display", () => {
  const pages = buildPages(
    {
      kind: "text",
      title: "Announcements",
      content: "**Bold** announcement",
      format: "markdown",
      textAlign: "center",
      contentSource: "text",
      transpose: 0,
      maxLines: 4,
    },
    0,
    { maxLines: 4, maxWords: 90, smartPageSplits: true },
  );
  assert.match(pages[0]?.html ?? "", /class="text-html"/);
  assert.match(pages[0]?.html ?? "", /<strong>Bold<\/strong>/);
});

test("renders Bible verse markers for fullscreen text", () => {
  const pages = buildPages(
    {
      kind: "text",
      title: "Bible reading",
      content: '<sup class="sm-bible-verse">33</sup> as in all the churches.',
      format: "text",
      textAlign: "left",
      contentSource: "bible",
      transpose: 0,
      maxLines: 4,
    },
    0,
    { maxLines: 4, maxWords: 90, smartPageSplits: true },
  );
  assert.match(pages[0]?.html ?? "", /sm-bible-verse/);
});

test("splits sections into pages by max lines", () => {
  const pages = buildPages({
    kind: "song",
    title: "Test",
    lyrics: "[Verse 1]\nline one\nline two\nline three\nline four\nline five",
    key: "G",
    keyOverride: "A",
    transpose: 0,
    maxLines: 4,
  });
  assert.ok(pages.length >= 2);
  assert.match(pages[0].html, /Verse 1/);
  assert.match(pages[0].html, /line one/);
});

test("renders V1-style tags as section labels", () => {
  const pages = buildPages({
    kind: "song",
    title: "Default tags",
    lyrics: "[V1]\nfirst line\n\n[V2]\nsecond line",
    transpose: 0,
    maxLines: 8,
  });
  assert.equal(pages.length, 2);
  assert.match(pages[0].html, /section-label">V1</);
  assert.doesNotMatch(pages[0].html, /class="line">\[V1\]</);
});

test("treats bare verse headings as section labels", () => {
  const pages = buildPages({
    kind: "song",
    title: "Bare sections",
    lyrics: "Verse 1\nfirst line\n\nVerse 2:\nsecond line",
    transpose: 0,
    maxLines: 8,
  });
  assert.equal(pages.length, 2);
  assert.match(pages[0].html, /section-label">Verse 1</);
  assert.match(pages[1].html, /section-label">Verse 2</);
  assert.doesNotMatch(pages[0].html, /class="line">Verse 1</);
  assert.doesNotMatch(pages[1].html, /class="line">Verse 2:</);
});

test("recognises compact turnaround labels with chord-only pages", () => {
  const pages = buildPages({
    kind: "song",
    title: "Turnaround",
    lyrics: "[Verse 1]\nline\n\n[tr]\n[Ab] [Db/F] [Ab/Eb] [Ab] [Db2]",
    transpose: 0,
    maxLines: 8,
  });
  assert.equal(pages.length, 2);
  assert.match(pages[1].html, /section-label">tr</);
  assert.doesNotMatch(pages[1].html, /class="line">\[tr\]</);
  assert.match(pages[1].html, /class="chord"/);
});

test("recognises compact intro and outro labels with chord-only pages", () => {
  const pages = buildPages({
    kind: "song",
    title: "Intro and outro",
    lyrics: "[Verse 1]\nline\n\n[in]\n[C] [G]\n\n[out]\n[C] [G]",
    transpose: 0,
    maxLines: 8,
  });
  assert.equal(pages.length, 3);
  assert.equal(pages[1].section, "in");
  assert.equal(pages[2].section, "out");
  assert.match(pages[1].html, /section-label">in</);
  assert.match(pages[2].html, /section-label">out</);
  assert.doesNotMatch(pages[1].html, /class="line">\[in\]</);
  assert.doesNotMatch(pages[2].html, /class="line">\[out\]</);
});

test("empty text items have no pages", () => {
  const pages = buildPages({
    kind: "text",
    title: "Welcome",
    content: "",
    transpose: 0,
    maxLines: 4,
  });
  assert.equal(pages.length, 0);
});

test("text blank lines create page breaks", () => {
  const pages = buildPages({
    kind: "text",
    title: "Welcome",
    content: "First page\n\nSecond page",
    transpose: 0,
    maxLines: 4,
  });
  assert.equal(pages.length, 2);
});

test("honours verse order and repeats sections", () => {
  const pages = buildPages({
    kind: "song",
    title: "Order",
    lyrics: "[Verse 1]\nverse one\n\n[Chorus]\nchorus line",
    verseOrder: "C V1 C",
    transpose: 0,
    maxLines: 4,
  });
  assert.equal(pages.length, 3);
  assert.match(pages[0].html, /Chorus/);
  assert.match(pages[1].html, /Verse 1/);
  assert.match(pages[2].html, /Chorus/);
});

test("honours OpenLP pre-chorus page IDs such as p1", () => {
  const pages = buildPages({
    kind: "song",
    title: "OpenLP pre-chorus",
    lyrics:
      "[v1]\nverse one\n\n[p1]\npre-chorus line\n\n[c1]\nchorus line",
    verseOrder: "p1; v1; c1",
    transpose: 0,
    maxLines: 4,
  });
  assert.equal(pages.length, 3);
  assert.match(pages[0].html, /section-label">p1</);
  assert.match(pages[1].html, /section-label">v1</);
  assert.match(pages[2].html, /section-label">c1</);
});

test("honours OpenLP outro and ending page IDs such as o1 and e1", () => {
  const pages = buildPages({
    kind: "song",
    title: "OpenLP outro and ending",
    lyrics:
      "[v1]\nverse one\n\n[o1]\noutro line\n\n[e1]\nending line",
    verseOrder: "v1; o1; e1",
    transpose: 0,
    maxLines: 4,
  });
  assert.equal(pages.length, 3);
  assert.match(pages[0].html, /section-label">v1</);
  assert.match(pages[1].html, /section-label">o1</);
  assert.match(pages[2].html, /section-label">e1</);
});

test("honours OpenLP intro page IDs such as i1", () => {
  const pages = buildPages({
    kind: "song",
    title: "OpenLP intro",
    lyrics: "[i1]\nintro line\n\n[v1]\nverse one",
    verseOrder: "i1; v1",
    transpose: 0,
    maxLines: 4,
  });
  assert.equal(pages.length, 2);
  assert.match(pages[0].html, /section-label">i1</);
  assert.match(pages[1].html, /section-label">v1</);
});

test("honours semicolon-separated full page names", () => {
  const pages = buildPages({
    kind: "song",
    title: "Full page names",
    lyrics:
      "[Verse 1]\nverse one\n\n[Chorus]\nchorus line\n\n[Verse 2]\nverse two",
    verseOrder: "Verse 1; Chorus; Verse 2; Chorus",
    transpose: 0,
    maxLines: 4,
  });
  assert.equal(pages.length, 4);
  assert.match(pages[0].html, /Verse 1/);
  assert.match(pages[1].html, /Chorus/);
  assert.match(pages[2].html, /Verse 2/);
  assert.match(pages[3].html, /Chorus/);
});

test("uses [---] as a preferred split point when the page is too long", () => {
  const pages = buildPages({
    kind: "song",
    title: "Split hint",
    lyrics:
      "[Verse 1]\nline one\nline two\n[---]\nline three\nline four\nline five",
    transpose: 0,
    maxLines: 3,
  });
  assert.equal(pages.length, 2);
  assert.match(pages[0].html, /line one/);
  assert.match(pages[0].html, /line two/);
  assert.doesNotMatch(pages[0].html, /line three/);
  assert.match(pages[1].html, /line three/);
  assert.match(pages[1].html, /line five/);
  assert.doesNotMatch(pages.map((page) => page.html).join(" "), /\[---\]/);
});

test("ignores [---] when the page already fits", () => {
  const pages = buildPages({
    kind: "song",
    title: "Short split hint",
    lyrics: "[Verse 1]\nline one\n[---]\nline two",
    transpose: 0,
    maxLines: 4,
  });
  assert.equal(pages.length, 1);
  assert.match(pages[0].html, /line one/);
  assert.match(pages[0].html, /line two/);
  assert.doesNotMatch(pages[0].html, /\[---\]/);
});

test("uses [---] in plain text pages", () => {
  const pages = buildPages({
    kind: "text",
    title: "Text split hint",
    content: "line one\nline two\n[---]\nline three\nline four",
    transpose: 0,
    maxLines: 3,
  });
  assert.equal(pages.length, 2);
  assert.match(pages[0].html, /line one/);
  assert.doesNotMatch(pages[0].html, /line three/);
  assert.match(pages[1].html, /line three/);
});

test("uses each duplicate section once when a verse order repeats its label", () => {
  const pages = buildPages({
    kind: "song",
    title: "Duplicate sections",
    lyrics:
      "[Chorus]\nfirst chorus\n\n[Verse 1]\nverse line\n\n[Chorus]\nsecond chorus",
    verseOrder: "C V1 C",
    transpose: 0,
    maxLines: 4,
  });
  assert.equal(pages.length, 3);
  assert.match(pages[0].html, /first chorus/);
  assert.match(pages[1].html, /verse line/);
  assert.match(pages[2].html, /second chorus/);
});

test("renders compact single-letter page IDs and generated verse orders", () => {
  const pages = buildPages({
    kind: "song",
    title: "Compact pages",
    lyrics: "[v1]\nverse one\n\n[c]\nchorus line\n\n[i]\nintro line",
    verseOrder: "i v1 c",
    transpose: 0,
    maxLines: 4,
  });
  assert.equal(pages.length, 3);
  assert.match(pages[0].html, /section-label">i</);
  assert.match(pages[1].html, /section-label">v1</);
  assert.match(pages[2].html, /section-label">c</);
  assert.doesNotMatch(pages[0].html, /class="line">\[i\]</);
});

test("keeps uppercase single-letter chords out of section labels", () => {
  const pages = buildPages({
    kind: "song",
    title: "Chords",
    lyrics: "[C]\nline one\n\n[B]\nline two",
    transpose: 0,
    maxLines: 4,
  });
  assert.doesNotMatch(pages[0].html, /section-label/);
  assert.match(pages[0].html, /class="chord"/);
});

test("renders Bible verse numbers as superscript only for Bible text items", () => {
  const pages = buildPages({
    kind: "text",
    title: "1 Corinthians 14:33b–40",
    content:
      '<sup class="sm-bible-verse">33</sup> as in all the churches of the saints. <sup class="sm-bible-verse">34</sup> The women are to keep silent.',
    contentSource: "bible",
    transpose: 0,
    maxLines: 4,
  });
  assert.equal(pages.length, 1);
  assert.match(
    pages[0].html,
    /<sup class="sm-bible-verse">33<\/sup> as in all the churches/,
  );
  assert.match(pages[0].html, /<sup class="sm-bible-verse">34<\/sup> The women/);

  const plain = buildPages({
    kind: "text",
    title: "Not Bible",
    content: '<sup class="sm-bible-verse">33</sup> literal text',
    transpose: 0,
    maxLines: 4,
  });
  assert.doesNotMatch(plain[0].html, /<sup/);
  assert.match(plain[0].html, /&lt;sup class=&quot;sm-bible-verse&quot;&gt;33&lt;\/sup&gt;/);
});

test("renders markdown text items and strips scripts", () => {
  const pages = buildPages({
    kind: "text",
    title: "Welcome",
    content: "type: markdown\n# Hello\n\n**bold** text\n\n<script>alert(1)</script>",
    transpose: 0,
    maxLines: 4,
  });
  assert.equal(pages.length, 1);
  assert.match(pages[0].html, /<h1>Hello<\/h1>/);
  assert.match(pages[0].html, /<strong>bold<\/strong>/);
  assert.doesNotMatch(pages[0].html, /script|alert/);
});

test("renders reStructuredText text items", () => {
  const pages = buildPages({
    kind: "text",
    title: "RST notice",
    content: "type: rst\nTitle\n=====\n\nThis is **bold**.\n\n- one\n- two",
    transpose: 0,
    maxLines: 4,
  });
  assert.equal(pages.length, 1);
  assert.match(pages[0].html, /<h1[^>]*>[\s\S]*Title[\s\S]*<\/h1>/);
  assert.match(pages[0].html, /<strong[^>]*>[\s\S]*bold[\s\S]*<\/strong>/);
  assert.match(pages[0].html, /<li[^>]*>[\s\S]*one[\s\S]*<\/li>/);
});

test("supports front-matter HTML text and page breaks", () => {
  const pages = buildPages({
    kind: "text",
    title: "Notices",
    content: "---\ntype: html\n---\n<h2>One</h2>\n<!-- page -->\n<p>Two</p>",
    transpose: 0,
    maxLines: 4,
  });
  assert.equal(pages.length, 2);
  assert.match(pages[0].html, /<h2>One<\/h2>/);
  assert.match(pages[1].html, /<p>Two<\/p>/);
});

test("supports inline styles and the legacy style-attribute typo", () => {
  const styled = buildPages({
    kind: "text",
    title: "Styled",
    content: 'type:html\nThis is <span style="font-size:200%">big</span>',
    transpose: 0,
    maxLines: 4,
  });
  assert.match(styled[0].html, /style="font-size:200%"/);
  assert.match(styled[0].html, /<span/);

  const legacy = buildPages({
    kind: "text",
    title: "Legacy",
    content: 'type:html\nThis is <style="font-size=200%">big</style>',
    transpose: 0,
    maxLines: 4,
  });
  assert.match(legacy[0].html, /<span style="font-size:200%">big<\/span>/);
  assert.doesNotMatch(legacy[0].html, /<style/);
});

test("honours explicit page markers in songs", () => {
  const pages = buildPages({
    kind: "song",
    title: "Marker",
    lyrics: "[Verse 1]\nline one\nline two<!-- page -->line three",
    transpose: 0,
    maxLines: 10,
  });
  assert.equal(pages.length, 2);
  assert.match(pages[0].html, /line two/);
  assert.match(pages[1].html, /line three/);
});

test("rich text does not use the flex line container", () => {  const pages = buildPages({
    kind: "text",
    title: "Strong",
    content: "type:html\nThis is <strong>big</strong>",
    transpose: 0,
    maxLines: 4,
  });
  assert.match(pages[0].html, /^<div class="text-html"/);
  assert.doesNotMatch(pages[0].html, /slide-inner/);
});

test("parses text metadata first lines", () => {
  assert.equal(parseTextContent("type: markdown\n# Hi").format, "markdown");
  assert.equal(parseTextContent("---\nformat: rst\n---\nTitle\n=====").format, "rst");
  assert.equal(parseTextContent("type: text\nplain").format, "text");
});

test("extracts a text format header into metadata", () => {
  const extracted = extractTextFormat("format: markdown\n# Welcome\n\n**Bold**");
  assert.equal(extracted.format, "markdown");
  assert.equal(extracted.content, "# Welcome\n\n**Bold**");
  assert.equal(extractTextFormat("plain words").format, null);
});

test("splits pages on max words at line boundaries", () => {
  const content = Array.from(
    { length: 6 },
    (_, index) => `line ${index + 1} has four words`,
  ).join("\n");
  const pages = buildPages(
    {
      kind: "text",
      title: "Long",
      content,
      transpose: 0,
      maxLines: 50,
    },
    0,
    { maxLines: 50, maxWords: 10, smartPageSplits: false },
  );
  assert.equal(pages.length, 3);
  assert.match(pages[0].html, /line 1 has four words/);
  assert.match(pages[2].html, /line 6 has four words/);
});

test("smart wrapping splits long lines at the minimum word count", () => {
  const words = Array.from({ length: 220 }, (_, index) => `word${index + 1}`).join(" ");
  const pages = buildPages(
    {
      kind: "text",
      title: "Smart",
      content: words,
      transpose: 0,
      maxLines: 50,
    },
    0,
    {
      maxLines: 50,
      maxWords: 500,
      smartPageSplits: false,
      smartWrapMinWords: 15,
      textScale: 1,
    },
  );
  assert.ok((pages[0].html.match(/class="line"/g) ?? []).length > 1);
  assert.match(pages[0].html, /word1/);
  assert.match(pages[0].html, /word220/);
});

test("smart wrapping leaves lines below the minimum untouched", () => {
  const fourteen = Array.from({ length: 14 }, (_, index) => `superlongword${index}`).join(" ");
  const fifteen = Array.from({ length: 15 }, (_, index) => `superlongword${index}`).join(" ");
  const options = {
    maxLines: 50,
    maxWords: 500,
    smartPageSplits: false,
    smartWrapMinWords: 15,
    textScale: 1,
  };
  const shortPages = buildPages(
    { kind: "text", title: "Short", content: fourteen, transpose: 0, maxLines: 50 },
    0,
    options,
  );
  const longPages = buildPages(
    { kind: "text", title: "Long", content: fifteen, transpose: 0, maxLines: 50 },
    0,
    options,
  );
  assert.equal((shortPages[0].html.match(/class="line"/g) ?? []).length, 1);
  assert.ok((longPages[0].html.match(/class="line"/g) ?? []).length > 1);
});

test("smart wrapping respects the selected source modules", () => {
  const words = Array.from({ length: 40 }, (_, index) => `word${index}`).join(" ");
  const bible = {
    kind: "text",
    title: "Bible",
    content: words,
    contentSource: "bible",
    transpose: 0,
    maxLines: 50,
  };
  const withoutBible = buildPages(
    bible,
    0,
    {
      maxLines: 50,
      maxWords: 500,
      smartPageSplits: false,
      smartWrapMinWords: 15,
      smartWrapModules: ["songs", "text"],
      textScale: 1,
    },
  );
  const withBible = buildPages(
    bible,
    0,
    {
      maxLines: 50,
      maxWords: 500,
      smartPageSplits: false,
      smartWrapMinWords: 15,
      smartWrapModules: ["bible"],
      textScale: 1,
    },
  );
  assert.equal((withoutBible[0].html.match(/class="line"/g) ?? []).length, 1);
  assert.ok((withBible[0].html.match(/class="line"/g) ?? []).length > 1);
});

test("renders song Markdown and split-word tags", () => {
  const pages = buildPages({
    kind: "song",
    title: "Styled",
    lyrics: "[Verse 1]\n**bold** and *italic* ==highlight==\ncan - not be sat - is - fied",
    transpose: 0,
    maxLines: 4,
    lyricsMarkdown: true,
  });
  assert.match(pages[0].html, /<strong>bold<\/strong>/);
  assert.match(pages[0].html, /<em>italic<\/em>/);
  assert.match(pages[0].html, /<mark>highlight<\/mark>/);
  assert.equal((pages[0].html.match(/class="lyric-split"/g) ?? []).length, 3);
  const plain = renderLine("can - not", 0);
  assert.doesNotMatch(plain, /lyric-split/);
  const split = renderLine("can - not", 0, { splitWords: true });
  assert.match(split, /class="lyric-split"/);
});

test("applies inline Markdown across chord tokens", () => {
  const html = renderLine(
    "In [Ab]Christ *a[Eb]lone* my [Ab]hope is [Bb]found",
    0,
    { markdown: true },
  );
  assert.match(
    html,
    /<em>a<span class="chord" data-chord="Eb">Eb<\/span>lone<\/em>/,
  );
  assert.match(
    renderLine("[C]**sus[G]tained**", 0, { markdown: true }),
    /<strong>sus<span class="chord" data-chord="G">G<\/span>tained<\/strong>/,
  );
});

test("wraps split markers next to chord tokens", () => {
  const beforeChord = renderLine("be - [Bb]lieve", 0, { splitWords: true });
  assert.match(
    beforeChord,
    /be<span class="lyric-split"> - <\/span><span class="chord" data-chord="Bb">Bb<\/span>lieve/,
  );

  const afterChord = renderLine("[Gm7]- [F]ly", 0, { splitWords: true });
  assert.match(
    afterChord,
    /<span class="chord" data-chord="Gm7">Gm7<\/span><span class="lyric-split">- <\/span><span class="chord" data-chord="F">F<\/span>ly/,
  );

  const betweenChords = renderLine("[C] - [G]race", 0, { splitWords: true });
  assert.match(
    betweenChords,
    /<span class="chord" data-chord="C">C<\/span><span class="lyric-split"> - <\/span><span class="chord" data-chord="G">G<\/span>race/,
  );

  const doubleSplit = renderLine(
    "We'll [Gm7]sing the song for - [Fsus]ever and a - [Eb2]men",
    0,
    { splitWords: true },
  );
  assert.equal((doubleSplit.match(/class="lyric-split"/g) ?? []).length, 2);

  const lyricOnly = (html) =>
    html
      .replace(/<span class="lyric-split">.*?<\/span>/g, "")
      .replace(/<span class="chord"[^>]*>.*?<\/span>/g, "");
  assert.equal(
    lyricOnly(renderLine("And the angels [Eb2]cry Ho [Gm7]- [F]ly", 0, { splitWords: true })),
    "And the angels cry Holy",
  );
  assert.equal(
    lyricOnly(renderLine("And [Bb]all who will be - [Bb]lieve", 0, { splitWords: true })),
    "And all who will believe",
  );
  assert.equal(
    lyricOnly(renderLine("Ho [C] [G]- [D]ly", 0, { splitWords: true })),
    "Holy",
  );

  assert.doesNotMatch(renderLine("well-known", 0, { splitWords: true }), /lyric-split/);
});

test("applies text alignment to text items", () => {
  const plain = buildPages({
    kind: "text",
    title: "Aligned",
    content: "Line one\nLine two",
    transpose: 0,
    maxLines: 4,
    textAlign: "center",
  });
  assert.match(plain[0].html, /style="text-align:center"/);
  const markdown = buildPages({
    kind: "text",
    title: "Aligned",
    content: "# Heading",
    format: "markdown",
    textAlign: "left",
    transpose: 0,
    maxLines: 4,
  });
  assert.match(markdown[0].html, /text-html" style="text-align:left"/);
});

test("renders image items", () => {
  const pages = buildPages({
    kind: "image",
    title: "Background",
    content: "backgrounds/test.png",
    transpose: 0,
    maxLines: 4,
  });
  assert.equal(pages.length, 1);
  assert.match(pages[0].html, /class="slide-image fit-scale"/);
  assert.match(pages[0].html, /\/display\/images\/file\?path=backgrounds%2Ftest\.png/);

  const cropped = buildPages({
    kind: "image",
    title: "Background",
    content: "backgrounds/test.png",
    imageFit: "crop",
    transpose: 0,
    maxLines: 4,
  });
  assert.match(cropped[0].html, /class="slide-image fit-crop"/);
});

test("renders one page per image in an image list", () => {
  const pages = buildPages({
    kind: "image_list",
    title: "Backgrounds",
    content: JSON.stringify({
      folder: "backgrounds",
      images: ["backgrounds/one.png", "backgrounds/two.png"],
      autoplay: false,
      loop: true,
      delaySeconds: 6,
    }),
    imageFit: "scale",
    transpose: 0,
    maxLines: 4,
  });
  assert.equal(pages.length, 2);
  assert.match(pages[0].html, /backgrounds%2Fone\.png/);
  assert.match(pages[1].html, /backgrounds%2Ftwo\.png/);
});

test("smart wrapping keeps split words together", () => {  const pages = buildPages(
    {
      kind: "song",
      title: "Split",
      lyrics: "many words before the line sat - is - fied and many words after it",
      transpose: 0,
      maxLines: 8,
    },
    0,
    { maxLines: 8, maxWords: 500, smartPageSplits: true, textScale: 2 },
  );
  const html = pages.map((page) => page.html).join("");
  assert.match(
    html,
    /sat<span class="lyric-split"> - <\/span>is<span class="lyric-split"> - <\/span>fied/,
  );
});

test("renders external presentations as embedded iframe pages", () => {
  const pages = buildPages(
    {
      kind: "presentation",
      title: "External deck",
      content: "https://www.canva.com/design/demo/view?embed&mode=present",
      transpose: 0,
      maxLines: 4,
    },
    0,
    { maxLines: 4, maxWords: 90, smartPageSplits: true, textScale: 1 },
  );
  assert.equal(pages.length, 1);
  assert.match(pages[0].html, /<iframe class="sm-presentation-frame"/);
  assert.match(
    pages[0].html,
    /src="https:\/\/www\.canva\.com\/design\/demo\/view\?embed&amp;mode=present"/,
  );
  assert.match(pages[0].html, /allowfullscreen/);

  const insecure = buildPages(
    {
      kind: "presentation",
      title: "Insecure",
      content: "http://example.com/embed",
      transpose: 0,
      maxLines: 4,
    },
    0,
    { maxLines: 4, maxWords: 90, smartPageSplits: true, textScale: 1 },
  );
  assert.deepEqual(insecure, []);
});
