import {
  PAGE_SPLIT_MODES,
  SMART_WRAP_MODULES,
  parseImageListContent,
  parseVerseOrder,
  suggestSongPageId,
  type LivePage,
  type LivePageLocator,
  type BibleItemPage,
  type PageSplitInfo,
  type PageSplitMode,
  type PageSplitSettings,
  type SmartWrapModule,
} from "@sm/shared";
import { marked } from "marked";
import rst2html from "rst2html";
import sanitizeHtml from "sanitize-html";
import { parse as parseYaml } from "yaml";
import { OUTPUT_TOKEN } from "./config.js";
import { bareSectionLabel, bracketedSectionLabel } from "./section-labels.js";

export interface RenderItem {
  kind: "song" | "text" | "bible" | "image" | "image_list" | "video" | "tarp";
  title: string;
  lyrics?: string | null;
  content?: string | null;
  format?: TextFormat | null;
  textAlign?: "left" | "center";
  imageFit?: "scale" | "actual" | "crop" | "stretch";
  rotation?: number;
  lyricsMarkdown?: boolean;
  contentSource?: "text" | "bible";
  key?: string | null;
  keyOverride?: string | null;
  transpose: number;
  maxLines: number;
  verseOrder?: string | null;
  pageSplits?: PageSplitSettings;
  cachedPages?: BibleItemPage[] | null;
  cachedPagesMaxLines?: number | null;
}

const NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];const NOTE_INDEX: Record<string, number> = {
  C: 0, "C#": 1, Db: 1, D: 2, "D#": 3, Eb: 3, E: 4, F: 5,
  "F#": 6, Gb: 6, G: 7, "G#": 8, Ab: 8, A: 9, "A#": 10, Bb: 10, B: 11,
};
const CHORD_RE = /^([A-G](?:#|b)?)(.*)$/;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function transposeChord(chord: string, semitones: number): string {
  if (!semitones) return chord;
  return chord
    .split("/")
    .map((part) => {
      const match = part.match(CHORD_RE);
      if (!match) return part;
      const root = match[1];
      const suffix = match[2];
      const index = NOTE_INDEX[root];
      if (index === undefined) return part;
      const next = (index + semitones + 120) % 12;
      return NOTES[next] + suffix;
    })
    .join("/");
}

export function keyDelta(from: string | null | undefined, to: string | null | undefined): number {
  if (!from || !to) return 0;
  const a = NOTE_INDEX[from];
  const b = NOTE_INDEX[to];
  if (a === undefined || b === undefined) return 0;
  let delta = b - a;
  if (delta > 6) delta -= 12;
  if (delta < -6) delta += 12;
  return delta;
}

interface Line {
  text: string;
}

interface Block {
  section: string | null;
  lines: Line[];
  hardBreakAfter?: boolean;
  locator?: LivePageLocator;
  split?: PageSplitInfo;
}

function parseSong(lyrics: string): Block[] {
  const rawLines = lyrics.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let current: Block = { section: null, lines: [] };
  let pendingSection: string | null = null;

  const flush = () => {
    if (current.lines.length || current.section) blocks.push(current);
    current = { section: null, lines: [] };
  };

  for (const raw of rawLines) {
    const line = raw.replace(/\s+$/, "");
    const bracketed = line.match(/^\s*\[([^\]]+)\]\s*$/);
    const bracketedSection = bracketed ? bracketedSectionLabel(bracketed[1]) : null;
    if (bracketedSection) {
      flush();
      pendingSection = bracketedSection;
      continue;
    }
    const bareSection = bareSectionLabel(line);
    if (bareSection) {
      flush();
      pendingSection = bareSection;
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    if (!current.lines.length && pendingSection) {
      current.section = pendingSection;
      pendingSection = null;
    }
    current.lines.push({ text: line });
  }
  flush();

  return blocks.filter((b) => b.lines.length > 0);
}

function parseText(content: string): Block[] {
  const rawLines = content.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let current: Block = { section: null, lines: [] };

  for (const raw of rawLines) {
    const line = raw.replace(/\s+$/, "");
    if (!line.trim()) {
      if (current.lines.length) {
        current.hardBreakAfter = true;
        blocks.push(current);
        current = { section: null, lines: [] };
      }
      continue;
    }
    current.lines.push({ text: line });
  }
  if (current.lines.length) blocks.push(current);
  return blocks;
}

export type TextFormat = "text" | "html" | "markdown" | "rst";

export interface ParsedTextContent {
  format: TextFormat;
  body: string;
  metadata: Record<string, unknown>;
}

function normalizeTextFormat(value: unknown): TextFormat {
  const key = String(value ?? "text").toLowerCase().replace(/[^a-z]/g, "");
  if (key === "html" || key === "htm") return "html";
  if (key === "markdown" || key === "md") return "markdown";
  if (key === "rst" || key === "restructuredtext" || key === "restructured") return "rst";
  return "text";
}

export function parseTextContent(content: string): ParsedTextContent {
  let body = content.replace(/\r\n?/g, "\n");
  let metadata: Record<string, unknown> = {};

  const frontMatter = body.match(/^---\s*\n([\s\S]*?)\n---\s*(?:\n|$)/);
  if (frontMatter) {
    try {
      const parsed = parseYaml(frontMatter[1]);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        metadata = parsed as Record<string, unknown>;
      }
    } catch {
      // Malformed metadata is treated as normal text.
    }
    body = body.slice(frontMatter[0].length);
  } else {
    const firstLine = body.split("\n", 1)[0] ?? "";
    const match = firstLine.match(
      /^\s*(?:type|format|mode)\s*:\s*(html|htm|markdown|md|rst|restructuredtext|restructured|text|plain)\s*$/i,
    );
    if (match) {
      metadata = { type: match[1] };
      body = body.slice(firstLine.length).replace(/^\n/, "");
    }
  }

  const format = normalizeTextFormat(metadata.type ?? metadata.format ?? metadata.mode ?? "text");
  return { format, body, metadata };
}

