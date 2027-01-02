import type {
  SongAlternative,
  SongDuplicateCandidate,
  SongDuplicateGroup,
  SongMatchSummary,
  SongTitleFilterMode,
} from "@sm/shared";

export interface MatchingSongRow {
  id: string;
  title: string;
  alternate_titles: string | null;
  author: string | null;
  copyright: string | null;
  ccli: string | null;
  key: string | null;
  lyrics: string;
  verse_order: string | null;
  lyrics_markdown: number;
  priority: number;
  source?: string | null;
  different_from_ids?: string | null;
  created_at: string;
  updated_at: string;
}

export interface SongMatch {
  song: MatchingSongRow;
  score: number;
  reasons: string[];
}

export interface SongTitleFilter {
  value: string;
  mode: SongTitleFilterMode;
}

export function filterSongTitle(
  value: string,
  filter?: SongTitleFilter | null,
): string {
  const pattern = filter?.value?.trim();
  if (!pattern) return value;
  try {
    if (filter?.mode === "regex") {
      const delimited = pattern.match(/^\/(.*)\/([a-z]*)$/i);
      const expression = delimited
        ? new RegExp(delimited[1], delimited[2])
        : new RegExp(pattern, "gi");
      const replaced = value.replace(expression, " ").replace(/\s+/g, " ").trim();
      return replaced || value;
    }
    const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // Text mode is a suffix marker: "OH" removes a trailing OH, not an OH
    // occurring inside the real title.
    const replaced = value
      .replace(
        new RegExp(
          `[\\s\\-–—_,;:()\\[\\]]*${escaped}[\\s\\-–—_,;:()\\[\\]]*$`,
          "i",
        ),
        "",
      )
      .trim();
    return replaced || value;
  } catch {
    return value;
  }
}

function normalize(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "for",
  "from",
  "in",
  "is",
  "it",
  "my",
  "of",
  "on",
  "the",
  "to",
  "with",
  "your",
]);

function titleWords(value: string): string[] {
  return (value.normalize("NFKD").toLowerCase().match(/[a-z0-9]+/g) ?? []).filter(
    (word) => word.length > 1 && !STOP_WORDS.has(word),
  );
}

function titleVariants(
  song: MatchingSongRow,
  titleFilter?: SongTitleFilter | null,
): Array<{ value: string; alternate: boolean }> {
  return [
    { value: filterSongTitle(song.title, titleFilter), alternate: false },
    ...(song.alternate_titles ?? "")
      .split(/[\n,]/)
      .map((value) => value.trim())
      .filter(Boolean)
      .map((value) => ({
        value: filterSongTitle(value, titleFilter),
        alternate: true,
      })),
  ];
}

function scoreTitle(
  target: string,
  targetWords: string[],
  value: string,
  alternate: boolean,
): { score: number; reason: string } | null {
  const normalized = normalize(value);
  if (!normalized) return null;
  const kind = alternate ? "Alternative title" : "Title";
  if (normalized === target) {
    return { score: 1000 + normalized.length, reason: `${kind} matches exactly` };
  }
  if (target.length >= 6 && normalized.length >= 6) {
    if (target.includes(normalized)) {
      return {
        score: 400 + normalized.length,
        reason: `${kind} is contained in the reference title`,
      };
    }
    if (normalized.includes(target)) {
      return {
        score: 300 + target.length,
        reason: `Reference title is contained in this ${kind.toLowerCase()}`,
      };
    }
  }
  const words = titleWords(value);
  if (!targetWords.length || !words.length) return null;
  const common = targetWords.filter((word) => words.includes(word));
  if (common.length < 2) return null;
  const ratio = common.length / Math.min(targetWords.length, words.length);
  if (ratio < 0.6) return null;
  return {
    score: Math.round(100 * ratio) + common.length,
    reason: `${common.length} shared title words`,
  };
}

export function findSongMatches(
  query: string,
  songs: MatchingSongRow[],
  limit = 10,
  titleFilter?: SongTitleFilter | null,
): SongMatch[] {
  const filteredQuery = filterSongTitle(query, titleFilter);
  const target = normalize(filteredQuery);
  if (!target) return [];
  const targetWords = titleWords(filteredQuery);
  const matches: SongMatch[] = [];
  for (const song of songs) {
    let bestScore = 0;
    const reasons = new Set<string>();
    for (const variant of titleVariants(song, titleFilter)) {
      const scored = scoreTitle(target, targetWords, variant.value, variant.alternate);
      if (!scored) continue;
      bestScore = Math.max(bestScore, scored.score);
      reasons.add(scored.reason);
    }
    if (bestScore > 0) matches.push({ song, score: bestScore, reasons: [...reasons] });
  }
  return matches
    .sort(
      (a, b) =>
        b.score - a.score ||
        (b.song.priority ?? 0) - (a.song.priority ?? 0) ||
        a.song.title.localeCompare(b.song.title),
    )
    .slice(0, limit);
}

