import type { BibleVerse } from "@sm/shared";

export interface BibleBookOption {
  number: number;
  name: string;
}

export interface ParsedBibleReference {
  bookName: string;
  chapter: number;
  from: number | null;
  to: number | null;
  fromPart: string | null;
  toPart: string | null;
}

const BOOK_ALIASES: Record<string, string> = {
  gn: "genesis",
  gen: "genesis",
  ex: "exodus",
  exod: "exodus",
  dt: "deuteronomy",
  deut: "deuteronomy",
  mt: "matthew",
  matt: "matthew",
  mk: "mark",
  mrk: "mark",
  lk: "luke",
  luk: "luke",
  jn: "john",
  jhn: "john",
  "1 jn": "1 john",
  "2 jn": "2 john",
  "3 jn": "3 john",
  phil: "philippians",
  phlm: "philemon",
  philem: "philemon",
  sng: "song of solomon",
  "song of songs": "song of solomon",
  canticles: "song of solomon",
  "revelation of john": "revelation",
  rev: "revelation",
  ps: "psalms",
  psalm: "psalms",
};

/** Normalize a book name or abbreviation for comparison. */
export function normalizeBookName(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/^psalm$/, "psalms")
    .replace(/^song of songs$/, "song of solomon")
    .replace(/^revelation of john$/, "revelation")
    .replace(/^canticles$/, "song of solomon");
}

/**
 * Resolve a full or abbreviated book name against the books available in the
 * selected translation. Exact and standard aliases win; otherwise a unique
 * prefix match is accepted, so "2 Tim" resolves to "2 Timothy" and "Gen" to
 * "Genesis". Ambiguous abbreviations are rejected rather than guessed.
 */
export function resolveBibleBook<T extends BibleBookOption>(
  bookName: string,
  books: T[],
): T | null {
  const target = normalizeBookName(bookName);
  if (!target) return null;

  const exact = books.find((book) => normalizeBookName(book.name) === target);
  if (exact) return exact;

  const alias = BOOK_ALIASES[target];
  if (alias) {
    const aliased = books.find(
      (book) => normalizeBookName(book.name) === alias,
    );
    if (aliased) return aliased;
  }

  if (target.length < 2) return null;
  const numbered = target.match(/^([1-3])\s+(.+)$/);
  const candidates = books.filter((book) => {
    const normalized = normalizeBookName(book.name);
    if (numbered) {
      return (
        normalized.startsWith(`${numbered[1]} `) &&
        normalized.slice(2).startsWith(numbered[2])
      );
    }
    return normalized.startsWith(target);
  });
  if (candidates.length !== 1) return null;
  return candidates[0];
}

export function parseBibleReferences(value: string): ParsedBibleReference[] {
  const cleaned = value.trim();
  if (!cleaned) return [];
  const segments = cleaned
    .split(/\s+(?:and|&)\s+/i)
    .map((segment) => segment.trim())
    .filter(Boolean);
  const parsed = segments.map(parseBibleReference);
  if (
    parsed.length > 1 &&
    parsed.every((entry): entry is ParsedBibleReference => Boolean(entry))
  ) {
    return parsed;
  }
  const single = parseBibleReference(cleaned);
  return single ? [single] : [];
}

export function parseBibleReference(value: string): ParsedBibleReference | null {
  const cleaned = value
    .replace(/^reading\s*:\s*/i, "")
    .replace(/\s*\([^)]*\)\s*$/, "")
    .trim();
  const match = cleaned.match(
    /^((?:[1-3]\s*)?[A-Za-z][A-Za-z .'-]*?)\s+(\d{1,3})(?:\s*[:.]\s*(\d{1,3})\s*([a-z]?)(?:\s*[-–—]\s*(\d{1,3})\s*([a-z]?))?)?$/i,
  );
  if (!match) return null;
  const chapter = Number(match[2]);
  if (!Number.isInteger(chapter) || chapter <= 0) return null;
  const from = match[3] ? Number(match[3]) : null;
  const to = match[5] ? Number(match[5]) : from;
  return {
    bookName: match[1].trim(),
    chapter,
    from: from && from > 0 ? from : null,
    to: to && to > 0 ? to : null,
    fromPart: match[4]?.toLowerCase() || null,
    toPart: match[6]?.toLowerCase() || null,
  };
}

function sentenceChunks(text: string): string[] {
  const matches = text.match(/[^.!?]+(?:[.!?]+["'”’)]?|$)/g);
  const chunks = (matches ?? [text]).map((part) => part.trim()).filter(Boolean);
  return chunks.length ? chunks : [text];
}

function clauseChunks(text: string): string[] {
  const matches = text.match(
    /[^.!?;:—–,]+(?:[.!?;:—–,]+["'”’)]?|\s*$)/g,
  );
  const chunks = (matches ?? [text]).map((part) => part.trim()).filter(Boolean);
  return chunks.length ? chunks : [text];
}

function verseTextParts(text: string): string[] {
  const sentences = sentenceChunks(text);
  if (sentences.length > 1) return sentences;
  return clauseChunks(text);
}

/**
 * Bible references can start part-way through a verse, e.g. 14:33b. In that
 * notation "a" is the whole/first part, "b" starts at the second sentence or
 * clause, "c" at the third, and so on. If the verse cannot be split, keep the
 * full verse rather than dropping text.
 */
export function verseFromPart(text: string, part: string | null | undefined): string {
  const normalized = part?.trim().toLowerCase();
  if (!normalized || normalized === "a") return text;
  const index = normalized.charCodeAt(0) - 97;
  if (index <= 0) return text;
  const chunks = verseTextParts(text);
  if (chunks.length <= index) return text;
  return chunks.slice(index).join(" ").trim() || text;
}

export function verseToPart(text: string, part: string | null | undefined): string {
  const normalized = part?.trim().toLowerCase();
  if (!normalized) return text;
  const index = normalized.charCodeAt(0) - 97;
  if (index < 0) return text;
  const chunks = verseTextParts(text);
  if (index >= chunks.length) return text;
  return chunks.slice(0, index + 1).join(" ").trim() || text;
}

export function applyBiblePartRange(
  verses: BibleVerse[],
  fromPart: string | null | undefined,
  toPart: string | null | undefined,
): BibleVerse[] {
  return verses.map((verse, index) => {
    let text = verse.text;
    if (verses.length === 1 && fromPart && toPart) {
      text = verseFromPart(verseToPart(text, toPart), fromPart);
    } else {
      if (index === 0) text = verseFromPart(text, fromPart);
      if (index === verses.length - 1) text = verseToPart(text, toPart);
    }
    return { ...verse, text };
  });
}
