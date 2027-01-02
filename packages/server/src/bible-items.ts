import {
  bibleItemPageSchema,
  formatBibleItemReference,
  formatBiblePassageContent,
  formatBibleVerses,
  parseBibleItemReference,
  type BibleItemPage,
  type BibleItemReference,
  type BibleVerse,
} from "@sm/shared";
import { getBooks, getPassageRange } from "./bible.js";
import { getDisplayConfig } from "./display-config.js";
import { buildPages } from "./render.js";

export interface CachedBiblePages {
  pages: BibleItemPage[];
  maxLines: number | null;
}

export function parseBibleReferenceJson(
  value: string | null | undefined,
): BibleItemReference | null {
  if (!value) return null;
  try {
    return parseBibleItemReference(JSON.parse(value));
  } catch {
    return null;
  }
}

export function serializeBibleReference(
  reference: BibleItemReference | null | undefined,
): string | null {
  return reference ? JSON.stringify(reference) : null;
}

export function parseCachedBiblePagesJson(
  value: string | null | undefined,
): CachedBiblePages {
  if (!value) return { pages: [], maxLines: null };
  try {
    const parsed = JSON.parse(value) as unknown;
    const wrapper =
      parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    const rawPages = wrapper ? wrapper.pages : parsed;
    const maxLines =
      wrapper && typeof wrapper.maxLines === "number" && Number.isFinite(wrapper.maxLines)
        ? Math.max(1, Math.min(30, Math.trunc(wrapper.maxLines)))
        : null;
    if (!Array.isArray(rawPages)) return { pages: [], maxLines };
    const pages: BibleItemPage[] = [];
    for (const entry of rawPages) {
      const result = bibleItemPageSchema.safeParse(entry);
      if (!result.success) continue;
      pages.push({ ...result.data, index: pages.length });
    }
    return { pages, maxLines };
  } catch {
    return { pages: [], maxLines: null };
  }
}

export function serializeCachedBiblePages(cache: CachedBiblePages): string | null {
  if (!cache.pages.length) return null;
  return JSON.stringify({ maxLines: cache.maxLines, pages: cache.pages });
}

export function resolveBibleItemData(
  input: BibleItemReference,
  options: { maxLines?: number | null; title?: string | null } = {},
): { reference: BibleItemReference; content: string; cache: CachedBiblePages } {
  const requested = parseBibleItemReference(input);
  if (!requested) throw new Error("Invalid Bible reference");
  if (!getBooks(requested.translation)) {
    throw new Error(`Bible translation “${requested.translation}” is not available`);
  }
  const passage = getPassageRange(
    requested.translation,
    requested.book,
    requested.chapter,
    requested.from,
    requested.toChapter ?? requested.chapter,
    requested.to,
  );
  if (!passage) throw new Error("Bible passage not found");

  const toChapter =
    passage.toChapter && passage.toChapter !== passage.chapter
      ? passage.toChapter
      : null;
  const reference: BibleItemReference = {
    translation: passage.translation,
    translationName: passage.translationName,
    book: passage.book,
    bookName: passage.bookName,
    chapter: passage.chapter,
    toChapter,
    from: passage.from,
    to: passage.to,
    layout: requested.layout,
    includeReference: requested.includeReference,
    separateReference: requested.separateReference,
  };
  const groups: Array<{ chapter: number; verses: BibleVerse[] }> = [];
  for (const verse of passage.verses) {
    const chapter = verse.chapter ?? passage.chapter;
    let group = groups.find((entry) => entry.chapter === chapter);
    if (!group) {
      group = { chapter, verses: [] };
      groups.push(group);
    }
    group.verses.push(verse);
  }
  const body = groups
    .map((group) => {
      const text = formatBibleVerses(group.verses, reference.layout, {
        verseNumbers: reference.layout === "paragraph",
      });
      return groups.length > 1
        ? `${reference.bookName} ${group.chapter}\n${text}`
        : text;
    })
    .join("\n\n");
  const referenceText = formatBibleItemReference(reference);
  const content = formatBiblePassageContent(referenceText, body, {
    includeReference: reference.includeReference,
    separateReference: reference.separateReference,
  });

  const config = getDisplayConfig();
  const maxLines = Math.max(
    1,
    Math.min(
      30,
      Number(options.maxLines ?? config.maxLines) || config.maxLines || 4,
    ),
  );
  const pages = buildPages(
    {
      kind: "bible",
      title: options.title?.trim() || referenceText,
      content,
      format: "text",
      textAlign: "left",
      contentSource: "bible",
      transpose: 0,
      maxLines,
    },
    0,
    {
      maxLines,
      maxWords: config.maxWords,
      smartPageSplits: config.smartPageSplits,
      smartWrapMinWords: config.smartWrapMinWords,
      smartWrapModules: config.smartWrapModules,
      textScale: config.textScale,
    },
  );
  const cache: CachedBiblePages = {
    maxLines,
    pages: pages.map((page) => ({
      index: page.index,
      section: page.section ?? null,
      html: page.html,
      source: page.source ?? null,
    })),
  };
  return { reference, content, cache };
}