/**
 * Remove a leading `format:`/`type:` header or YAML front matter from text.
 * Returns `null` when no explicit format metadata was present.
 */
export function extractTextFormat(content: string): { format: TextFormat | null; content: string } {
  let body = content.replace(/\r\n?/g, "\n");
  const frontMatter = body.match(/^---\s*\n([\s\S]*?)\n---\s*(?:\n|$)/);
  if (frontMatter) {
    try {
      const parsed = parseYaml(frontMatter[1]);
      const value =
        parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>).type ??
            (parsed as Record<string, unknown>).format ??
            (parsed as Record<string, unknown>).mode
          : undefined;
      if (value !== undefined) {
        return {
          format: normalizeTextFormat(value),
          content: body.slice(frontMatter[0].length),
        };
      }
    } catch {
      // Not valid metadata; leave the text alone.
    }
  }

  const firstLine = body.split("\n", 1)[0] ?? "";
  const match = firstLine.match(
    /^\s*(?:type|format|mode)\s*:\s*(html|htm|markdown|md|rst|restructuredtext|restructured|text|plain)\s*$/i,
  );
  if (match) {
    return {
      format: normalizeTextFormat(match[1]),
      content: body.slice(firstLine.length).replace(/^\n/, ""),
    };
  }
  return { format: null, content: body };
}

const PAGE_BREAK_RE = /<!--\s*-?\s*page\s*-?\s*-->|<hr\b[^>]*class=["'][^"']*page-break[^"']*["'][^>]*>/gi;

function sanitizeRichHtml(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: [
      "div", "span", "p", "h1", "h2", "h3", "h4", "h5", "h6",
      "ul", "ol", "li", "blockquote", "pre", "code", "em", "strong", "b", "i", "u",
      "br", "hr", "a", "img", "table", "thead", "tbody", "tr", "th", "td",
      "sup", "sub", "dl", "dt", "dd",
    ],
    allowedAttributes: {
      "*": ["class", "style"],
      a: ["href", "title"],
      img: ["src", "alt", "title"],
    },
    allowedStyles: {
      "*": {
        "font-size": [/^\d+(?:\.\d+)?(?:%|px|em|rem|vw|vh|pt)$/],
        "font-weight": [/^(?:normal|bold|[1-9]00)$/],
        "font-style": [/^(?:normal|italic|oblique)$/],
        "text-decoration": [/^(?:none|underline|overline|line-through)$/],
        "text-align": [/^(?:left|right|center|justify)$/],
        "line-height": [/^\d+(?:\.\d+)?$/],
        color: [/^#[0-9a-f]{3,8}$/i, /^rgb\([^)]*\)$/i, /^[a-z]+$/i],
        "background-color": [/^#[0-9a-f]{3,8}$/i, /^rgb\([^)]*\)$/i, /^[a-z]+$/i],
      },
    },
    allowedSchemes: ["http", "https", "mailto"],
    allowProtocolRelative: false,
  });
}

/**
 * Accept the common typo `<style="font-size=200%">big</style>` as an inline span.
 * Real `<style>` blocks remain disallowed and are removed by the sanitizer.
 */
function normalizeInlineStyleTags(html: string): string {
  return html.replace(
    /<style\s*=\s*(["'])([^"']*)\1\s*>([\s\S]*?)<\/style>/gi,
    (_match, _quote, css: string, content: string) =>
      `<span style="${css.replace(/=/g, ":")}">${content}</span>`,
  );
}

function renderRichText(body: string, format: TextFormat): string {
  try {
    if (format === "markdown") return sanitizeRichHtml(String(marked.parse(body)));
    if (format === "rst") return sanitizeRichHtml(rst2html(body));
    if (format === "html") return sanitizeRichHtml(normalizeInlineStyleTags(body));
  } catch {
    // Fall through to escaped text.
  }
  return body
    .split("\n")
    .map((line) => `<div class="line">${escapeHtml(line)}</div>`)
    .join("");
}


function chordToken(value: string): string | null {
  if (value === "|" || value === "||:" || value === ":||" || value === "||") return null;
  if (value === "N.C." || value === "NC") return value;
  // A bare dot is a chord continuation/hold marker in several ChordPro sources.
  if (value === ".") return value;
  if (/^[A-G](?:#|b)?[A-Za-z0-9+#°øsusmajmin()/.-]*$/.test(value)) return value;
  return null;
}

export interface LineRenderOptions {
  markdown?: boolean;
  splitWords?: boolean;
  bibleVerseNumbers?: boolean;
}

function applyInlineMarkdown(html: string): string {
  return html
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/__([^_]+)__/g, "<strong>$1</strong>")
    .replace(/~~([^~]+)~~/g, "<s>$1</s>")
    .replace(/==([^=]+)==/g, "<mark>$1</mark>")
    .replace(/(^|[^*])\*([^*\s][^*]*?)\*/g, "$1<em>$2</em>");
}

function renderPlainTextSegment(value: string, bibleVerseNumbers = false): string {
  if (!bibleVerseNumbers) return escapeHtml(value);
  // Bible paragraph imports keep their verse numbers as lightweight markup.
  // Only the exact marker emitted by formatBibleVerses is allowed through.
  const parts: string[] = [];
  const re = /<sup class="sm-bible-verse">(\d{1,3})<\/sup>/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(value))) {
    parts.push(escapeHtml(value.slice(last, match.index)));
    parts.push(`<sup class="sm-bible-verse">${match[1]}</sup>`);
    last = match.index + match[0].length;
  }
  parts.push(escapeHtml(value.slice(last)));
  return parts.join("");
}

const SPLIT_SENTINEL = "\uE000";

function wrapSplitMarkers(value: string): string {
  // SongSelect can place the split marker between words, after a chord, or
  // before a chord. Chord tokens are replaced by a non-space sentinel while
  // this runs, so a marker next to a chord is still treated as a syllable
  // split. Plain hyphens such as "well-known" are left alone.
  return value
    .replace(
      /(\s+)(?=(?:\uE000\s*)+-\s*)/g,
      '<span class="lyric-split">$1</span>',
    )
    .replace(
      /(?<=\S)(\s+-\s+)(?=\S)|(?<=\uE000)(\s*-\s*)(?=\S)|(?<=\S)(\s+-\s*)(?=\uE000)/g,
      (marker) => `<span class="lyric-split">${marker}</span>`,
    );
}

export function renderLine(
  text: string,
  semitones: number,
  options: LineRenderOptions = {},
): string {
  const parts: string[] = [];
  const chords: string[] = [];
  let last = 0;
  const re = /\[([^\]]+)\]/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    parts.push(renderPlainTextSegment(text.slice(last, match.index), options.bibleVerseNumbers));
    const token = match[1].trim();
    const chord = chordToken(token);
    if (chord) {
      const shown = escapeHtml(transposeChord(chord, semitones));
      chords.push(`<span class="chord" data-chord="${shown}">${shown}</span>`);
      parts.push(SPLIT_SENTINEL);
    } else {
      parts.push(escapeHtml(`[${token}]`));
    }
    last = match.index + match[0].length;
  }
  parts.push(renderPlainTextSegment(text.slice(last), options.bibleVerseNumbers));
  let html = parts.join("");
  if (options.markdown) html = applyInlineMarkdown(html);
  if (options.splitWords) html = wrapSplitMarkers(html);
  let chordIndex = 0;
  return html.replace(/\uE000/g, () => chords[chordIndex++] ?? "");
}