function firstLines(lyrics: string): string {
  return lyrics
    .replace(/\r/g, "")
    .split("\n")
    .map((line) =>
      line
        .replace(/\[[^\]]*\]/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter((line) => line && !/^(verse|chorus|bridge|intro|outro|tag|ending|pre-chorus)\b/i.test(line))
    .slice(0, 4)
    .join("\n");
}

export function matchSummary(match: SongMatch): SongMatchSummary {
  const { song } = match;
  return {
    id: song.id,
    title: song.title,
    alternateTitles: song.alternate_titles,
    author: song.author,
    copyright: song.copyright,
    ccli: song.ccli,
    key: song.key,
    source: song.source ?? "manual",
    firstLines: firstLines(song.lyrics),
    score: match.score,
    priority: song.priority ?? 0,
    reasons: match.reasons,
  };
}

export function matchAlternative(match: SongMatch): SongAlternative {
  return {
    ...matchSummary(match),
    lyrics: match.song.lyrics,
    lyricsMarkdown: Boolean(match.song.lyrics_markdown),
    known: false,
  };
}

export function duplicateCandidate(
  song: MatchingSongRow,
  matchedReasons: string[] = [],
): SongDuplicateCandidate {
  return {
    id: song.id,
    title: song.title,
    alternateTitles: song.alternate_titles,
    author: song.author,
    copyright: song.copyright,
    ccli: song.ccli,
    key: song.key,
    lyrics: song.lyrics,
    lyricsMarkdown: Boolean(song.lyrics_markdown),
    priority: song.priority ?? 0,
    createdAt: song.created_at,
    updatedAt: song.updated_at,
    ...(matchedReasons.length ? { matchedReasons } : {}),
  };
}

export function findSongAlternatives(
  current: MatchingSongRow,
  songs: MatchingSongRow[],
  itemTitle?: string | null,
  limit = 12,
  knownIds: string[] = [],
  titleFilter?: SongTitleFilter | null,
): SongAlternative[] {
  const knownSet = new Set(knownIds.filter((id) => Boolean(id)));
  const currentDifferent = differentSongIds(current);
  const known = songs
    .filter((song) => song.id !== current.id && knownSet.has(song.id))
    .sort(
      (a, b) =>
        (b.priority ?? 0) - (a.priority ?? 0) ||
        a.title.localeCompare(b.title),
    )
    .map((song) => ({
      ...matchAlternative({
        song,
        score: 2000,
        reasons: ["Known alternative version"],
      }),
      known: true,
    }));

  const queries = [
    itemTitle?.trim(),
    current.title,
    ...(current.alternate_titles ?? "")
      .split(/[\n,]/)
      .map((value) => value.trim())
      .filter(Boolean),
  ].filter((value): value is string => Boolean(value));
  const byId = new Map<string, SongMatch>();
  for (const query of queries) {
    for (const match of findSongMatches(query, songs, limit, titleFilter)) {
      if (match.song.id === current.id) continue;
      if (knownSet.has(match.song.id)) continue;
      if (currentDifferent.has(match.song.id)) continue;
      if (differentSongIds(match.song).has(current.id)) continue;
      const existing = byId.get(match.song.id);
      if (!existing) {
        byId.set(match.song.id, match);
      } else {
        existing.score = Math.max(existing.score, match.score);
        existing.reasons = [...new Set([...existing.reasons, ...match.reasons])];
      }
    }
  }
  const automatic = [...byId.values()]
    .sort(
      (a, b) =>
        b.score - a.score ||
        (b.song.priority ?? 0) - (a.song.priority ?? 0) ||
        a.song.title.localeCompare(b.song.title),
    )
    .slice(0, Math.max(0, limit - known.length))
    .map(matchAlternative);
  return [...known, ...automatic];
}

function lyricsKey(lyrics: string): string {
  return lyrics
    .replace(/\[[^\]]*\]/g, " ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function differentSongIds(song: MatchingSongRow | undefined): Set<string> {
  if (!song?.different_from_ids) return new Set();
  try {
    const parsed = JSON.parse(song.different_from_ids) as unknown;
    return new Set(
      Array.isArray(parsed)
        ? parsed.filter((id): id is string => typeof id === "string" && Boolean(id))
        : [],
    );
  } catch {
    return new Set();
  }
}

export function findDuplicateGroups(
  songs: MatchingSongRow[],
  alternativePairs: ReadonlyArray<readonly [string, string]> = [],
  titleFilter?: SongTitleFilter | null,
): SongDuplicateGroup[] {
  const parent = new Map(songs.map((song) => [song.id, song.id]));
  const different = new Map(
    songs.map((song) => [song.id, differentSongIds(song)]),
  );
  const alternativeById = new Map<string, Set<string>>();
  for (const [a, b] of alternativePairs) {
    if (!a || !b || a === b) continue;
    alternativeById.set(a, new Set([...(alternativeById.get(a) ?? []), b]));
    alternativeById.set(b, new Set([...(alternativeById.get(b) ?? []), a]));
  }
  const edges: Array<{ a: string; b: string; reason: string }> = [];

  function markedDifferent(a: string, b: string): boolean {
    return Boolean(different.get(a)?.has(b) || different.get(b)?.has(a));
  }

  function markedAlternative(a: string, b: string): boolean {
    return Boolean(
      alternativeById.get(a)?.has(b) || alternativeById.get(b)?.has(a),
    );
  }

  function root(id: string): string {
    let current = id;
    while (parent.get(current) !== current) current = parent.get(current)!;
    while (parent.get(id) !== id) {
      const next = parent.get(id)!;
      parent.set(id, current);
      id = next;
    }
    return current;
  }

  const songById = new Map(songs.map((song) => [song.id, song]));

  function union(a: string, b: string, reason: string): void {
    const rootA = root(a);
    const rootB = root(b);
    if (rootA !== rootB) parent.set(rootB, rootA);
    const label = reason.includes("contained in")
      ? "One title contains the other"
      : reason;
    const [left, right] = [
      songById.get(a)?.title ?? a,
      songById.get(b)?.title ?? b,
    ].sort((first, second) => first.localeCompare(second));
    edges.push({
      a,
      b,
      reason: `${label}: “${left}” ↔ “${right}”`,
    });
  }

  const byCcli = new Map<string, string[]>();
  const byLyrics = new Map<string, string[]>();
  for (const song of songs) {
    const ccli = song.ccli?.trim();
    if (ccli && !/^0+$/.test(ccli)) {
      byCcli.set(ccli.toLowerCase(), [...(byCcli.get(ccli.toLowerCase()) ?? []), song.id]);
    }
    const key = lyricsKey(song.lyrics);
    if (key.length >= 80) {
      byLyrics.set(key, [...(byLyrics.get(key) ?? []), song.id]);
    }
  }
  for (const ids of byCcli.values()) {
    for (let i = 0; i < ids.length; i += 1) {
      for (let j = i + 1; j < ids.length; j += 1) {
        if (
          !markedDifferent(ids[i], ids[j]) &&
          !markedAlternative(ids[i], ids[j])
        ) {
          const ccli = songById.get(ids[i])?.ccli?.trim();
          union(
            ids[i],
            ids[j],
            ccli ? `Same CCLI number ${ccli}` : "Same CCLI number",
          );
        }
      }
    }
  }
  for (const ids of byLyrics.values()) {
    for (let i = 0; i < ids.length; i += 1) {
      for (let j = i + 1; j < ids.length; j += 1) {
        if (
          !markedDifferent(ids[i], ids[j]) &&
          !markedAlternative(ids[i], ids[j])
        ) {
          union(ids[i], ids[j], "Identical lyrics");
        }
      }
    }
  }

  for (const song of songs) {
    for (const candidate of findSongAlternatives(
      song,
      songs,
      null,
      songs.length,
      [],
      titleFilter,
    )) {
      if (candidate.score < 300) continue;
      if (markedDifferent(song.id, candidate.id)) continue;
      if (markedAlternative(song.id, candidate.id)) continue;
      union(song.id, candidate.id, candidate.reasons[0] ?? "Similar title");
    }
  }

  const groups = new Map<string, MatchingSongRow[]>();
  for (const song of songs) {
    const key = root(song.id);
    groups.set(key, [...(groups.get(key) ?? []), song]);
  }
  const reasonMap = new Map<string, Set<string>>();
  for (const edge of edges) {
    const key = root(edge.a);
    reasonMap.set(key, (reasonMap.get(key) ?? new Set()).add(edge.reason));
  }

  return [...groups.entries()]
    .filter(([, members]) => members.length > 1)
    .map(([key, members]) => {
      const sorted = [...members].sort(
        (a, b) =>
          (b.priority ?? 0) - (a.priority ?? 0) ||
          a.title.localeCompare(b.title),
      );
      const reference = sorted[0];
      const referenceCcli = reference.ccli?.trim().toLowerCase() ?? "";
      const referenceLyrics = lyricsKey(reference.lyrics);
      const candidates: SongDuplicateCandidate[] = sorted.map((song, index) => {
        if (index === 0) return duplicateCandidate(song);
        const matchedReasons = new Set<string>();
        const titleMatch = findSongMatches(
          reference.title,
          [song],
          1,
          titleFilter,
        )[0];
        for (const reason of titleMatch?.reasons ?? []) matchedReasons.add(reason);
        const ccli = song.ccli?.trim().toLowerCase() ?? "";
        if (referenceCcli && ccli && referenceCcli === ccli) {
          matchedReasons.add(`Same CCLI number ${song.ccli?.trim()}`);
        }
        if (
          referenceLyrics.length > 0 &&
          referenceLyrics === lyricsKey(song.lyrics)
        ) {
          matchedReasons.add("Identical lyrics");
        }
        return duplicateCandidate(song, [...matchedReasons]);
      });
      return {
        id: `duplicate-${candidates[0].id}`,
        reasons: [...(reasonMap.get(key) ?? new Set(["Possible duplicate"]))],
        songs: candidates,
      };
    })
    .sort((a, b) => a.songs[0].title.localeCompare(b.songs[0].title))
    .slice(0, 200);
}