function normalize(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function sectionAliases(label: string): string[] {
  const key = normalize(label);
  const aliases = new Set([key]);
  const verse = key.match(/^v(?:erse)?(\d*)([a-z]?)$/);
  if (verse) {
    aliases.add(`v${verse[1] ?? ""}${verse[2] ?? ""}`);
    aliases.add(`verse${verse[1] ?? ""}${verse[2] ?? ""}`);
  }
  const chorus = key.match(/^c(?:h?orus)?(\d*)([a-z]?)$/);
  if (chorus) {
    aliases.add(`c${chorus[1] ?? ""}${chorus[2] ?? ""}`);
    aliases.add(`chorus${chorus[1] ?? ""}${chorus[2] ?? ""}`);
  }
  const bridge = key.match(/^b(?:ridge)?(\d*)([a-z]?)$/);
  if (bridge) {
    aliases.add(`b${bridge[1] ?? ""}${bridge[2] ?? ""}`);
    aliases.add(`bridge${bridge[1] ?? ""}${bridge[2] ?? ""}`);
  }
  const prechorus = key.match(/^(?:prechorus|pc|pre|p)(\d*)([a-z]?)$/);
  if (prechorus) {
    const suffix = `${prechorus[1] ?? ""}${prechorus[2] ?? ""}`;
    aliases.add(`p${suffix}`);
    aliases.add(`pc${suffix}`);
    aliases.add(`pre${suffix}`);
    aliases.add(`prechorus${suffix}`);
  }
  const intro = key.match(/^(?:intro|in|i)(\d*)([a-z]?)$/);
  if (intro) {
    const suffix = `${intro[1] ?? ""}${intro[2] ?? ""}`;
    aliases.add(`i${suffix}`);
    aliases.add(`in${suffix}`);
    aliases.add(`intro${suffix}`);
  }
  if (key === "t" || key === "tr" || key === "turnaround" || key === "turn") {
    aliases.add("turnaround");
    aliases.add("tr");
  }
  const ending = key.match(/^(?:ending|end|e)(\d*)([a-z]?)$/);
  if (ending) {
    const suffix = `${ending[1] ?? ""}${ending[2] ?? ""}`;
    aliases.add(`e${suffix}`);
    aliases.add(`end${suffix}`);
    aliases.add(`ending${suffix}`);
  }
  const outro = key.match(/^(?:outro|out|o)(\d*)([a-z]?)$/);
  if (outro) {
    const suffix = `${outro[1] ?? ""}${outro[2] ?? ""}`;
    aliases.add(`o${suffix}`);
    aliases.add(`out${suffix}`);
    aliases.add(`outro${suffix}`);
  }
  if (["int", "instr", "inst", "instrumental"].includes(key)) {
    aliases.add("int");
    aliases.add("instrumental");
  }
  const compact = suggestSongPageId(label);
  if (compact) aliases.add(normalize(compact));
  return [...aliases];
}

function orderBlocks(blocks: Block[], verseOrder: string | null | undefined): Block[] {
  const tokens = parseVerseOrder(verseOrder);
  if (!tokens.length) return blocks;

  const exact = new Map<string, Block[]>();
  const alias = new Map<string, Block[]>();
  const addTo = (map: Map<string, Block[]>, key: string, block: Block) => {
    const list = map.get(key) ?? [];
    if (!list.includes(block)) list.push(block);
    map.set(key, list);
  };
  for (const block of blocks) {
    if (!block.section) continue;
    addTo(exact, normalize(block.section), block);
    for (const key of sectionAliases(block.section)) addTo(alias, key, block);
  }

  const ordered: Block[] = [];
  const used = new Set<Block>();
  for (const token of tokens) {
    const normalized = normalize(token);
    const candidates = exact.get(normalized) ?? alias.get(normalized);
    if (!candidates?.length) continue;
    // Prefer an unused copy when the same label occurs more than once. Falling
    // back to the first copy keeps repeated sections working when the lyrics
    // contain a single block for that label.
    const block = candidates.find((candidate) => !used.has(candidate)) ?? candidates[0];
    ordered.push(block);
    used.add(block);
  }
  for (const block of blocks) {
    if (!used.has(block)) ordered.push(block);
  }
  return ordered.length ? ordered : blocks;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export interface RenderOptions {
  maxLines?: number;
  maxWords?: number;
  smartPageSplits?: boolean;
  smartWrapMinWords?: number;
  smartWrapModules?: SmartWrapModule[];
  smartWrapModule?: SmartWrapModule;
  textScale?: number;
  pageSplits?: PageSplitSettings;
}

interface PaginationMetrics {
  maxLines: number;
  charsPerLine: number;
  autoLines: number;
}

function paginationMetrics(textScale: number, maxLines: number, smart: boolean): PaginationMetrics {
  // Estimate a 1920×1080 landscape frame with a ~4.2vw main/two-thirds font.
  const fontPx = 82 * clamp(textScale, 0.5, 2.5);
  const charsPerLine = clamp(Math.floor(1610 / (fontPx * 0.52)), 18, 110);
  const autoLines = clamp(Math.floor(780 / (fontPx * 1.2)), 1, 30);
  return {
    maxLines: smart ? Math.min(maxLines, autoLines) : maxLines,
    charsPerLine,
    autoLines,
  };
}

function countWords(text: string): number {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

function countWrapWords(text: string): number {
  return text
    .trim()
    .split(/\s+/)
    .filter((token) => /[a-z0-9]/i.test(token)).length;
}

const BIBLE_VERSE_MARKER_RE = /<sup class="sm-bible-verse">(\d{1,3})<\/sup>/g;
const BIBLE_VERSE_TOKEN_RE = /\uE100(\d{1,3})\uE101/g;

function protectBibleVerseMarkers(value: string): string {
  return value.replace(BIBLE_VERSE_MARKER_RE, (_match, number: string) => `\uE100${number}\uE101`);
}

function restoreBibleVerseMarkers(value: string): string {
  return value.replace(
    BIBLE_VERSE_TOKEN_RE,
    (_match, number: string) => `<sup class="sm-bible-verse">${number}</sup>`,
  );
}

function visibleTextLength(value: string): number {
  return value
    .replace(BIBLE_VERSE_MARKER_RE, "")
    .replace(BIBLE_VERSE_TOKEN_RE, "")
    .length;
}

function wordUnits(text: string): string[] {
  const words = protectBibleVerseMarkers(text).trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];

  // Keep SongSelect-style "sat - is - fied" sequences together so a line wrap
  // never separates the " - " marker from the following syllable.
  const units: string[] = [];
  for (let index = 0; index < words.length; ) {
    const word = words[index];
    // A Bible verse number is markup, so keep it with the first word of its
    // verse instead of wrapping it onto a line of its own.
    if (/^\uE100\d{1,3}\uE101$/.test(word) && index + 1 < words.length) {
      units.push(`${word} ${words[index + 1]}`);
      index += 2;
      continue;
    }
    if (index + 2 < words.length && words[index + 1] === "-") {
      let unit = words[index];
      index += 1;
      while (index + 1 < words.length && words[index] === "-") {
        unit += ` - ${words[index + 1]}`;
        index += 2;
      }
      units.push(unit);
    } else {
      units.push(words[index]);
      index += 1;
    }
  }
  return units;
}

function wrapIntoLine(
  text: string,
  startLine = "",
  startWidth = 0,
  maxChars = 80,
): { lines: string[]; line: string; width: number } {
  const units = wordUnits(text);
  const lines: string[] = [];
  let current = startLine;
  let currentWidth = startWidth;
  for (const unit of units) {
    const unitWidth = visibleTextLength(unit);
    if (!current) {
      current = unit;
      currentWidth = unitWidth;
    } else if (currentWidth + 1 + unitWidth <= maxChars) {
      current += ` ${unit}`;
      currentWidth += 1 + unitWidth;
    } else {
      lines.push(current);
      current = unit;
      currentWidth = unitWidth;
    }
  }
  return {
    lines: lines.map(restoreBibleVerseMarkers),
    line: restoreBibleVerseMarkers(current),
    width: currentWidth,
  };
}

function wrapWords(text: string, maxChars: number): string[] {
  const wrapped = wrapIntoLine(text, "", 0, maxChars);
  if (wrapped.line) return [...wrapped.lines, wrapped.line];
  return wrapped.lines.length ? wrapped.lines : [""];
}

function splitSentences(text: string): string[] {
  const matches = text.match(/[^.!?…]+(?:[.!?…]+["'”’)\]]*|$)/g);
  const sentences = (matches ?? [text])
    .map((sentence) => sentence.trim())
    .filter(Boolean);
  return sentences.length ? sentences : [text];
}

interface PageSegment {
  text: string;
  words: number;
  sourceLine: number;
}

interface PackedPage {
  segments: PageSegment[];
}

interface PaginateContext {
  pageOffset: number;
  blockIndex: number;
  segmentIndex: number;
  maxLinesLimit: number;
  splitControls: PageSplitSettings;
}

interface LocatorBase {
  blockIndex: number;
  segmentIndex: number;
}

const CONJUNCTION_WORDS = new Set([
  "and", "so", "then", "but", "for", "yet", "or", "nor", "now", "when",
  "while", "because", "therefore", "also", "however", "though", "although",
  "since", "as", "if", "else", "until", "unless", "after", "before", "once",
  "where", "what", "who", "why", "how", "this", "that", "these", "those",
  "there", "here", "let", "may", "might", "oh", "yeah", "amen",
]);

const WEAK_LINE_ENDINGS = new Set([
  "a", "an", "the", "and", "or", "but", "of", "to", "in", "on", "at", "for",
  "with", "from", "by", "as", "is", "are", "was", "were", "be", "been",
]);

function splitMode(value: unknown): PageSplitMode {
  return typeof value === "string" && (PAGE_SPLIT_MODES as readonly string[]).includes(value)
    ? (value as PageSplitMode)
    : "logical";
}

function stripLineMarkup(text: string): string {
  return text
    .replace(/\[[^\]]*\]/g, "")
    .replace(/<[^>]*>/g, "")
    .replace(/[*_=~`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Score a preferred break between two output lines. Punctuation at the end of
 * the previous line and a capitalised or conjunction-like next line are better
 * places to turn a page than an arbitrary line boundary.
 */
function pageBreakScore(segments: PageSegment[], breakIndex: number): number {
  const previous = stripLineMarkup(segments[breakIndex - 1]?.text ?? "");
  const next = stripLineMarkup(segments[breakIndex]?.text ?? "");
  if (!previous || !next) return 0;
  let score = 0;
  if (/[.!?…]["'”’)\]]*$/.test(previous)) score += 10;
  else if (/;["'”’)\]]*$/.test(previous)) score += 7;
  else if (/,["'”’)\]]*$/.test(previous)) score += 6;
  else if (/:["'”’)\]]*$/.test(previous)) score += 4;

  const previousWord = previous.split(/\s+/).pop()?.toLowerCase() ?? "";
  if (WEAK_LINE_ENDINGS.has(previousWord)) score -= 3;

  const firstWordRaw = next.split(/\s+/)[0] ?? "";
  const firstWord = firstWordRaw.replace(/^[^A-Za-z0-9']+|[^A-Za-z0-9']+$/g, "");
  if (/^[A-Z]/.test(firstWord)) score += 3;
  if (CONJUNCTION_WORDS.has(firstWord.toLowerCase())) score += 6;
  return score;
}

function packFill(
  segments: PageSegment[],
  metrics: PaginationMetrics,
  maxWords: number,
  isExpanded: (pageOrdinal: number) => boolean,
): PackedPage[] {
  const pages: PackedPage[] = [];
  let current: PageSegment[] = [];
  let words = 0;

  const flush = () => {
    if (!current.length) return;
    pages.push({ segments: current });
    current = [];
    words = 0;
  };

  for (const segment of segments) {
    if (words > 0 && words + segment.words > maxWords) flush();
    if (!isExpanded(pages.length) && current.length >= metrics.maxLines) flush();
    current.push(segment);
    words += segment.words;
    if (words >= maxWords) flush();
  }
  flush();
  return pages;
}

function packBalanced(
  segments: PageSegment[],
  metrics: PaginationMetrics,
  maxWords: number,
  isExpanded: (pageOrdinal: number) => boolean,
): PackedPage[] {
  if (!segments.length) return [];
  const totalPages = packFill(segments, metrics, maxWords, isExpanded).length;
  if (totalPages <= 1) return packFill(segments, metrics, maxWords, isExpanded);
  const pages: PackedPage[] = [];
  let index = 0;
  for (let pageOrdinal = 0; pageOrdinal < totalPages && index < segments.length; pageOrdinal += 1) {
    const remainingPages = totalPages - pageOrdinal;
    const remainingSegments = segments.length - index;
    const expanded = isExpanded(pageOrdinal);
    let target = Math.ceil(remainingSegments / remainingPages);
    if (!expanded) target = Math.min(target, metrics.maxLines);
    const current: PageSegment[] = [];
    let words = 0;
    while (index < segments.length && current.length < target) {
      const segment = segments[index];
      if (!expanded && current.length > 0 && words + segment.words > maxWords) break;
      current.push(segment);
      words += segment.words;
      index += 1;
    }
    if (current.length) pages.push({ segments: current });
  }
  if (index < segments.length) {
    const base = pages.length;
    pages.push(
      ...packFill(segments.slice(index), metrics, maxWords, (ordinal) =>
        isExpanded(base + ordinal),
      ),
    );
  }
  return pages;
}

interface LogicalState {
  score: number;
  sizes: number[];
}

function compareLogicalState(a: LogicalState, b: LogicalState): number {
  if (a.score !== b.score) return a.score - b.score;
  const length = Math.min(a.sizes.length, b.sizes.length);
  for (let index = 0; index < length; index += 1) {
    if (a.sizes[index] !== b.sizes[index]) return a.sizes[index] - b.sizes[index];
  }
  return 0;
}

function packLogical(
  segments: PageSegment[],
  metrics: PaginationMetrics,
  maxWords: number,
  isExpanded: (pageOrdinal: number) => boolean,
): PackedPage[] {
  const count = segments.length;
  if (!count) return [];
  const prefixWords = new Array<number>(count + 1).fill(0);
  for (let index = 0; index < count; index += 1) {
    prefixWords[index + 1] = prefixWords[index] + segments[index].words;
  }
  const states: Array<Array<LogicalState | undefined>> = Array.from(
    { length: count + 1 },
    () => new Array<LogicalState | undefined>(count + 1).fill(undefined),
  );
  states[0][0] = { score: 0, sizes: [] };
  let best: LogicalState | null = null;
  for (let pageOrdinal = 0; pageOrdinal < count; pageOrdinal += 1) {
    const expanded = isExpanded(pageOrdinal);
    for (let start = 0; start < count; start += 1) {
      const state = states[pageOrdinal][start];
      if (!state) continue;
      for (let end = start + 1; end <= count; end += 1) {
        const lines = end - start;
        if (!expanded && lines > metrics.maxLines) break;
        const words = prefixWords[end] - prefixWords[start];
        if (lines > 1 && words > maxWords) break;
        const scoreAdd = end < count ? pageBreakScore(segments, end) : 0;
        const next: LogicalState = {
          score: state.score + scoreAdd,
          sizes: [...state.sizes, lines],
        };
        const existing = states[pageOrdinal + 1][end];
        if (!existing || compareLogicalState(next, existing) > 0) {
          states[pageOrdinal + 1][end] = next;
        }
      }
    }
    if (states[pageOrdinal + 1][count]) {
      best = states[pageOrdinal + 1][count]!;
      break;
    }
  }
  const sizes = best?.sizes ?? [1];
  const pages: PackedPage[] = [];
  let index = 0;
  for (const size of sizes) {
    const slice = segments.slice(index, index + size);
    if (slice.length) pages.push({ segments: slice });
    index += size;
  }
  if (index < segments.length) {
    const base = pages.length;
    pages.push(
      ...packFill(segments.slice(index), metrics, maxWords, (ordinal) =>
        isExpanded(base + ordinal),
      ),
    );
  }
  return pages;
}

function segmentsForBlock(
  block: Block,
  metrics: PaginationMetrics,
  shouldSmartWrap: boolean,
  smartWrapMinWords: number,
): PageSegment[] {
  const segments: PageSegment[] = [];
  for (const [sourceLine, line] of block.lines.entries()) {
    const parts =
      shouldSmartWrap && countWrapWords(line.text) >= smartWrapMinWords
        ? wrapWords(line.text, metrics.charsPerLine)
        : [line.text];
    for (const text of parts) {
      segments.push({ text, words: countWords(text), sourceLine });
    }
  }
  return segments;
}

function packedToBlocks(
  packed: PackedPage[],
  locatorBase: LocatorBase,
): Block[] {
  return packed.map((page) => {
    const sourceLines = page.segments.map((segment) => segment.sourceLine);
    const lineStart = sourceLines.length ? Math.min(...sourceLines) : 0;
    const lineEnd = sourceLines.length ? Math.max(...sourceLines) + 1 : lineStart + 1;
    return {
      section: null,
      lines: page.segments.map((segment) => ({ text: segment.text })),
      hardBreakAfter: false,
      locator: { ...locatorBase, lineStart, lineEnd },
    };
  });
}

/**
 * Pack Bible text a sentence at a time. The page is flushed before a sentence
 * only when the whole sentence would not fit, so a page boundary normally lands
 * between sentences rather than through the middle of one.
 */
function paginateSentenceBlock(
  block: Block,
  metrics: PaginationMetrics,
  maxWords: number,
  isExpanded: (pageOrdinal: number) => boolean,
  locatorBase: LocatorBase,
): Block[] {
  const pages: Block[] = [];
  let pageLines: string[] = [];
  let pageSources: number[] = [];
  let pageWords = 0;
  let section = block.section;
  let currentLine = "";
  let currentWidth = 0;
  let currentSource = 0;
  let currentLineSource: number | null = null;

  const pushLine = () => {
    if (!currentLine) return;
    pageLines.push(currentLine);
    pageSources.push(currentLineSource ?? currentSource);
    currentLine = "";
    currentWidth = 0;
    currentLineSource = null;
  };

  const flush = () => {
    pushLine();
    if (!pageLines.length) return;
    const lineStart = Math.min(...pageSources);
    const lineEnd = Math.max(...pageSources) + 1;
    pages.push({
      section,
      lines: pageLines.map((text) => ({ text })),
      hardBreakAfter: false,
      locator: { ...locatorBase, lineStart, lineEnd },
    });
    section = null;
    pageLines = [];
    pageSources = [];
    pageWords = 0;
  };

  const addSegment = (segment: string, sourceLine: number) => {
    const words = countWords(segment);
    if (pageWords > 0 && pageWords + words > maxWords) flush();
    if (!isExpanded(pages.length) && pageLines.length >= metrics.maxLines) flush();
    pageLines.push(segment);
    pageSources.push(sourceLine);
    pageWords += words;
    if (pageWords >= maxWords) flush();
  };

  for (const [sourceIndex, sourceLine] of block.lines.entries()) {
    currentSource = sourceIndex;
    if (!sourceLine.text.trim()) {
      pushLine();
      continue;
    }
    for (const sentence of splitSentences(sourceLine.text)) {
      const words = countWords(sentence);
      const simulated = wrapIntoLine(
        sentence,
        currentLine,
        currentWidth,
        metrics.charsPerLine,
      );
      const resultingLines =
        pageLines.length + simulated.lines.length + (simulated.line ? 1 : 0);
      if (
        (pageLines.length > 0 || currentLine) &&
        ((!isExpanded(pages.length) && resultingLines > metrics.maxLines) ||
          pageWords + words > maxWords)
      ) {
        flush();
      }

      const wrapped = wrapIntoLine(
        sentence,
        currentLine,
        currentWidth,
        metrics.charsPerLine,
      );
      const resultingAfterFlush =
        pageLines.length + wrapped.lines.length + (wrapped.line ? 1 : 0);
      if (
        (!isExpanded(pages.length) && resultingAfterFlush > metrics.maxLines) ||
        pageWords + words > maxWords
      ) {
        // The sentence cannot fit on an empty page. Fall back to splitting its
        // wrapped lines so a very long sentence cannot overflow the output.
        for (const line of wrapWords(sentence, metrics.charsPerLine)) {
          addSegment(line, sourceIndex);
        }
        continue;
      }

      for (const line of wrapped.lines) {
        pageLines.push(line);
        pageSources.push(sourceIndex);
      }
      if (wrapped.line) {
        if (!currentLine) currentLineSource = sourceIndex;
        currentLine = wrapped.line;
        currentWidth = wrapped.width;
      }
      pageWords += words;
      if (pageWords >= maxWords) flush();
    }
    pushLine();
  }
  flush();
  return pages;
}

function paginateBlock(
  block: Block,
  options: RenderOptions,
  context: PaginateContext,
): Block[] {
  const maxLines = Math.max(1, options.maxLines ?? 4);
  const maxWords = Math.max(1, options.maxWords ?? 90);
  const smart = options.smartPageSplits !== false;
  const metrics = paginationMetrics(options.textScale ?? 1, maxLines, smart);
  const smartWrapMinWords = clamp(Math.floor(options.smartWrapMinWords ?? 15), 1, 100);
  const smartWrapModules = options.smartWrapModules ?? [...SMART_WRAP_MODULES];
  const shouldSmartWrap =
    smartWrapModules.includes(options.smartWrapModule ?? "text");
  const splitControls = context.splitControls;
  const mode = splitMode(splitControls[String(context.pageOffset)]?.mode);
  const isExpanded = (pageOrdinal: number) =>
    splitControls[String(context.pageOffset + pageOrdinal)]?.expanded === true;
  const locatorBase: LocatorBase = {
    blockIndex: context.blockIndex,
    segmentIndex: context.segmentIndex,
  };

  // A line containing exactly [---] is a preferred split point. It only takes
  // effect when the block is longer than the effective lines/page limit.
  const splitHint = "[---]";
  let workingBlock = block;
  if (block.lines.some((line) => line.text.trim() === splitHint)) {
    const contentLines = block.lines.filter(
      (line) => line.text.trim() !== splitHint,
    );
    if (contentLines.length > metrics.maxLines) {
      const segments: Block[] = [];
      let segmentStart = 0;
      for (let index = 0; index < block.lines.length; index += 1) {
        if (block.lines[index].text.trim() !== splitHint) continue;
        const lines = block.lines
          .slice(segmentStart, index)
          .filter((line) => line.text.trim() !== splitHint);
        if (lines.length) {
          segments.push({
            section: segments.length === 0 ? block.section : null,
            lines,
            hardBreakAfter: false,
          });
        }
        segmentStart = index + 1;
      }
      const tail = block.lines
        .slice(segmentStart)
        .filter((line) => line.text.trim() !== splitHint);
      if (tail.length) {
        segments.push({
          section: segments.length === 0 ? block.section : null,
          lines: tail,
          hardBreakAfter: false,
        });
      }
      if (segments.length > 1) {
        const combined: Block[] = [];
        let offset = context.pageOffset;
        let segmentIndex = context.segmentIndex;
        for (const segment of segments) {
          const pages = paginateBlock(segment, options, {
            ...context,
            pageOffset: offset,
            segmentIndex,
          });
          combined.push(...pages);
          offset += pages.length;
          segmentIndex += 1;
        }
        return combined;
      }
    }
    workingBlock = { ...block, lines: contentLines };
  }

  let pageBlocks: Block[];
  if (smart && shouldSmartWrap && options.smartWrapModule === "bible" && mode !== "balanced") {
    pageBlocks = paginateSentenceBlock(
      workingBlock,
      metrics,
      maxWords,
      isExpanded,
      locatorBase,
    );
    if (pageBlocks.length && workingBlock.section) pageBlocks[0].section = workingBlock.section;
  } else {
    const segments = segmentsForBlock(
      workingBlock,
      metrics,
      shouldSmartWrap,
      smartWrapMinWords,
    );
    const packed =
      mode === "balanced"
        ? packBalanced(segments, metrics, maxWords, isExpanded)
        : mode === "logical"
          ? packLogical(segments, metrics, maxWords, isExpanded)
          : packFill(segments, metrics, maxWords, isExpanded);
    pageBlocks = packedToBlocks(packed, locatorBase);
    if (pageBlocks.length) {
      pageBlocks[0].section = workingBlock.section;
    }
  }

  const controlsInRange = Object.keys(splitControls).some((key) => {
    if (!/^\d+$/.test(key)) return false;
    const index = Number(key);
    return index >= context.pageOffset && index < context.pageOffset + pageBlocks.length;
  });
  if (pageBlocks.length > 1 || controlsInRange) {
    const pageCount = pageBlocks.length;
    pageBlocks = pageBlocks.map((page, pageIndex) => ({
      ...page,
      split: {
        groupIndex: context.pageOffset,
        pageNumber: pageIndex + 1,
        pageCount,
        mode,
        expanded: isExpanded(pageIndex),
        maxLines: context.maxLinesLimit,
      },
    }));
  }
  return pageBlocks;
}

export function buildPages(
  item: RenderItem,
  liveTranspose = 0,
  options: RenderOptions = {},
): LivePage[] {
  const base = item.transpose || 0;
  const keyShift = keyDelta(item.key ?? null, item.keyOverride ?? null);
  const semitones = base + liveTranspose + keyShift;
  const maxLines = Math.max(1, options.maxLines ?? item.maxLines ?? 4);
  const renderOptions: RenderOptions = {
    ...options,
    maxLines,
    maxWords: Math.max(1, options.maxWords ?? 90),
    smartPageSplits: options.smartPageSplits !== false,
    smartWrapMinWords: Math.max(1, options.smartWrapMinWords ?? 15),
    smartWrapModules: options.smartWrapModules ?? [...SMART_WRAP_MODULES],
    smartWrapModule:
      item.kind === "song"
        ? "songs"
        : item.kind === "bible" ||
            (item.kind === "text" && item.contentSource === "bible")
          ? "bible"
          : "text",
    textScale: options.textScale ?? 1,
    pageSplits: options.pageSplits ?? item.pageSplits ?? {},
  };

  if (item.kind === "tarp") {
    // Tarp display rendering is the next Tarp implementation section.
    return [];
  }

  if (
    item.kind === "bible" &&
    item.cachedPages?.length &&
    (item.cachedPagesMaxLines == null || item.cachedPagesMaxLines === maxLines)
  ) {
    return item.cachedPages.map((page, index) => ({
      index,
      section: page.section ?? null,
      html: page.html,
      source: page.source ?? null,
      format: page.format ?? "text",
    }));
  }

  if (item.kind === "video") {
    const relative = (item.content ?? "").trim();
    if (!relative) {
      return [{ index: 0, section: null, html: "" }];
    }
    const url = `/display/videos/file?path=${encodeURIComponent(relative)}&token=${encodeURIComponent(OUTPUT_TOKEN)}`;
    const rotation = item.rotation ?? 0;
    const rotationAttrs = rotation
      ? ` data-rotation="${rotation}" style="transform:rotate(${rotation}deg)"`
      : "";
    return [
      {
        index: 0,
        section: null,
        html: `<div class="slide-video fit-${item.imageFit ?? "scale"}"${rotationAttrs}><video src="${escapeHtml(url)}" playsinline preload="auto"></video><div class="video-title">${escapeHtml(item.title)}</div></div>`,
        source: relative,
      },
    ];
  }

  if (item.kind === "image" || item.kind === "image_list") {
    const fit =
      item.imageFit === "actual" || item.imageFit === "crop" || item.imageFit === "stretch"
        ? item.imageFit
        : "scale";
    const rotation = item.rotation ?? 0;
    const rotationAttrs = rotation
      ? ` data-rotation="${rotation}" style="transform:rotate(${rotation}deg)"`
      : "";
    const imagePage = (relative: string, index: number, title: string): LivePage => {
      const url = `/display/images/file?path=${encodeURIComponent(relative)}&token=${encodeURIComponent(OUTPUT_TOKEN)}`;
      return {
        index,
        section: null,
        html: `<div class="slide-image fit-${fit}"${rotationAttrs}><img src="${escapeHtml(url)}" alt="${escapeHtml(title)}" /></div>`,
      };
    };
    if (item.kind === "image") {
      const relative = (item.content ?? "").trim();
      return relative ? [imagePage(relative, 0, item.title)] : [{ index: 0, section: null, html: "" }];
    }
    const list = parseImageListContent(item.content);
    if (!list) return [{ index: 0, section: null, html: "" }];
    return list.images.map((relative, index) =>
      imagePage(relative, index, relative.split("/").pop() || item.title),
    );
  }

  let blocks: Block[];
  let pageFormat: TextFormat | null = null;
  if (item.kind === "text" || item.kind === "bible") {
    const parsed = parseTextContent(item.content ?? "");
    const format = item.format ?? parsed.format;
    pageFormat = format;
    const align = item.textAlign === "center" ? "center" : "left";
    if (format !== "text") {
      const chunks = parsed.body
        .split(PAGE_BREAK_RE)
        .map((chunk) => chunk.trim())
        .filter(Boolean);
      return chunks.map((chunk, index) => ({
        index,
        section: null,
        html: `<div class="text-html" style="text-align:${align}">${renderRichText(chunk, format)}</div>`,
        source: chunk,
        format,
      }));
    }
    blocks = parsed.body
      .split(PAGE_BREAK_RE)
      .flatMap((segment) => parseText(segment));
  } else {
    blocks = (item.lyrics ?? "")
      .split(PAGE_BREAK_RE)
      .flatMap((segment) => orderBlocks(parseSong(segment), item.verseOrder));
  }

  const splitControls = renderOptions.pageSplits ?? {};
  const pages: Block[] = [];
  let pageOffset = 0;
  for (const [blockIndex, block] of blocks.entries()) {
    const result = paginateBlock(block, renderOptions, {
      pageOffset,
      blockIndex,
      segmentIndex: 0,
      maxLinesLimit: maxLines,
      splitControls,
    });
    pages.push(...result);
    pageOffset += result.length;
  }

  return pages.map((block, index) => {
    const lines = block.lines
      .map(
        (line) =>
          `<div class="line">${renderLine(line.text, semitones, {
            markdown: item.kind === "song" && Boolean(item.lyricsMarkdown),
            splitWords: item.kind === "song",
            bibleVerseNumbers:
              item.kind === "bible" ||
              (item.kind === "text" && item.contentSource === "bible"),
          })}</div>`,
      )
      .join("");
    const label = block.section
      ? `<div class="section-label">${escapeHtml(block.section)}</div>`
      : "";
    const alignStyle =
      item.kind === "text" || item.kind === "bible"
        ? ` style="text-align:${item.textAlign === "center" ? "center" : "left"}"`
        : "";
    const sourceLines = block.lines.map((line) => line.text);
    const source =
      item.kind === "song" && block.section
        ? `[${block.section}]\n${sourceLines.join("\n")}`
        : sourceLines.join("\n");
    return {
      index,
      section: block.section,
      html: `<div class="slide-inner"${alignStyle}>${label}${lines}</div>`,
      source,
      ...(pageFormat ? { format: pageFormat } : {}),
      ...(block.locator ? { locator: block.locator } : {}),
      ...(block.split ? { split: block.split } : {}),
    };
  });
}

/**
 * Render one operator-edited page from its raw lyric/text source. The result
 * is deliberately kept to a single page: page overrides replace one page and
 * must not reflow the rest of the item.
 */
export function renderPageSource(
  item: RenderItem,
  source: string,
  liveTranspose = 0,
  formatOverride?: TextFormat | null,
): { html: string; section: string | null } {
  const base = item.transpose || 0;
  const keyShift = keyDelta(item.key ?? null, item.keyOverride ?? null);
  const semitones = base + liveTranspose + keyShift;
  const align = item.textAlign === "center" ? "center" : "left";
  const parsedText = parseTextContent(item.content ?? "");
  const format = formatOverride ?? item.format ?? parsedText.format;

  if (item.kind === "text" || item.kind === "bible" || item.kind === "song") {
    if (format !== "text") {
      return {
        section: null,
        html: `<div class="text-html" style="text-align:${align}">${renderRichText(source, format)}</div>`,
      };
    }
  }

  if (item.kind === "text" || item.kind === "bible") {
    const lines = parseText(source)
      .flatMap((block) => block.lines)
      .map(
        (line) =>
          `<div class="line">${renderLine(line.text, semitones, {
            markdown: false,
            splitWords: false,
            bibleVerseNumbers:
              item.kind === "bible" || item.contentSource === "bible",
          })}</div>`,
      )
      .join("");
    return {
      section: null,
      html: `<div class="slide-inner" style="text-align:${align}">${lines}</div>`,
    };
  }

  const blocks = parseSong(source);
  const section = blocks.find((block) => block.section)?.section ?? null;
  const lines = blocks
    .flatMap((block) => block.lines)
    .map(
      (line) =>
        `<div class="line">${renderLine(line.text, semitones, {
          markdown: Boolean(item.lyricsMarkdown),
          splitWords: true,
          bibleVerseNumbers: false,
        })}</div>`,
    )
    .join("");
  const label = section
    ? `<div class="section-label">${escapeHtml(section)}</div>`
    : "";
  return {
    section,
    html: `<div class="slide-inner">${label}${lines}</div>`,
  };
}
