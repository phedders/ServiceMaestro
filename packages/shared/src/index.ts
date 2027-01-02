import { z } from "zod";

export type Role = "admin" | "editor" | "operator" | "musician" | "viewer";

export const MODULE_PERMISSIONS = [
  { id: "songs", label: "Songs", description: "Song library, lyrics, imports and score assets" },
  { id: "setlists", label: "Set lists", description: "Set lists, items, publishing and service plans" },
  { id: "bible", label: "Bible", description: "Reload Bible translations and Bible settings" },
  { id: "images", label: "Images", description: "Upload and delete images" },
  { id: "videos", label: "Videos", description: "Browse, upload and delete videos" },
  { id: "tarp", label: "Tarp", description: "Tarp themes and presentations" },
  { id: "backgrounds", label: "Backgrounds", description: "Background library and global palette" },
  { id: "stingers", label: "Stingers", description: "Transition stinger library" },
  { id: "live", label: "Live control", description: "Control outputs, live sessions and quick text" },
  { id: "churchsuite", label: "ChurchSuite", description: "Import ChurchSuite plans as set lists" },
  { id: "reports", label: "Reports", description: "Set-list song usage reports and exports", readOnly: true },
  { id: "settings", label: "Settings", description: "Display, fonts, Git and shared team settings" },
] as const;

export type PermissionModule = (typeof MODULE_PERMISSIONS)[number]["id"];
export type ModulePermissions = Record<PermissionModule, boolean>;

export const ALL_MODULE_PERMISSIONS: PermissionModule[] = MODULE_PERMISSIONS.map(
  (module) => module.id,
);

export function emptyModulePermissions(): ModulePermissions {
  return Object.fromEntries(
    ALL_MODULE_PERMISSIONS.map((module) => [module, false]),
  ) as ModulePermissions;
}

export function defaultPermissionsForRole(role: Role): ModulePermissions {
  const permissions = emptyModulePermissions();
  if (role === "admin") {
    for (const module of ALL_MODULE_PERMISSIONS) permissions[module] = true;
    return permissions;
  }
  if (role === "editor") {
    for (const module of ALL_MODULE_PERMISSIONS) {
      if (module !== "settings" && module !== "reports") permissions[module] = true;
    }
    return permissions;
  }
  if (role === "operator") {
    permissions.setlists = true;
    permissions.images = true;
    permissions.videos = true;
    permissions.live = true;
    return permissions;
  }
  return permissions;
}

/**
 * Read access was previously available to every signed-in user, so every role
 * starts with all modules readable. Administrators can still hide individual
 * modules from a user without changing that user's write access.
 */
export function defaultReadPermissionsForRole(_role: Role): ModulePermissions {
  const permissions = emptyModulePermissions();
  for (const module of ALL_MODULE_PERMISSIONS) permissions[module] = true;
  return permissions;
}

export const MIXER_MAESTRO_ISSUER = "service-maestro";
export const MIXER_MAESTRO_AUDIENCE = "mixer-maestro";
export const MIXER_MAESTRO_APPS = ["main", "flows", "mixer", "proxy", "surfaces"] as const;
export type MixerMaestroApp = (typeof MIXER_MAESTRO_APPS)[number];
export const MIXER_MAESTRO_GRANT_LEVELS = ["none", "view", "control", "admin"] as const;
export type MixerMaestroGrantLevel = (typeof MIXER_MAESTRO_GRANT_LEVELS)[number];
export type MixerMaestroGrants = Record<MixerMaestroApp, MixerMaestroGrantLevel>;

export function mixerMaestroGrantsForUser(user: {
  role: Role;
  permissions: ModulePermissions;
}): MixerMaestroGrants {
  if (user.role === "admin") {
    return {
      main: "admin",
      flows: "admin",
      mixer: "admin",
      proxy: "admin",
      surfaces: "admin",
    };
  }
  if (user.role === "editor") {
    return {
      main: "view",
      flows: "view",
      mixer: user.permissions.live ? "control" : "view",
      proxy: "view",
      surfaces: user.permissions.live ? "control" : "view",
    };
  }
  if (user.role === "operator") {
    return {
      main: "view",
      flows: "view",
      mixer: user.permissions.live ? "control" : "view",
      proxy: "none",
      surfaces: user.permissions.live ? "control" : "view",
    };
  }
  return {
    main: "view",
    flows: "view",
    mixer: user.permissions.live ? "control" : "view",
    proxy: "none",
    surfaces: "view",
  };
}

export const mixerMaestroGrantLevelSchema = z.enum(MIXER_MAESTRO_GRANT_LEVELS);

export const mixerMaestroGrantsSchema = z.object({
  main: mixerMaestroGrantLevelSchema,
  flows: mixerMaestroGrantLevelSchema,
  mixer: mixerMaestroGrantLevelSchema,
  proxy: mixerMaestroGrantLevelSchema,
  surfaces: mixerMaestroGrantLevelSchema,
});

export interface MusiciansLoginToken {
  id: string;
  label: string | null;
  token: string;
  baseUrl: string | null;
  path: string;
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  createdBy: string | null;
}

export interface PublicUser {
  id: string;
  username: string;
  role: Role;
  permissions: ModulePermissions;
  readPermissions: ModulePermissions;
  songApproval: boolean;
  mustChangePassword: boolean;
  mixerMaestro: MixerMaestroGrants;
}

export interface UserManagementEntry {
  id: string;
  username: string;
  role: Role;
  permissions: ModulePermissions;
  readPermissions: ModulePermissions;
  songApproval: boolean;
  mustChangePassword: boolean;
  mixerMaestro: MixerMaestroGrants;
  mixerMaestroOverride: MixerMaestroGrants | null;
  passkeyCount: number;
  createdAt: string;
}

export type SystemInfoState = "on" | "off" | "info" | "warning";

export interface SystemInfoOption {
  label: string;
  value: string;
  state: SystemInfoState;
}

export interface SystemInfoBuild {
  commit: string | null;
  shortCommit: string | null;
  ref: string | null;
  branch: string | null;
  builtAt: string | null;
  source: "build" | "env" | "git" | "unknown";
}

export interface SystemInfoRuntime {
  name: string;
  version: string;
  platform: string;
  arch: string;
  os: string;
  method: string;
  container: boolean;
  packageType: "deb" | "rpm" | null;
}

export interface SystemInfoObs {
  mode: AdapterMode;
  host: string;
  protocol: ObsProtocol;
  connected: boolean;
  streaming: boolean;
  webSocketVersion: string | null;
  obsVersion: string | null;
  lastError: string | null;
  lastConnectedAt: string | null;
}

export interface SystemInfo {
  version: string;
  build: SystemInfoBuild;
  runtime: SystemInfoRuntime;
  ports: {
    control: number;
    display: number;
  };
  options: SystemInfoOption[];
  obs: SystemInfoObs | null;
}

export const LAYOUT_PAGE_IDS = [
  "live",
  "automate",
  "mqtt-controls",
  "obs-controls",
  "x32-controls",
  "avbridge-controls",
  "midi-controls",
  "setlists",
  "songs",
  "images",
  "videos",
  "bible",
  "reports",
  "churchsuite",
  "help",
] as const;

export type LayoutPageId = (typeof LAYOUT_PAGE_IDS)[number];

export interface LayoutConfig {
  version: 1;
  navOrder: LayoutPageId[];
  /** Per-page, per-container child order overrides. */
  pages: Record<string, Record<string, number[]>>;
}

export type LayoutSource = "default" | "local" | "shared";

export interface LayoutState {
  config: LayoutConfig;
  source: LayoutSource;
}

export const DEFAULT_LAYOUT_CONFIG: LayoutConfig = {
  version: 1,
  navOrder: [...LAYOUT_PAGE_IDS],
  pages: {},
};

export interface PasskeySummary {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export type SongResourceKind = "songpro" | "chord" | "lead" | "vocal" | "lyrics";
export type SiteCredentialSource = "user" | "server";

export interface SiteScraperProviderSummary {
  id: string;
  label: string;
  description: string;
  baseUrl: string;
  artifactKinds: SongResourceKind[];
  userConfigured: boolean;
  userUsername: string | null;
  userUpdatedAt: string | null;
  serverConfigured: boolean;
  activeSource: SiteCredentialSource | null;
}

export interface SiteCredentialInput {
  username?: string;
  password?: string;
  cookie?: string;
}

export interface SiteScraperSearchResult {
  provider: string;
  songNumber: string;
  slug: string;
  title: string;
  authors: string[];
  availableKinds: SongResourceKind[];
}

export interface SiteScraperImportResult {
  song: {
    id: string;
    title: string;
    ccli: string | null;
  };
  created: boolean;
  files: Array<{
    kind: SongResourceKind;
    filename: string;
    bytes: number;
  }>;
  assets: number;
  lowercaseChords: {
    count: number;
    changes: SongLowercaseChordChange[];
  };
}

export interface SiteScraperSongUpdateCheck {
  provider: string;
  song: SiteScraperSearchResult;
  missingKinds: SongResourceKind[];
  changedKinds: SongResourceKind[];
  hasUpdates: boolean;
}

export interface ChordProFilePreview {
  filename: string;
  title: string;
  alternateTitles: string | null;
  author: string | null;
  copyright: string | null;
  ccli: string | null;
  key: string | null;
  lyrics: string;
  songSelectInfo: string | null;
  warnings: string[];
}

export interface ActivityEntry {
  id: string;
  userId: string | null;
  username: string;
  action: string;
  module: string | null;
  method: string | null;
  path: string | null;
  status: number | null;
  detail: string | null;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
}

export interface ActivityPage {
  entries: ActivityEntry[];
  total: number;
  limit: number;
  offset: number;
}

export interface BrandingSettings {
  logoUrl: string | null;
  navBackground: string | null;
  logoUpdatedAt: string | null;
}

export type TextFormat = "text" | "markdown" | "html" | "rst";

export interface SongVerseOrder {
  id: string;
  songId: string;
  name: string;
  order: string;
  createdAt: string;
  updatedAt: string;
}

export interface SongVersionSummary {
  id: string;
  songId: string;
  versionNo: number;
  title: string;
  createdAt: string;
  createdBy: string | null;
}

export interface SongVersion extends SongVersionSummary {
  author: string | null;
  copyright: string | null;
  ccli: string | null;
  key: string | null;
  lyrics: string;
  verseOrder: string | null;
  lyricsMarkdown: boolean;
  pageOverrides?: Record<string, PageOverride>;
}

export interface SongExternalLink {
  url: string;
  label?: string | null;
  /** Free-form provider id such as youtube or spotify; inferred from the URL when omitted. */
  provider?: string | null;
}

export type ExternalLink = SongExternalLink;

export type ExternalLinkSearchProvider = "youtube" | "spotify";

export interface ExternalLinkSearchSuggestion {
  provider: ExternalLinkSearchProvider;
  title: string;
  subtitle: string | null;
  url: string;
  thumbnailUrl: string | null;
}

export type ExternalLinkSite = "youtube" | "spotify" | "other";

/** Identify the site an external link points at, using the stored provider or URL host. */
export function externalLinkSite(
  url: string,
  explicitProvider?: string | null,
): ExternalLinkSite {
  const explicit = explicitProvider?.trim().toLowerCase() ?? "";
  if (explicit === "youtube" || explicit === "youtu.be") return "youtube";
  if (explicit === "spotify") return "spotify";
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
    if (
      host === "youtube.com" ||
      host.endsWith(".youtube.com") ||
      host === "youtu.be" ||
      host.endsWith(".youtu.be")
    ) {
      return "youtube";
    }
    if (
      host === "spotify.com" ||
      host.endsWith(".spotify.com") ||
      host === "spotify.link"
    ) {
      return "spotify";
    }
  } catch {
    // Invalid or relative URLs fall back to a generic link.
  }
  return "other";
}

export function externalLinkDisplayLabel(link: SongExternalLink): string {
  const label = link.label?.trim();
  if (label) return label;
  const site = externalLinkSite(link.url, link.provider);
  if (site === "youtube") return "YouTube";
  if (site === "spotify") return "Spotify";
  try {
    return new URL(link.url).hostname.replace(/^www\./, "");
  } catch {
    return link.url;
  }
}

export interface Song {
  id: string;
  title: string;
  alternateTitles: string | null;
  author: string | null;
  copyright: string | null;
  ccli: string | null;
  key: string | null;
  lyrics: string;
  verseOrder: string | null;
  lyricsMarkdown: boolean;
  songSelectInfo: string | null;
  externalLinks: SongExternalLink[];
  backingTrackPath: string | null;
  backingTrackEnabled: boolean;
  backingTrackVideoMode: BackingTrackVideoMode;
  backingTrackStartSeconds: number | null;
  backingTrackEndSeconds: number | null;
  verseOrders: SongVerseOrder[];
  priority: number;
  differentFromIds: string[];
  source: string;
  sourceRef: string | null;
  sourceFormat: string | null;
  sourcePath: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  pageOverrides?: Record<string, PageOverride>;
  headVersionId: string | null;
  versions: SongVersionSummary[];
  createdAt: string;
  updatedAt: string;
}

export interface SongDuplicateCandidate {
  id: string;
  title: string;
  alternateTitles: string | null;
  author: string | null;
  copyright: string | null;
  ccli: string | null;
  key: string | null;
  lyrics: string;
  lyricsMarkdown: boolean;
  priority: number;
  createdAt: string;
  updatedAt: string;
  /** Why this version matched the reference version in its group. */
  matchedReasons?: string[];
}

export interface SongDuplicateGroup {
  id: string;
  reasons: string[];
  songs: SongDuplicateCandidate[];
}

const SECTION_LABEL_TOKEN =
  /^(?:verse|chorus|pre[-\s]?chorus|bridge|intro|outro|ending|tag|turnaround|interlude|instrumental|refrain)(?:\s*\d+[a-z]?)?$/i;

export function isSongChordToken(value: string): boolean {
  const token = value.trim();
  if (!token || SECTION_LABEL_TOKEN.test(token)) return false;
  if (token === "N.C." || token === "NC") return true;
  // A bare dot is a chord continuation/hold marker in several ChordPro sources.
  if (token === ".") return true;
  return /^[A-G](?:#|b)?[A-Za-z0-9+#°øsusmajmin()/.-]*$/.test(token);
}

export function songHasChords(lyrics: string): boolean {
  return [...lyrics.matchAll(/\[([^\]]+)\]/g)].some((match) =>
    isSongChordToken(match[1]),
  );
}

/**
 * Song lyrics with chord symbols and section labels removed, preserving line
 * breaks for a line-level comparison.
 */
export function songLyricsWithoutChords(lyrics: string): string {
  return lyrics
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) =>
      line
        .replace(/\[([^\]]+)\]/g, (full, token: string) =>
          isSongChordToken(token) ? "" : full,
        )
        .replace(/\[[^\]]*\]/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean)
    .join("\n");
}

/** Lower-case text with combining accents removed, for forgiving search. */
export function normalizeSearchText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Normalized song text with chord symbols and section labels removed.
 * Used to estimate whether two versions differ only by their chords.
 */
export function songKeyWithoutChords(lyrics: string): string {
  return songLyricsWithoutChords(lyrics)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

interface SongWord {
  word: string;
  line: number;
}

function songWordsWithoutChords(lyrics: string): SongWord[] {
  const words: SongWord[] = [];
  const lines = songLyricsWithoutChords(lyrics).split("\n");
  for (const [line, value] of lines.entries()) {
    const normalized = value
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+-\s+/g, "")
      .replace(/['’]/g, "")
      .toLowerCase();
    for (const match of normalized.matchAll(/[a-z0-9]+/g)) {
      words.push({ word: match[0], line });
    }
  }
  return words;
}

/**
 * Estimate how many lyric lines differ once chord symbols, section labels,
 * word splits ("can - not") and line breaks are ignored.
 */
export function songLinesDifferingApartFromSplits(
  reference: string,
  candidate: string,
): number {
  const a = songWordsWithoutChords(reference);
  const b = songWordsWithoutChords(candidate);
  if (!a.length && !b.length) return 0;
  const width = b.length + 1;
  const table = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      table[i * width + j] =
        a[i].word === b[j].word
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }

  const hunks: Array<{ reference: Set<number>; candidate: Set<number> }> = [];
  let current = { reference: new Set<number>(), candidate: new Set<number>() };
  const flush = () => {
    if (current.reference.size || current.candidate.size) hunks.push(current);
    current = { reference: new Set<number>(), candidate: new Set<number>() };
  };

  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i].word === b[j].word) {
      flush();
      i += 1;
      j += 1;
    } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
      current.reference.add(a[i].line);
      i += 1;
    } else {
      current.candidate.add(b[j].line);
      j += 1;
    }
  }
  while (i < a.length) {
    current.reference.add(a[i].line);
    i += 1;
  }
  while (j < b.length) {
    current.candidate.add(b[j].line);
    j += 1;
  }
  flush();

  return hunks.reduce(
    (total, hunk) => total + Math.max(hunk.reference.size, hunk.candidate.size),
    0,
  );
}

export type ItemKind = "song" | "text" | "bible" | "image" | "image_list" | "video" | "tarp";
export type ImageFit = "scale" | "actual" | "crop" | "stretch";
export type BackingTrackVideoMode = "fullscreen" | "boxed";

export const AUDIO_MEDIA_EXTENSIONS = [
  ".mp3",
  ".m4a",
  ".aac",
  ".wav",
  ".ogg",
  ".oga",
  ".flac",
  ".opus",
] as const;

export function isAudioMediaPath(value: string | null | undefined): boolean {
  const path = (value ?? "").trim().toLowerCase();
  return AUDIO_MEDIA_EXTENSIONS.some((extension) => path.endsWith(extension));
}

export interface LiveBackingTrack {
  path: string;
  mediaType: "audio" | "video";
  videoMode: BackingTrackVideoMode;
  /** Optional clip start in seconds; null starts at the beginning. */
  startSeconds: number | null;
  /** Optional clip end in seconds; null plays to the end of the media. */
  endSeconds: number | null;
  playing: boolean;
}

export type PlaybackMode = "single" | "loop" | "bounce";

function normalizePlaybackMode(mode: unknown, legacyLoop: unknown): PlaybackMode {
  if (mode === "single" || mode === "loop" || mode === "bounce") return mode;
  return legacyLoop === false ? "single" : "loop";
}

export function nextPlaybackPage(
  pageIndex: number,
  pageCount: number,
  mode: PlaybackMode,
  direction: 1 | -1,
): { pageIndex: number; direction: 1 | -1; done: boolean } {
  if (pageCount <= 1) return { pageIndex: 0, direction, done: true };
  if (mode === "single") {
    const next = pageIndex + 1;
    return next < pageCount
      ? { pageIndex: next, direction: 1, done: false }
      : { pageIndex, direction: 1, done: true };
  }
  if (mode === "loop") {
    return { pageIndex: (pageIndex + 1) % pageCount, direction: 1, done: false };
  }
  let nextDirection = direction;
  if (nextDirection === 1 && pageIndex >= pageCount - 1) nextDirection = -1;
  if (nextDirection === -1 && pageIndex <= 0) nextDirection = 1;
  const next = Math.max(0, Math.min(pageCount - 1, pageIndex + nextDirection));
  return { pageIndex: next, direction: nextDirection, done: false };
}

export interface ImageListContent {
  folder: string;
  images: string[];
  autoplay: boolean;
  mode: PlaybackMode;
  delaySeconds: number;
}

export function parseImageListContent(
  value: string | null | undefined,
): ImageListContent | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<ImageListContent> & { loop?: unknown };
    const images = Array.isArray(parsed.images)
      ? parsed.images.filter((entry): entry is string => typeof entry === "string" && Boolean(entry.trim()))
      : [];
    if (!images.length) return null;
    const delay = Number(parsed.delaySeconds);
    return {
      folder: typeof parsed.folder === "string" ? parsed.folder : "",
      images,
      autoplay: parsed.autoplay === true,
      mode: normalizePlaybackMode(parsed.mode, parsed.loop),
      delaySeconds: Number.isFinite(delay) ? Math.max(1, Math.min(300, delay)) : 6,
    };
  } catch {
    return null;
  }
}

export function serializeImageListContent(value: ImageListContent): string {
  return JSON.stringify({
    folder: value.folder,
    images: value.images,
    autoplay: value.autoplay,
    mode: value.mode,
    // Keep the legacy field for older bundles; new readers use `mode`.
    loop: value.mode !== "single",
    delaySeconds: Math.max(1, Math.min(300, value.delaySeconds || 6)),
  });
}

export interface TarpItemContent {
  presentationId: string;
  autoplay: boolean;
  mode: PlaybackMode;
  delaySeconds: number;
}

export function parseTarpItemContent(value: string | null | undefined): TarpItemContent | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<TarpItemContent> & { loop?: unknown };
    if (typeof parsed.presentationId !== "string" || !parsed.presentationId.trim()) return null;
    const delay = Number(parsed.delaySeconds);
    return {
      presentationId: parsed.presentationId,
      autoplay: parsed.autoplay === true,
      mode: normalizePlaybackMode(parsed.mode, parsed.loop),
      delaySeconds: Number.isFinite(delay) ? Math.max(1, Math.min(300, delay)) : 6,
    };
  } catch {
    return null;
  }
}

export function serializeTarpItemContent(value: TarpItemContent): string {
  return JSON.stringify({
    presentationId: value.presentationId,
    autoplay: value.autoplay,
    mode: value.mode,
    // Keep the legacy field for older bundles; new readers use `mode`.
    loop: value.mode !== "single",
    delaySeconds: Math.max(1, Math.min(300, value.delaySeconds || 6)),
  });
}

export const PAGE_SPLIT_MODES = ["fill", "balanced", "logical"] as const;
export type PageSplitMode = (typeof PAGE_SPLIT_MODES)[number];

export interface PageSplitSetting {
  /** How the pages of this split section are distributed. */
  mode?: PageSplitMode;
  /** Allow this page to exceed the current lines/page limit. */
  expanded?: boolean;
}

export type PageSplitSettings = Record<string, PageSplitSetting>;

export interface PageSplitInfo {
  /** Source page index of the first page in the split section. */
  groupIndex: number;
  /** 1-based position of this page within the split section. */
  pageNumber: number;
  /** Number of pages in the split section. */
  pageCount: number;
  mode: PageSplitMode;
  expanded: boolean;
  /** Effective lines/page limit for this item. */
  maxLines: number;
}

export interface LivePageLocator {
  blockIndex: number;
  segmentIndex: number;
  lineStart: number;
  lineEnd: number;
}

export interface SetlistItem {
  id: string;
  position: number;
  kind: ItemKind;
  songId: string | null;
  title: string;
  content: string | null;
  format: TextFormat | null;
  textAlign: "left" | "center";
  imageFit: ImageFit;
  /** Clockwise rotation in degrees for image/video items. */
  rotation: number;
  contentSource: "text" | "bible";
  backgroundId: string | null;
  stingerId: string | null;
  stingerPageOverrides: Record<string, string>;
  keyOverride: string | null;
  transpose: number;
  maxLines: number;
  maxLinesOverride: number | null;
  verseOrder: string | null;
  songVersionId: string | null;
  songHeadVersionId?: string | null;
  /** Overrides the song's external links for musicians; null inherits the song links. */
  externalLinksOverride?: ExternalLink[] | null;
  /** Optional audio/video backing track override from the media library. */
  backingTrackPath: string | null;
  backingTrackEnabled: boolean;
  backingTrackVideoMode: BackingTrackVideoMode;
  backingTrackStartSeconds: number | null;
  backingTrackEndSeconds: number | null;
  /** False inherits the song's backing track; true uses the item fields. */
  backingTrackOverride?: boolean;
  /** Structured Bible module reference for kind === "bible". */
  bibleReference?: BibleItemReference | null;
  /** Cached display pages for kind === "bible". */
  cachedPages?: BibleItemPage[];
  cachedPagesMaxLines?: number | null;
  notes: string | null;
  pageOverrides?: Record<string, PageOverride>;
  pageSplits?: PageSplitSettings;
}

export type SetlistSource = "manual" | "churchsuite";

export interface SetlistSummary {
  id: string;
  name: string;
  serviceDate: string;
  serviceTime: string | null;
  notes: string | null;
  externalLinks: ExternalLink[];
  backgroundId: string | null;
  stingerId: string | null;
  churchsuitePlanId: number | null;
  /** Where the set list originated. */
  source: SetlistSource;
  /** Whether ChurchSuite changes may be reviewed and synced into this set list. */
  syncChurchSuite: boolean;
  itemCount: number;
  updatedAt: string;
}

export interface ArchivedSongSummary {
  id: string;
  title: string;
  author: string | null;
  ccli: string | null;
  key: string | null;
  updatedAt: string;
  archivedAt: string;
}

export interface ArchivedSetlistSummary {
  id: string;
  name: string;
  serviceDate: string;
  serviceTime: string | null;
  itemCount: number;
  updatedAt: string;
  archivedAt: string;
}

export interface ArchivesData {
  songs: ArchivedSongSummary[];
  setlists: ArchivedSetlistSummary[];
  tarpPresentations: TarpPresentationSummary[];
}

export interface SetlistDetail extends SetlistSummary {
  items: SetlistItem[];
}

export interface SetlistRevisionInfo {
  id: string;
  setlistId: string;
  revisionNo: number;
  itemCount: number;
  createdAt: string;
  createdBy: string | null;
}

export interface SetlistRevisionStats {
  itemCount: number;
  songCount: number;
  textCount: number;
  mediaCount: number;
  uniqueSongCount: number;
  pageCount: number;
}

export type SetlistRevisionChange =
  | "added"
  | "removed"
  | "changed"
  | "moved";

export interface SetlistRevisionDiffEntry {
  itemId: string | null;
  kind: ItemKind;
  title: string;
  change: SetlistRevisionChange;
  fields: string[];
  revisionPosition: number | null;
  currentPosition: number | null;
}

export interface SetlistRevisionDetail {
  revision: SetlistRevisionInfo;
  stats: SetlistRevisionStats;
  currentStats: SetlistRevisionStats;
  diff: SetlistRevisionDiffEntry[];
}

export interface SetlistRevisionRevertReport {
  revisionNo: number;
  restoredItems: number;
  removedItems: number;
  skippedItems: number;
}

export type LiveApplyMode = "after-current" | "now";

export interface SetlistImportPreview {
  fileName: string;
  selfContained: boolean;
  name: string;
  serviceDate: string;
  serviceTime: string | null;
  itemCount: number;
  songCount: number;
  textCount: number;
  songs: Array<{
    title: string;
    matched: boolean;
    matchTitle: string | null;
    ccli: string | null;
  }>;
}

export interface SetlistImportReport {
  setlistId: string;
  setlistName: string;
  importedItems: number;
  songsCreated: number;
  songsMatched: number;
  assetsImported: number;
  skipped: Array<{ title: string; reason: string }>;
}

export interface LiveItemSummary {
  index: number;
  kind: ItemKind;
  title: string;
  notes: string | null;
  /** Media type of an enabled backing track for this live item. */
  backingTrackType?: "audio" | "video" | null;
}

export interface PageOverride {
  source: string;
  html: string;
  section: string | null;
  /** Markup format used for this edited page; null inherits the item format. */
  format?: TextFormat | null;
  updatedAt?: string;
  /** Removed page tombstone; the page is omitted from the item's page list. */
  deleted?: boolean;
}

export interface LivePage {
  index: number;
  section: string | null;
  html: string;
  /** Markup format for editable text/Bible pages. */
  format?: TextFormat | null;
  stinger?: StingerAsset | null;
  /** Raw lyric/text source for this page, when the page can be edited. */
  source?: string | null;
  /** Session item index and page index that produced this page. */
  itemIndex?: number;
  sourcePageIndex?: number;
  itemKind?: ItemKind;
  itemTitle?: string;
  /** True when this page is showing an operator page override. */
  edited?: boolean;
  /** Split-section metadata when this page came from automatic pagination. */
  split?: PageSplitInfo;
  /** Stable source position used to follow a page across re-pagination. */
  locator?: LivePageLocator;
}

export interface DisplayTemplate {
  html: string;
  css: string;
}

export const SMART_WRAP_MODULES = ["songs", "text", "bible"] as const;
export type SmartWrapModule = (typeof SMART_WRAP_MODULES)[number];

export type DisplayFontSizeUnit = "responsive" | "vmin";

export const DISPLAY_BACKGROUND_PATTERNS = ["stripes", "dots", "grid", "waves"] as const;
export type DisplayBackgroundPattern = (typeof DISPLAY_BACKGROUND_PATTERNS)[number];

export type DisplayBackground =
  | { type: "none" }
  | { type: "color"; color: string }
  | { type: "gradient"; from: string; to: string; angle: number }
  | {
      type: "pattern";
      preset: DisplayBackgroundPattern;
      background: string;
      foreground: string;
    }
  | { type: "asset"; backgroundId: string }
  | { type: "image"; path: string }
  | { type: "video"; path: string };

export interface DisplayTheme {
  id: string;
  name: string;
  fontFamily: string;
  textColor: string;
  textScale: number;
  lowerThirdFontFamily: string;
  lowerThirdTextScale: number;
}

const DEFAULT_SANS =
  '"Clear Sans", "Segoe UI", system-ui, -apple-system, sans-serif';

export const DEFAULT_DISPLAY_THEMES: DisplayTheme[] = [
  {
    id: "clear",
    name: "Clear",
    fontFamily: DEFAULT_SANS,
    textColor: "#ffffff",
    textScale: 1,
    lowerThirdFontFamily: DEFAULT_SANS,
    lowerThirdTextScale: 1,
  },
  {
    id: "paper",
    name: "Paper",
    fontFamily: 'Georgia, "Times New Roman", serif',
    textColor: "#1d1a16",
    textScale: 1,
    lowerThirdFontFamily: 'Georgia, "Times New Roman", serif',
    lowerThirdTextScale: 1,
  },
  {
    id: "warm",
    name: "Warm",
    fontFamily: '"Trebuchet MS", "Segoe UI", sans-serif',
    textColor: "#fff7ed",
    textScale: 1,
    lowerThirdFontFamily: '"Trebuchet MS", "Segoe UI", sans-serif',
    lowerThirdTextScale: 1,
  },
  {
    id: "high-contrast",
    name: "High contrast",
    fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif',
    textColor: "#ffffff",
    textScale: 1.1,
    lowerThirdFontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif',
    lowerThirdTextScale: 1.1,
  },
];

export interface DisplayConfig {
  fontFamily: string;
  textColor: string;
  textScale: number;
  fontSizeUnit: DisplayFontSizeUnit;
  background: DisplayBackground;
  /** Opacity of the global background layer, from 0 to 1. */
  backgroundOpacity: number;
  /** Keep the global background visible while pages are blank or idle. */
  keepBackgroundOnBlank: boolean;
  maxLines: number;
  maxWords: number;
  smartPageSplits: boolean;
  smartWrapMinWords: number;
  smartWrapModules: SmartWrapModule[];
  lowerThirdImageMaxHeightPercent: number;
  lowerThirdImagePadding: number;
  lowerThirdFontFamily: string;
  lowerThirdTextScale: number;
  themes: DisplayTheme[];
}

export interface DisplayViewLink {
  id: string;
  label: string;
  menuTitle?: string | null;
  url: string;
  kind?: "display" | "app";
  showInLivePreviews?: boolean;
  showInOutputsMenu?: boolean;
  showInMusicians?: boolean;
}

export const DISPLAY_OUTPUT_TEMPLATES = [
  "main",
  "two_thirds",
  "full",
  "stage",
  "chords",
] as const;
export type DisplayOutputTemplate = (typeof DISPLAY_OUTPUT_TEMPLATES)[number];
export type DisplayOutputFade = "none" | "text" | "template" | "scroll";
export type DisplayOutputScope = "shared" | "local";
export type DisplayClockPosition =
  | "top-left"
  | "top-center"
  | "top-right"
  | "center-left"
  | "center"
  | "center-right"
  | "bottom-left"
  | "bottom-center"
  | "bottom-right";

export type DisplayClockMode = "digital" | "analog";

export interface DisplayClockSettings {
  enabled: boolean;
  mode: DisplayClockMode;
  fontFamily: string | null;
  size: number;
  color: string;
  position: DisplayClockPosition;
  shadow: boolean;
  seconds: boolean;
  hour12: boolean;
}

export const DEFAULT_CLOCK_SETTINGS: DisplayClockSettings = {
  enabled: false,
  mode: "digital",
  fontFamily: null,
  size: 8,
  color: "#ffffff",
  position: "top-right",
  shadow: true,
  seconds: false,
  hour12: false,
};

export interface DisplayVideoSettings {
  /** Show video items on this output. */
  show: boolean;
  /** Show the video item title over the video. */
  showTitle: boolean;
  /** Play video item audio; most outputs default to muted. */
  audio: boolean;
  /** Play audio for song backing tracks; off by default except the full-screen output. */
  backingTrackAudio: boolean;
}

export const DEFAULT_VIDEO_SETTINGS: DisplayVideoSettings = {
  show: true,
  showTitle: false,
  audio: false,
  backingTrackAudio: false,
};

export type DisplayWatermarkPosition =
  | "top-left"
  | "top-center"
  | "top-right"
  | "center-left"
  | "center-right"
  | "bottom-left"
  | "bottom-center"
  | "bottom-right";

export interface DisplayWatermarkSettings {
  enabled: boolean;
  /** Image-library path; null uses the branding logo. */
  imagePath: string | null;
  position: DisplayWatermarkPosition;
  /** Width in viewport-width units. */
  size: number;
  opacity: number;
  halo: boolean;
}

export const DEFAULT_WATERMARK_SETTINGS: DisplayWatermarkSettings = {
  enabled: false,
  imagePath: null,
  position: "bottom-right",
  size: 10,
  opacity: 0.7,
  halo: true,
};

export type DisplayNdiFormat = "bgra" | "uyvy";
export type DisplayNdiTransport = "unicast" | "multicast";
export type DisplayNdiProtocol = "udp" | "tcp";

export interface DisplayNdiSettings {
  enabled: boolean;
  /** Empty uses the output's friendly name. */
  sourceName: string | null;
  /** One NDI source is advertised per resolution. */
  resolutions: string[];
  format: DisplayNdiFormat;
  transport: DisplayNdiTransport;
  protocol: DisplayNdiProtocol;
  multicastAddress: string | null;
}

export interface DisplayTeleportSettings {
  enabled: boolean;
  /** TCP port for OBS Teleport's Manual IP setting; 0 disables the listener. */
  port: number;
  quality: number;
  resolution: string;
}

export interface DisplayStreamSettings {
  ndi: DisplayNdiSettings;
  teleport: DisplayTeleportSettings;
}

export function defaultStreamSettings(): DisplayStreamSettings {
  return {
    ndi: {
      enabled: false,
      sourceName: null,
      resolutions: ["1920x1080"],
      format: "uyvy",
      transport: "unicast",
      protocol: "udp",
      multicastAddress: null,
    },
    teleport: {
      enabled: false,
      port: 0,
      quality: 70,
      resolution: "1920x1080",
    },
  };
}

export interface DisplayOutput {
  id: string;
  label: string;
  friendlyName: string;
  description: string;
  template: DisplayOutputTemplate;
  enabled: boolean;
  aliases: string[];
  fade: DisplayOutputFade;
  fadeDurationMs: number;
  stagePreviews: boolean;
  files: DisplayOutputFiles;
  showIn: DisplayOutputShowIn;
  background: string;
  backgroundAlpha: number;
  themeId: string | null;
  honourBlanking: boolean;
  layout: {
    align: "left" | "center";
    verticalAlign: "start" | "center" | "end";
    textAlign: "left" | "center" | "right";
    paddingX: number;
    paddingTop: number;
    paddingBottom: number;
    maxWidthPercent: number;
    maxHeightPercent: number;
  };
  panel: {
    enabled: boolean;
    color: string;
    alpha: number;
    paddingX: number;
    paddingY: number;
    radius: number;
    border: boolean;
    maxWidthPercent: number;
    maxHeightPercent: number;
  };
  text: {
    fontFamily: string | null;
    textColor: string | null;
    scale: number;
    lineHeight: number;
    weight: number | null;
    metaWeight: number | null;
    footerWeight: number | null;
  };
  content: {
    pages: "current" | "upcoming";
    showMeta: boolean;
    showFooter: boolean;
    showChords: boolean;
    showSectionLabels: boolean;
    showSplitWords: boolean;
    showScrollbars: boolean;
  };
  image: {
    maxHeightPercent: number | null;
    padding: number | null;
  };
  clock: DisplayClockSettings;
  watermark: DisplayWatermarkSettings;
  video: DisplayVideoSettings;
  stream: DisplayStreamSettings;
}

export interface DisplayOutputEntry extends DisplayOutput {
  scope: DisplayOutputScope;
}

export const DEFAULT_DISPLAY_OUTPUTS: DisplayOutput[] = [
  {
    id: "lowerthird",
    label: "Lower third",
    friendlyName: "Lower-third lyrics",
    description: "Transparent lower-third panel for lyrics, text and lower-third images.",
    template: "main",
    enabled: true,
    aliases: [],
    fade: "text",
    fadeDurationMs: 240,
    stagePreviews: false,
    files: { enabled: false, primary: "lead_sheet", fallback: "chords" },
    showIn: { livePreviews: true, outputsMenu: true, musicians: true },
    background: "#000000",
    backgroundAlpha: 0,
    themeId: null,
    honourBlanking: true,
    layout: {
      align: "center",
      verticalAlign: "end",
      textAlign: "center",
      paddingX: 6,
      paddingTop: 0,
      paddingBottom: 6,
      maxWidthPercent: 100,
      maxHeightPercent: 100,
    },
    panel: {
      enabled: true,
      color: "#060a10",
      alpha: 0.8,
      paddingX: 28,
      paddingY: 20,
      radius: 18,
      border: true,
      maxWidthPercent: 100,
      maxHeightPercent: 100,
    },
    text: {
      fontFamily: null,
      textColor: null,
      scale: 1,
      lineHeight: 0.8,
      weight: null,
      metaWeight: null,
      footerWeight: null,
    },
    content: {
      pages: "current",
      showMeta: false,
      showFooter: true,
      showChords: false,
      showSectionLabels: false,
      showSplitWords: false,
      showScrollbars: false,
    },
    image: { maxHeightPercent: null, padding: null },
    clock: { ...DEFAULT_CLOCK_SETTINGS },
    watermark: { ...DEFAULT_WATERMARK_SETTINGS },
    video: { ...DEFAULT_VIDEO_SETTINGS, audio: true },
    stream: defaultStreamSettings(),
  },
  {
    id: "two-thirds",
    label: "Centered two-thirds",
    friendlyName: "Centered two-thirds",
    description: "Centered full-width lyrics without a lower-third panel.",
    template: "two_thirds",
    enabled: true,
    aliases: [],
    fade: "template",
    fadeDurationMs: 240,
    stagePreviews: false,
    files: { enabled: false, primary: "lead_sheet", fallback: "chords" },
    showIn: { livePreviews: true, outputsMenu: true, musicians: true },
    background: "#000000",
    backgroundAlpha: 1,
    themeId: null,
    honourBlanking: true,
    layout: {
      align: "center",
      verticalAlign: "center",
      textAlign: "center",
      paddingX: 8,
      paddingTop: 5,
      paddingBottom: 5,
      maxWidthPercent: 100,
      maxHeightPercent: 100,
    },
    panel: {
      enabled: false,
      color: "#060a10",
      alpha: 0.8,
      paddingX: 28,
      paddingY: 20,
      radius: 18,
      border: true,
      maxWidthPercent: 100,
      maxHeightPercent: 100,
    },
    text: {
      fontFamily: null,
      textColor: null,
      scale: 1,
      lineHeight: 1.2,
      weight: null,
      metaWeight: null,
      footerWeight: null,
    },
    content: {
      pages: "current",
      showMeta: false,
      showFooter: true,
      showChords: false,
      showSectionLabels: false,
      showSplitWords: false,
      showScrollbars: false,
    },
    image: { maxHeightPercent: 78, padding: 0 },
    clock: { ...DEFAULT_CLOCK_SETTINGS },
    watermark: { ...DEFAULT_WATERMARK_SETTINGS },
    video: { ...DEFAULT_VIDEO_SETTINGS },
    stream: defaultStreamSettings(),
  },
  {
    id: "full",
    label: "Full screen",
    friendlyName: "Full screen",
    description: "Whole-screen lyrics for a dedicated projection or OBS source.",
    template: "full",
    enabled: true,
    aliases: [],
    fade: "template",
    fadeDurationMs: 240,
    stagePreviews: false,
    files: { enabled: false, primary: "lead_sheet", fallback: "chords" },
    showIn: { livePreviews: true, outputsMenu: true, musicians: true },
    background: "#000000",
    backgroundAlpha: 1,
    themeId: null,
    honourBlanking: true,
    layout: {
      align: "center",
      verticalAlign: "center",
      textAlign: "center",
      paddingX: 2,
      paddingTop: 2,
      paddingBottom: 2,
      maxWidthPercent: 100,
      maxHeightPercent: 100,
    },
    panel: {
      enabled: false,
      color: "#060a10",
      alpha: 0.8,
      paddingX: 28,
      paddingY: 20,
      radius: 18,
      border: true,
      maxWidthPercent: 100,
      maxHeightPercent: 100,
    },
    text: {
      fontFamily: null,
      textColor: null,
      scale: 1,
      lineHeight: 0.92,
      weight: null,
      metaWeight: null,
      footerWeight: null,
    },
    content: {
      pages: "current",
      showMeta: false,
      showFooter: true,
      showChords: false,
      showSectionLabels: false,
      showSplitWords: false,
      showScrollbars: false,
    },
    image: { maxHeightPercent: 100, padding: 0 },
    clock: { ...DEFAULT_CLOCK_SETTINGS },
    watermark: { ...DEFAULT_WATERMARK_SETTINGS },
    video: { ...DEFAULT_VIDEO_SETTINGS, backingTrackAudio: true },
    stream: defaultStreamSettings(),
  },
  {
    id: "stage",
    label: "Stage",
    friendlyName: "Stage monitor",
    description: "Left-aligned stage monitor with current and upcoming pages.",
    template: "stage",
    enabled: true,
    aliases: [],
    fade: "template",
    fadeDurationMs: 240,
    stagePreviews: true,
    files: { enabled: false, primary: "lead_sheet", fallback: "chords" },
    showIn: { livePreviews: true, outputsMenu: true, musicians: true },
    background: "#000000",
    backgroundAlpha: 1,
    themeId: null,
    honourBlanking: true,
    layout: {
      align: "left",
      verticalAlign: "start",
      textAlign: "left",
      paddingX: 5,
      paddingTop: 8,
      paddingBottom: 4,
      maxWidthPercent: 100,
      maxHeightPercent: 100,
    },
    panel: {
      enabled: false,
      color: "#060a10",
      alpha: 0.8,
      paddingX: 28,
      paddingY: 20,
      radius: 18,
      border: true,
      maxWidthPercent: 100,
      maxHeightPercent: 100,
    },
    text: {
      fontFamily: null,
      textColor: null,
      scale: 1,
      lineHeight: 0.9,
      weight: null,
      metaWeight: null,
      footerWeight: null,
    },
    content: {
      pages: "upcoming",
      showMeta: true,
      showFooter: true,
      showChords: false,
      showSectionLabels: true,
      showSplitWords: false,
      showScrollbars: false,
    },
    image: { maxHeightPercent: 78, padding: 0 },
    clock: { ...DEFAULT_CLOCK_SETTINGS },
    watermark: { ...DEFAULT_WATERMARK_SETTINGS },
    video: { ...DEFAULT_VIDEO_SETTINGS },
    stream: defaultStreamSettings(),
  },
  {
    id: "chords",
    label: "Chords",
    friendlyName: "Chord charts",
    description: "Chords and current/upcoming pages for musicians.",
    template: "chords",
    enabled: true,
    aliases: [],
    fade: "template",
    fadeDurationMs: 240,
    stagePreviews: true,
    files: { enabled: false, primary: "lead_sheet", fallback: "chords" },
    showIn: { livePreviews: true, outputsMenu: true, musicians: true },
    background: "#000000",
    backgroundAlpha: 1,
    themeId: null,
    honourBlanking: true,
    layout: {
      align: "center",
      verticalAlign: "start",
      textAlign: "center",
      paddingX: 8,
      paddingTop: 6,
      paddingBottom: 4,
      maxWidthPercent: 100,
      maxHeightPercent: 100,
    },
    panel: {
      enabled: false,
      color: "#060a10",
      alpha: 0.8,
      paddingX: 28,
      paddingY: 20,
      radius: 18,
      border: true,
      maxWidthPercent: 100,
      maxHeightPercent: 100,
    },
    text: {
      fontFamily: null,
      textColor: null,
      scale: 1,
      lineHeight: 0.9,
      weight: null,
      metaWeight: null,
      footerWeight: null,
    },
    content: {
      pages: "upcoming",
      showMeta: true,
      showFooter: true,
      showChords: true,
      showSectionLabels: true,
      showSplitWords: true,
      showScrollbars: false,
    },
    image: { maxHeightPercent: 78, padding: 0 },
    clock: { ...DEFAULT_CLOCK_SETTINGS },
    watermark: { ...DEFAULT_WATERMARK_SETTINGS },
    video: { ...DEFAULT_VIDEO_SETTINGS },
    stream: defaultStreamSettings(),
  },
];

export type BackgroundKind = "image" | "video" | "css" | "svg";

/** Item-level override that explicitly suppresses the set-list background. */
export const NO_BACKGROUND_ID = "__none__";

/** Item/page override that explicitly suppresses the set-list stinger. */
export const NO_STINGER_ID = "__none__";

export type StingerKind = "svg" | "image";

export interface StingerAsset {
  id: string;
  name: string;
  kind: StingerKind;
  preset: string | null;
  imagePath: string | null;
  durationMs: number;
  render: string;
  createdAt: string;
  updatedAt: string;
}

export interface BackgroundColors {
  background: string;
  primary: string;
  secondary: string;
  accent: string;
}

export interface BackgroundAsset {
  id: string;
  name: string;
  kind: BackgroundKind;
  preset: string | null;
  imagePath: string | null;
  useGlobalColors: boolean;
  colors: BackgroundColors;
  render: string;
  createdAt: string;
  updatedAt: string;
}

export type TarpAspect = "16:9" | "16:10" | "flex";
export type TarpObjectKind = "text" | "markdown" | "image";
export type TarpAnimationType =
  | "fade-in"
  | "fade-out"
  | "slide-in"
  | "move"
  | "scale"
  | "rotate";

export type TarpBackground =
  | { type: "color"; color: string }
  | { type: "gradient"; from: string; to: string; angle: number }
  | { type: "image"; path: string };

export interface TarpAnimation {
  id: string;
  type: TarpAnimationType;
  delayMs: number;
  durationMs: number;
  easing: string;
}

export interface TarpObjectPlacement {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  opacity: number;
  fontSize: number | null;
  fontWeight: number | null;
  textAlign: "left" | "center" | "right";
  fit: "contain" | "cover";
  color: string | null;
  fontFamily: string | null;
  animations: TarpAnimation[];
}

export interface TarpObject {
  id: string;
  kind: TarpObjectKind;
  content: string;
  locked: boolean;
  visible: boolean;
  normal: TarpObjectPlacement;
  lowerthird: TarpObjectPlacement;
}

export interface TarpView {
  background: TarpBackground | null;
  backgroundId: string | null;
  fontFamily: string | null;
  textColor: string | null;
  objects: TarpObject[];
}

export interface TarpPageTransition {
  type: "cut" | "fade" | "move";
  durationMs: number;
  easing: string;
  objectMode: "animate" | "migrate";
}

export interface TarpPage {
  id: string;
  presentationId: string;
  position: number;
  name: string;
  themeId: string | null;
  startFromPrevious: boolean;
  transition: TarpPageTransition | null;
  normal: TarpView;
  lowerthird: TarpView;
  createdAt: string;
  updatedAt: string;
}

export interface TarpTheme {
  id: string;
  name: string;
  background: TarpBackground;
  fontFamily: string;
  textColor: string;
  accentColor: string;
  createdAt: string;
  updatedAt: string;
}

export interface TarpPresentationSummary {
  id: string;
  name: string;
  aspect: TarpAspect;
  themeId: string | null;
  pageCount: number;
  archivedAt: string | null;
  updatedAt: string;
}

export interface TarpPresentationDetail extends TarpPresentationSummary {
  pages: TarpPage[];
  createdAt: string;
}

export interface FontOption {
  id: string;
  label: string;
  family: string;
  source: "built-in" | "google" | "local";
  cssUrl: string | null;
  importedAt: string | null;
}

export interface SharedFontOption {
  id: string;
  label: string;
  family: string;
  cssUrl: string | null;
  importedAt: string | null;
}

export interface FontLibraryStatus {
  fonts: FontOption[];
  sharedFonts: SharedFontOption[];
  missingFonts: SharedFontOption[];
}

export interface FontDownloadFailure {
  id: string;
  label: string;
  error: string;
}

export interface FontDownloadReport {
  ok: boolean;
  downloaded: FontOption[];
  failed: FontDownloadFailure[];
}

export interface ControlTlsReport {
  enabled: boolean;
  status: ControlTlsStatus | null;
}

export interface ControlTlsStatus {
  source: "generated" | "provided";
  selfSigned: boolean;
  hasLocalCa: boolean;
  sslDir: string;
  certFile: string;
  keyFile: string;
  subject: string;
  issuer: string;
  validFrom: string;
  validTo: string;
  daysRemaining: number;
  warnings: string[];
}

export const DEFAULT_CHURCHSUITE_EMPTY_TYPES = [
  "Welcome",
  "Misc",
  "Countdown",
  "Prayers",
  "Announcement",
];

export const SONG_SHEET_FONTS = [
  { id: "Helvetica", label: "Helvetica (sans-serif)" },
  { id: "TimesRoman", label: "Times Roman (serif)" },
  { id: "Courier", label: "Courier (monospace)" },
] as const;

export type SongSheetFont = (typeof SONG_SHEET_FONTS)[number]["id"];

export const SONG_APPROVAL_MODES = ["not-required", "warning", "required"] as const;
export type SongApprovalMode = (typeof SONG_APPROVAL_MODES)[number];

export type SongTitleFilterMode = "text" | "regex";

export type MusiciansListenerProtocol = "http" | "https";

export interface MusiciansListenerStatus {
  enabled: boolean;
  port: number;
  protocol: MusiciansListenerProtocol;
  running: boolean;
  error: string | null;
}

export interface AppSettings {
  pageNavigation: "stop" | "next-item";
  autoShowOnPageChange: boolean;
  churchsuiteEmptyTypes: string[];
  defaultBibleTranslation: string | null;
  bibleShortNames: Record<string, string>;
  pageIdShortcuts: Record<string, string>;
  songSheetFontFamily: SongSheetFont;
  songSheetFontSize: number;
  songSheetColumns: number;
  songApproval: SongApprovalMode;
  songTitleFilter: string;
  songTitleFilterMode: SongTitleFilterMode;
  openLpRemoteUrl: string | null;
  musiciansListenerEnabled: boolean;
  musiciansListenerPort: number;
  musiciansListenerProtocol: MusiciansListenerProtocol;
}

export type AdapterMode = "off" | "local" | "shared";

export interface IntegrationSettings {
  songSelect: AdapterMode;
  churchSuite: AdapterMode;
  mqtt: AdapterMode;
  obs: AdapterMode;
  avBridge: AdapterMode;
  x32: AdapterMode;
  midi: AdapterMode;
}

export const INTEGRATION_PLACEMENTS = ["live", "automate", "self"] as const;
export type IntegrationPlacement = (typeof INTEGRATION_PLACEMENTS)[number];
export const DEFAULT_INTEGRATION_PLACEMENTS: IntegrationPlacement[] = ["live", "self"];

export const INTEGRATION_IDS = ["mqtt", "obs", "x32", "avBridge", "midi"] as const;
export type IntegrationId = (typeof INTEGRATION_IDS)[number];
export type AdapterPlacements = Record<IntegrationId, IntegrationPlacement[]>;

export const DEFAULT_ADAPTER_PLACEMENTS: AdapterPlacements = {
  mqtt: [...DEFAULT_INTEGRATION_PLACEMENTS],
  obs: [...DEFAULT_INTEGRATION_PLACEMENTS],
  x32: [...DEFAULT_INTEGRATION_PLACEMENTS],
  avBridge: [...DEFAULT_INTEGRATION_PLACEMENTS],
  midi: [...DEFAULT_INTEGRATION_PLACEMENTS],
};

export type MqttProtocol = "" | "mqtt" | "mqtts" | "ws" | "wss";
export type MqttHttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface MqttIncomingMapping {
  id: string;
  enabled: boolean;
  command: string;
  method: MqttHttpMethod;
  path: string;
  bodyTemplate: string;
  sourceClients: string[];
}

export interface MqttControlOption {
  label: string;
  payload: string;
}

export interface MqttControl {
  id: string;
  enabled: boolean;
  label: string;
  path: string;
  usePrefix: boolean;
  type: "button" | "select" | "slider";
  payload: string;
  options: MqttControlOption[];
  placement: "live" | "menu";
  /** Optional UI group title used to keep related controls together. */
  group: string;
  /** Optional topic that reports the control state. Uses the same prefix setting. */
  feedbackTopic: string;
  /** Comma-separated payload value(s) that mark the control active. */
  feedbackOnValue: string;
  /** Active feedback colour as a six-digit hex value. */
  feedbackColour: string;
  /** Slider minimum. */
  min: number;
  /** Slider maximum. */
  max: number;
}

export interface MqttSettings {
  brokerUrl: string;
  protocol: MqttProtocol;
  username: string;
  clientId: string;
  hasPassword: boolean;
  incomingPrefix: string;
  mappings: MqttIncomingMapping[];
  outgoingPrefix: string;
  publishDebug: boolean;
  publishInformation: boolean;
  publishEvents: boolean;
  controls: MqttControl[];
  placements: IntegrationPlacement[];
}

export interface MqttSettingsInput extends Omit<MqttSettings, "hasPassword"> {
  password?: string;
  clearPassword?: boolean;
}

export interface MqttStatus {
  enabled: boolean;
  configured: boolean;
  connected: boolean;
  brokerUrl: string;
  clientId: string;
  lastError: string | null;
  lastConnectedAt: string | null;
  lastMessageAt: string | null;
  subscriptions: string[];
}

export interface MqttControlFeedback {
  value: string;
  at: string;
  active: boolean;
  colour: string | null;
}

export interface MqttPublicControl {
  id: string;
  label: string;
  type: "button" | "select" | "slider";
  placement: "live" | "menu";
  group: string;
  options: Array<{ label: string }>;
  min: number;
  max: number;
  feedback: MqttControlFeedback | null;
}

export interface SharedAdapterSettings {
  songSelect?: boolean;
  churchSuite?: boolean;
  mqtt?: Omit<MqttSettings, "hasPassword" | "clientId"> | null;
  obs?: Omit<ObsSettings, "hasPassword"> | null;
  avBridge?: AvBridgeSharedSettings | null;
  x32?: Omit<X32Settings, "hasToken"> | null;
  midi?: Omit<MidiSettings, "hasToken"> | null;
}

export type ObsProtocol = "ws" | "wss";

export type ObsControlPlacement = "obs" | "transport" | "both";

export type ObsControlAction = "command" | "scene";

export type ObsControlConfirm = "never" | "on" | "off" | "always";

export type ObsControlTargetState = "on" | "off" | "unknown";

export interface ObsControl {
  id: string;
  enabled: boolean;
  label: string;
  command: string;
  placement: ObsControlPlacement;
  action: ObsControlAction;
  sceneName: string | null;
  group: string;
  confirm: ObsControlConfirm;
}

export interface ObsSettings {
  host: string;
  protocol: ObsProtocol;
  hasPassword: boolean;
  pagePrevious: string;
  pageNext: string;
  sourceNameOverride: boolean;
  sourceName: string;
  commands: ObsControl[];
  placements: IntegrationPlacement[];
}

export interface ObsSettingsInput extends Omit<ObsSettings, "hasPassword"> {
  password?: string;
  clearPassword?: boolean;
}

export type ObsStreamAction = "toggle" | "start" | "stop";

export interface ObsStatus {
  configured: boolean;
  connected: boolean;
  streaming: boolean;
  recording: boolean;
  virtualCamera: boolean;
  replayBuffer: boolean;
  studioMode: boolean;
  programScene: string | null;
  previewScene: string | null;
  host: string;
  protocol: ObsProtocol;
  lastError: string | null;
  lastConnectedAt: string | null;
  webSocketVersion: string | null;
  obsVersion: string | null;
}

export interface ObsPublicControl {
  id: string;
  label: string;
  placement: ObsControlPlacement;
  streamAction: ObsStreamAction | null;
  sceneName: string | null;
  group: string;
  confirm: ObsControlConfirm;
  targetState: ObsControlTargetState;
}

export interface ObsSourceOverride {
  enabled: boolean;
  sourceName: string;
}

export type AvBridgeBank = "A" | "B";

export interface AvBridgeState {
  inputA: number;
  inputB: number;
  transformerA: boolean;
  transformerB: boolean;
  fader: number;
  outputFade: number;
}

export interface AvBridgeConnection {
  id: string;
  url: string;
  hasToken: boolean;
}

export interface AvBridgeConnectionInput extends Omit<AvBridgeConnection, "hasToken"> {
  token?: string;
  clearToken?: boolean;
}

export interface AvBridgeX32Slider {
  id: string;
  target: X32ControlTarget;
  number?: number;
  label: string;
}

export interface AvBridgeDevice {
  connectionId: string;
  id: string;
  enabled: boolean;
  model: string;
  modelDescription: string;
  x32Sliders: AvBridgeX32Slider[];
  mappings: MidiMapping[];
}

export interface AvBridgeSettings {
  connections: AvBridgeConnection[];
  devices: AvBridgeDevice[];
  placements: IntegrationPlacement[];
}

export interface AvBridgeSettingsInput {
  connections: AvBridgeConnectionInput[];
  devices: AvBridgeDevice[];
  placements: IntegrationPlacement[];
}

export interface AvBridgeSharedConnection {
  id: string;
  url: string;
}

export interface AvBridgeSharedSettings {
  connections: AvBridgeSharedConnection[];
  devices: AvBridgeDevice[];
  placements: IntegrationPlacement[];
}

export interface AvBridgeDeviceStatus {
  connectionId: string;
  id: string;
  enabled: boolean;
  model: string;
  modelDescription: string;
  connected: boolean;
  deviceConnected: boolean;
  midiSource: string;
  midiChannel: number | null;
  state: AvBridgeState | X32State | Record<string, unknown>;
  lastError: string | null;
  lastConnectedAt: string | null;
  lastEventAt: string | null;
  events: MidiEvent[];
  x32Sliders: AvBridgeX32Slider[];
  mappings: MidiMapping[];
}

export interface AvBridgeConnectionStatus {
  id: string;
  url: string;
  connected: boolean;
  deviceCount: number;
  connectedDevices: number;
  lastError: string | null;
  lastConnectedAt: string | null;
}

export interface AvBridgeStatus {
  configured: boolean;
  connections: AvBridgeConnectionStatus[];
  devices: AvBridgeDeviceStatus[];
}

export interface AvBridgeCommand {
  connectionId: string;
  deviceId: string;
  command: "input" | "transformer" | "fader" | "outputFade" | "mute" | "pan";
  bank?: AvBridgeBank;
  input?: number;
  target?: X32ControlTarget;
  number?: number;
  active?: boolean;
  value?: number;
}

export const X32_CONTROL_TARGETS = [
  "channel",
  "dca",
  "matrix",
  "bus",
  "aux",
  "fx",
  "main",
  "mainc",
] as const;

export type X32ControlTarget = (typeof X32_CONTROL_TARGETS)[number];

export const X32_TARGET_LIMITS: Record<X32ControlTarget, number | null> = {
  channel: 32,
  dca: 8,
  matrix: 6,
  bus: 16,
  aux: 8,
  fx: 8,
  main: null,
  mainc: null,
};

export const X32_TARGET_LABELS: Record<X32ControlTarget, string> = {
  channel: "Channel",
  dca: "DCA",
  matrix: "Matrix",
  bus: "Bus",
  aux: "Aux",
  fx: "FX return",
  main: "Main LR",
  mainc: "Main C",
};

export const X32_TARGET_KEYS: Record<X32ControlTarget, string> = {
  channel: "ch",
  dca: "dca",
  matrix: "matrix",
  bus: "bus",
  aux: "aux",
  fx: "fx",
  main: "main",
  mainc: "mainc",
};

export function x32ControlKey(target: X32ControlTarget, number?: number): string {
  return X32_TARGET_LIMITS[target] === null
    ? X32_TARGET_KEYS[target]
    : `${X32_TARGET_KEYS[target]}${number}`;
}

export interface X32State {
  faders: Record<string, number>;
  mutes: Record<string, boolean>;
  pans: Record<string, number>;
}

export interface X32Settings {
  url: string;
  hasToken: boolean;
  placements: IntegrationPlacement[];
}

export interface X32SettingsInput extends Omit<X32Settings, "hasToken"> {
  token?: string;
  clearToken?: boolean;
}

export interface X32Status {
  configured: boolean;
  connected: boolean;
  url: string;
  lastError: string | null;
  lastConnectedAt: string | null;
  model: string | null;
  modelDescription: string | null;
  midiSource: string | null;
  midiChannel: number | null;
  state: X32State;
}

export interface X32Command {
  command: "fader" | "mute" | "pan";
  target: X32ControlTarget;
  number?: number;
  value?: number;
  active?: boolean;
}

export const MIDI_EVENT_TYPES = [
  "noteOn",
  "noteOff",
  "controlChange",
  "programChange",
  "pitchBend",
  "channelPressure",
  "polyAftertouch",
  "chord",
  "sysex",
  "clock",
  "start",
  "continue",
  "stop",
  "activeSensing",
  "reset",
  "tuneRequest",
  "mtcQuarterFrame",
  "songPosition",
  "songSelect",
  "other",
] as const;

export type MidiEventType = (typeof MIDI_EVENT_TYPES)[number];
export const MIDI_MAPPING_EVENT_TYPES = ["any", ...MIDI_EVENT_TYPES] as const;

export interface MidiEvent {
  sequence?: number;
  type: MidiEventType;
  channel?: number;
  status?: number;
  number?: number;
  value?: number;
  data?: number[];
  raw?: number[];
  chord?: string[];
  chordName?: string;
  timestamp?: string;
}

export interface MidiDeviceInfo {
  id: string;
  model: string;
  modelDescription: string;
  connected: boolean;
  midiSource: string;
  midiChannel: number | null;
  state?: Record<string, unknown>;
}

/**
 * Exact MIDI value, "none" to require the field to be absent, or null to match any.
 * A numeric 0 is a real MIDI value and is distinct from an absent field.
 */
export type MidiMatchValue = number | "none" | null;

export interface MidiMapping {
  id: string;
  enabled: boolean;
  label: string;
  eventType: "any" | MidiEventType;
  channel: MidiMatchValue;
  number: MidiMatchValue;
  value: MidiMatchValue;
  chordName: string | null;
  method: MqttHttpMethod;
  path: string;
  bodyTemplate: string;
}

export interface MidiSettings {
  bridgeUrl: string;
  deviceId: string;
  mappings: MidiMapping[];
  hasToken: boolean;
  placements: IntegrationPlacement[];
}

export interface MidiSettingsInput extends Omit<MidiSettings, "hasToken"> {
  token?: string;
  clearToken?: boolean;
}

export interface MidiStatus {
  enabled: boolean;
  configured: boolean;
  connected: boolean;
  deviceConnected: boolean;
  bridgeUrl: string;
  deviceId: string;
  device: MidiDeviceInfo | null;
  lastError: string | null;
  lastConnectedAt: string | null;
  lastEventAt: string | null;
  events: MidiEvent[];
}

export interface ObsSceneList {
  scenes: string[];
  studioMode: boolean;
  programScene: string | null;
  previewScene: string | null;
}

export interface GitSettings {
  autoSave: boolean;
  autoPush: boolean;
  pullIntervalSeconds: number;
  mergeMode: "ff-only" | "merge";
}

export interface GitConflict {
  id: string;
  repository: string;
  kind: "push" | "pull";
  message: string;
  paths: string[];
  localCommit: string | null;
  remoteCommit: string | null;
  detectedAt: string;
}

export interface GitRepositoryStatus {
  name: string;
  path: string;
  remote: string | null;
  branch: string;
  optional: boolean;
  lfs: string;
  autoSave: boolean;
  autoPush: boolean;
  lastPullAt: string | null;
  lastPushAt: string | null;
  localCommit: string | null;
  error: string | null;
  conflict: GitConflict | null;
  nextPushRetryAt: string | null;
  pushAttempts: number;
}

export interface GitStatus {
  enabled: boolean;
  autoSave: boolean;
  autoPush: boolean;
  pullIntervalSeconds: number;
  mergeMode: "ff-only" | "merge";
  repositories: GitRepositoryStatus[];
}

export interface ChurchSuitePlanSummary {
  id: number;
  identifier: string | null;
  name: string;
  date: string;
  time: string | null;
  status: string;
}

export interface SongMatchSummary {
  id: string;
  title: string;
  alternateTitles: string | null;
  author: string | null;
  copyright: string | null;
  ccli: string | null;
  key: string | null;
  source?: string;
  firstLines: string;
  score: number;
  priority: number;
  reasons: string[];
}

export interface SongAlternative extends SongMatchSummary {
  lyrics: string;
  lyricsMarkdown: boolean;
  known: boolean;
}

export type VerseOrderSource = "setlist" | "song" | "generated" | "none";

export interface ChurchSuiteBibleReading {
  reference: string;
  translation: string;
  translationName: string;
  book: number;
  bookName: string;
  chapter: number;
  from: number;
  to: number;
  fromPart: string | null;
  toPart: string | null;
  verseCount: number;
  summary: string;
  preview: string;
}

export interface ChurchSuiteItemPreview {
  id: number;
  order: number;
  typeId: number | null;
  typeName: string;
  name: string;
  isSong: boolean;
  key: string | null;
  author: string | null;
  notes: string | null;
  duration: number | null;
  reading: ChurchSuiteBibleReading | null;
  action: "song" | "placeholder" | "empty" | "skip";
  matchedSong: {
    id: string;
    title: string;
    key: string | null;
  } | null;
  matchCandidates: SongMatchSummary[];
}

export interface ChurchSuitePlanPreview {
  plan: ChurchSuitePlanSummary;
  items: ChurchSuiteItemPreview[];
  existingSetlist: ChurchSuiteExistingSetlist | null;
  songCount: number;
  matchedCount: number;
  placeholderCount: number;
  emptyCount: number;
}

export interface ChurchSuiteExistingSetlist {
  id: string;
  name: string;
  serviceDate: string;
  serviceTime: string | null;
  updatedAt: string;
  itemCount: number;
}

export interface ChurchSuiteSyncFieldChange {
  label: string;
  before: string | null;
  after: string | null;
}

export interface ChurchSuiteSyncChange {
  kind: "added" | "removed" | "updated" | "setlist";
  title: string;
  detail: string | null;
  fields: ChurchSuiteSyncFieldChange[];
}

export interface ChurchSuiteSyncSummary {
  added: number;
  updated: number;
  removed: number;
  unchanged: number;
  manual: number;
}

export interface ChurchSuiteSyncPreview {
  existingSetlist: ChurchSuiteExistingSetlist;
  changes: ChurchSuiteSyncChange[];
  summary: ChurchSuiteSyncSummary;
}

export interface ChurchSuiteImportReport {
  setlistId: string;
  setlistName: string;
  mode: "created" | "updated";
  itemCount: number;
  songsMatched: number;
  placeholders: number;
  emptyItems: number;
  skipped: number;
  added: number;
  updated: number;
  removed: number;
  unchanged: number;
  manual: number;
}

export interface SongSelectWatchFile {
  path: string;
  status: "imported" | "updated" | "skipped" | "error";
  message: string | null;
  songId: string | null;
  songTitle: string | null;
  processedAt: string;
}

export interface SongSelectWatchStatus {
  enabled: boolean;
  directory: string;
  intervalSeconds: number;
  running: boolean;
  lastScanAt: string | null;
  lastError: string | null;
  pendingFiles: number;
  recent: SongSelectWatchFile[];
}

export interface SongSelectWatchReport {
  scanned: number;
  imported: number;
  updated: number;
  skipped: number;
  errors: number;
  files: SongSelectWatchFile[];
}

export interface LiveAutoplaySettings {
  autoplay: boolean;
  mode: PlaybackMode;
  delaySeconds: number;
}

export interface LiveAutoplayState extends LiveAutoplaySettings {
  itemIndex: number;
  itemKind: "image_list" | "tarp";
  overridden: boolean;
}

export interface LiveVideoPlayback {
  path: string;
  currentTime: number;
  duration: number;
  playing: boolean;
  outputId?: string;
  updatedAt: number;
}

export interface LiveBackingPlayback {
  path: string;
  currentTime: number;
  duration: number;
  playing: boolean;
  /** True when the display browser blocked unmuted autoplay. */
  blocked?: boolean;
  outputId?: string;
  updatedAt: number;
}

export interface LiveRefreshChangeSummary {
  added: number;
  removed: number;
  changed: number;
  reordered: number;
  total: number;
}

export interface LiveState {
  sessionId: string;
  setlistId: string | null;
  setlistName: string;
  status: "idle" | "live" | "rehearsal" | "ended";
  itemIndex: number;
  pageIndex: number;
  pageCount: number;
  pagesOutOfDate: boolean;
  /** Live page indexes whose edited content is waiting for a reload. */
  outOfDatePages?: number[];
  /** Queued page indexes whose edited content is waiting for a reload. */
  queuedOutOfDatePages?: number[];
  stagePreview: boolean;
  /** Forward page previous/next to the configured OBS browser source. */
  obsForward: boolean;
  /** Destination for the remote clicker endpoints (`r-prev` / `r-next`). */
  rClickerTarget: "sm" | "obs";
  mode:
    | "song"
    | "text"
    | "bible"
    | "image"
    | "image_list"
    | "video"
    | "tarp"
    | "blank"
    | "idle";
  title: string;
  blank: boolean;
  transition: "fade" | "scroll";
  halfPageMode: boolean;
  halfPageOffset: number;
  maxLines: number;
  transpose: number;
  verseOrder: string | null;
  verseOrderSource: VerseOrderSource;
  pageNames: string[];
  savedVerseOrders: SongVerseOrder[];
  /** Last video seek requested from the transport. */
  videoSeek?: { seconds: number; token: number } | null;
  /** Latest playback position reported by a display showing a video. */
  videoPlayback?: LiveVideoPlayback | null;
  /** Latest playback position reported by a display playing the backing track. */
  backingPlayback?: LiveBackingPlayback | null;
  footer: string;
  bibleVerseNumbers: boolean;
  pages: LivePage[];
  items: LiveItemSummary[];
  songAssets?: SongAsset[];
  queuedSongAssets?: SongAsset[];
  background?: { render: string; global?: boolean } | null;
  templates?: Record<string, DisplayTemplate>;
  outputs?: Record<string, DisplayOutput>;
  displayConfig?: DisplayConfig;
  queuedItemIndex?: number | null;
  queuedTitle?: string | null;
  queuedPages?: LivePage[];
  queuedMaxLines: number | null;
  queuedVerseOrder?: string | null;
  queuedVerseOrderSource?: VerseOrderSource;
  queuedPageNames?: string[];
  queuedSavedVerseOrders?: SongVerseOrder[];
  appendedItems?: number[];
  autoplay?: LiveAutoplayState | null;
  autoplayOverrides?: Record<string, LiveAutoplaySettings>;
  version: number;
  updatedAt: string;
  pendingUpdate: boolean;
  pendingRevision: number | null;
  /** Number of set-list item changes waiting to be refreshed into the live items list. */
  refreshChangeCount: number;
  /** Breakdown of the pending set-list changes for the refresh tooltip. */
  refreshChangeSummary: LiveRefreshChangeSummary | null;
  /** Backing track attached to the current live song item, if enabled. */
  backingTrack: LiveBackingTrack | null;
  /** Backing track for the selected queued item, if it has one enabled. */
  queuedBackingTrack?: LiveBackingTrack | null;
}

export interface LayoutItem {
  i: string;
  x: number;
  y: number;
  w: number;
  h: number;
  minW?: number;
  minH?: number;
  maxW?: number;
  maxH?: number;
  static?: boolean;
}

export interface WidgetConfig {
  type: string;
  props?: Record<string, unknown>;
}

export interface DashboardWidgetDefinition {
  type: string;
  label: string;
  description: string;
  defaultW: number;
  defaultH: number;
  minW: number;
  minH: number;
}

export const DASHBOARD_WIDGETS: DashboardWidgetDefinition[] = [
  {
    type: "pages",
    label: "Page list",
    description: "Live page navigation for the current item.",
    defaultW: 6,
    defaultH: 8,
    minW: 4,
    minH: 4,
  },
  {
    type: "setlist",
    label: "Set list",
    description: "Live set-list items and queue navigation.",
    defaultW: 6,
    defaultH: 8,
    minW: 4,
    minH: 4,
  },
  {
    type: "preview",
    label: "Slide preview",
    description: "Preview of the current or full-screen display.",
    defaultW: 6,
    defaultH: 4,
    minW: 4,
    minH: 3,
  },
  {
    type: "transport",
    label: "Transport",
    description: "Live transport controls for pages, items and blanking.",
    defaultW: 6,
    defaultH: 4,
    minW: 4,
    minH: 3,
  },
  {
    type: "quicktext",
    label: "Quick text",
    description: "Send a quick text item to the live output.",
    defaultW: 6,
    defaultH: 4,
    minW: 4,
    minH: 3,
  },
];

export interface DashboardLayout {
  version: 1;
  layouts: {
    lg: LayoutItem[];
    md?: LayoutItem[];
    sm?: LayoutItem[];
  };
  widgets: Record<string, WidgetConfig>;
}

export interface SongPageIdChange {
  from: string;
  to: string;
}

export interface SimplifiedSongPageIds {
  lyrics: string;
  verseOrder: string | null;
  changes: SongPageIdChange[];
}

export interface SongPageIdFixPreview {
  songId: string;
  title: string;
  changes: SongPageIdChange[];
  lyricsChanged: boolean;
  verseOrderChanged: boolean;
}

export interface SongPageIdFixScan {
  songs: SongPageIdFixPreview[];
  totalSongs: number;
  totalLabels: number;
}

export interface SongLowercaseChordChange {
  from: string;
  to: string;
  count: number;
}

export interface SongLowercaseChordFixPreview {
  songId: string;
  title: string;
  changes: SongLowercaseChordChange[];
  lyricsChanged: boolean;
}

export interface SongLowercaseChordFixScan {
  songs: SongLowercaseChordFixPreview[];
  totalSongs: number;
  totalChords: number;
}

export interface SongLowercaseChordFix {
  lyrics: string;
  changes: SongLowercaseChordChange[];
}

function sectionPageId(value: string): { canonical: string; id: string } | null {
  const cleaned = value
    .trim()
    .replace(/[:\-–—]+$/g, "")
    .replace(/\s+/g, " ");
  if (!cleaned) return null;

  // Compact page IDs are lowercase. Keeping this check case-sensitive means
  // [C], [B] and [E] continue to be treated as chords rather than sections.
  const compactSingle: Record<string, string> = {
    v: "verse",
    c: "chorus",
    b: "bridge",
    i: "intro",
    o: "outro",
    e: "ending",
    t: "tag",
    r: "refrain",
    p: "prechorus",
    in: "intro",
    out: "outro",
  };
  if (compactSingle[cleaned]) return { canonical: compactSingle[cleaned], id: cleaned };

  const patterns: Array<[RegExp, string, string]> = [
    [/^verse(?:\s*(\d+[a-z]?))?$/i, "v", "verse"],
    [/^v(\d+[a-z]?)$/i, "v", "verse"],
    [/^chorus(?:\s*(\d+[a-z]?))?$/i, "c", "chorus"],
    [/^c(\d+[a-z]?)$/i, "c", "chorus"],
    [/^(?:pre[-\s]?chorus|pc)(?:\s*(\d+[a-z]?))?$/i, "pc", "prechorus"],
    // OpenLP stores pre-choruses as type "p" + label, for example p1.
    [/^p(\d+[a-z]?)$/i, "p", "prechorus"],
    [/^bridge(?:\s*(\d+[a-z]?))?$/i, "b", "bridge"],
    [/^b(\d+[a-z]?)$/i, "b", "bridge"],
    [/^intro(?:\s*(\d+[a-z]?))?$/i, "i", "intro"],
    [/^i(\d+[a-z]?)$/i, "i", "intro"],
    [/^outro(?:\s*(\d+[a-z]?))?$/i, "o", "outro"],
    [/^o(\d+[a-z]?)$/i, "o", "outro"],
    [/^ending(?:\s*(\d+[a-z]?))?$/i, "e", "ending"],
    [/^e(\d+[a-z]?)$/i, "e", "ending"],
    [/^tag(?:\s*(\d+[a-z]?))?$/i, "t", "tag"],
    [/^(?:turnaround|turn|tr)(?:\s*(\d+[a-z]?))?$/i, "tr", "turnaround"],
    [/^(?:interlude|il)(?:\s*(\d+[a-z]?))?$/i, "il", "interlude"],
    [/^(?:instrumental|ins|inst|instr|int)(?:\s*(\d+[a-z]?))?$/i, "ins", "instrumental"],
    [/^refrain(?:\s*(\d+[a-z]?))?$/i, "r", "refrain"],
  ];
  for (const [pattern, prefix, canonicalPrefix] of patterns) {
    const match = cleaned.match(pattern);
    if (match) {
      const suffix = (match[1] ?? "").toLowerCase();
      return {
        canonical: `${canonicalPrefix}${suffix}`,
        id: `${prefix}${suffix}`,
      };
    }
  }

  // Labels without spaces are already compact page ids; leave them alone so
  // lines such as [C] / [G] remain chord markers rather than section labels.
  if (!cleaned.includes(" ")) return null;
  const words = cleaned.toLowerCase().split(/\s+/).filter(Boolean);
  const id =
    words.length > 1
      ? words.map((word) => word[0]).join("")
      : cleaned.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 4);
  return id ? { canonical: `custom:${id}`, id } : null;
}

function pageIdToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function cleanPageId(value: string): string {
  return value.toLowerCase().replace(/\s+/g, "").replace(/[^a-z0-9_-]+/g, "");
}

export function suggestSongPageId(value: string): string | null {
  return sectionPageId(value)?.id ?? null;
}

function uppercaseChordRoots(value: string): string {
  return value.replace(/(^|\/)([a-g])/g, (_match, prefix: string, letter: string) =>
    `${prefix}${letter.toUpperCase()}`,
  );
}

function compactSectionLike(value: string): boolean {
  const cleaned = value.trim();
  return (
    suggestSongPageId(cleaned) !== null ||
    /^(?:[vcbioetrp](?:\d+[a-z]?)?|(?:pc|tr|il|ins|inst|instr|int|in|out|vp)(?:\d+[a-z]?)?)$/i.test(
      cleaned,
    )
  );
}

/**
 * Correct lowercase chord roots while leaving known compact section labels
 * alone. Inline [c]/[e]/[b] tokens are treated as chords; standalone [c] or
 * [c1] lines remain section labels. Chord-only lines are only rewritten when
 * another chord already provides context, unless every token is a section.
 * Numeric suffixes on a chord line (for example [c2] next to [Gmaj7]) are
 * chords, not section labels.
 */
export function fixLowercaseChords(lyrics: string): SongLowercaseChordFix {
  const changes = new Map<string, SongLowercaseChordChange>();
  let changed = false;
  const lines = lyrics.replace(/\r\n?/g, "\n").split("\n").map((line) => {
    const matches = [...line.matchAll(/\[([^\]]+)\]/g)];
    if (!matches.length) return line;
    const tokens = matches.map((match) => match[1].trim());
    const bracketOnly = line.replace(/\[[^\]]+\]/g, "").trim() === "";
    const hasUppercaseChord = tokens.some((token) => isSongChordToken(token));
    const allSections = tokens.every(compactSectionLike);
    const treatAsChordLine = bracketOnly
      ? tokens.length === 1
        ? !allSections
        : hasUppercaseChord || !allSections
      : false;

    return line.replace(/\[([^\]]+)\]/g, (whole, raw: string) => {
      const token = raw.trim();
      const allow = !bracketOnly || treatAsChordLine;
      if (!allow) return whole;
      const candidate = uppercaseChordRoots(token);
      if (candidate === token || !isSongChordToken(candidate)) return whole;
      changed = true;
      const key = `${token}\u0000${candidate}`;
      const existing = changes.get(key);
      if (existing) existing.count += 1;
      else changes.set(key, { from: token, to: candidate, count: 1 });
      return `[${candidate}]`;
    });
  });

  return {
    lyrics: changed ? lines.join("\n") : lyrics,
    changes: [...changes.values()].sort(
      (a, b) => b.count - a.count || a.from.localeCompare(b.from),
    ),
  };
}

export type SongInstructionKind =
  | "last-time"
  | "jump"
  | "ending"
  | "repeat"
  | "count"
  | "other";

export interface SongInstructionMatch {
  /** Parenthesised instruction, including parentheses. */
  text: string;
  /** Instruction text without parentheses. */
  inner: string;
  /** One-based line number in the source lyrics. */
  line: number;
  /** Compact page ID of the section containing the instruction. */
  section: string | null;
  /** Compact page ID the instruction points at, when recognised. */
  target: string | null;
  kind: SongInstructionKind;
}

export interface SongInstructionAnalysis {
  instructions: SongInstructionMatch[];
  suggestedVerseOrder: string | null;
  suggestedOrderReason: string | null;
}

export interface SongInstructionRemoval {
  lyrics: string;
  removed: SongInstructionMatch[];
}

export interface SongInstructionItalics {
  lyrics: string;
  italicized: SongInstructionMatch[];
}

const INSTRUCTION_SECTION_WORDS: Record<string, string[]> = {
  v: ["verse"],
  verse: ["v"],
  c: ["chorus"],
  chorus: ["c"],
  b: ["bridge"],
  bridge: ["b"],
  i: ["intro", "in"],
  intro: ["i", "in"],
  in: ["intro", "i"],
  o: ["out", "outro"],
  out: ["o", "outro"],
  outro: ["o", "out"],
  e: ["ending"],
  ending: ["e"],
  t: ["tag"],
  tag: ["t"],
  r: ["refrain"],
  refrain: ["r"],
  p: ["prechorus", "pc"],
  pc: ["prechorus", "p"],
  prechorus: ["pc", "p"],
  tr: ["turnaround", "turn"],
  turnaround: ["tr", "turn"],
  turn: ["tr", "turnaround"],
  il: ["interlude"],
  interlude: ["il"],
  ins: ["instrumental", "inst", "int"],
  inst: ["instrumental", "ins", "int"],
  int: ["instrumental", "ins", "inst"],
  instrumental: ["ins", "inst", "int"],
};

const INSTRUCTION_PREFIXES = Object.keys(INSTRUCTION_SECTION_WORDS).sort(
  (a, b) => b.length - a.length,
);

function instructionToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function cleanInstructionTarget(value: string): string {
  return value
    .replace(/[.;:,]+$/g, "")
    .replace(/^the\s+/i, "")
    .trim();
}

function songInstructionKind(inner: string): SongInstructionKind | null {
  const value = inner.trim();
  if (/^last\s+time\b/i.test(value)) return "last-time";
  if (/^(?:1st|2nd|3rd|first|second|third|final)\s+ending\b/i.test(value)) return "ending";
  if (/^repeat\b/i.test(value)) return "repeat";
  if (
    /^(?:back\s+to|to)\s+(?:the\s+)?(?:chorus|verse|bridge|intro|outro|ending|tag|turnaround|instrumental|interlude|pre-?chorus|refrain|v\d|c\d|b\d|o|out|in|i)\b/i.test(
      value,
    )
  ) {
    return "jump";
  }
  if (/^(?:tag|vamp|instrumental|interlude|ending|end)\b/i.test(value)) return "other";
  if (/^(?:x\s*\d+|\d+\s*x)$/i.test(value)) return "count";
  return null;
}

/**
 * True for simple repeat annotations such as (repeat), (x2), (x3) or (2x).
 * These can safely stay in the lyrics as italic performance notes.
 */
export function isRepeatCountInstruction(
  instruction: SongInstructionMatch | string,
): boolean {
  const inner =
    typeof instruction === "string" ? instruction : instruction.inner;
  return /^(?:repeat|x\s*\d+|\d+\s*x)$/i.test(inner.trim());
}

/**
 * True when the parenthesised instruction is already wrapped in markup such as
 * Markdown/RST emphasis, inline code, strikethrough or simple HTML emphasis.
 */
function markedUpInstruction(
  line: string,
  offset: number,
  length: number,
): boolean {
  const before = line[offset - 1] ?? "";
  const after = line[offset + length] ?? "";
  if (before && before === after && /[*_~`]/.test(before)) return true;
  const beforeText = line.slice(0, offset);
  const afterText = line.slice(offset + length);
  return (
    /<(?:em|i|strong|b|code|span)\b[^>]*>\s*$/i.test(beforeText) &&
    /^\s*<\/(?:em|i|strong|b|code|span)>/i.test(afterText)
  );
}

function songInstructionTarget(inner: string): string | null {
  const lastTime = inner.match(/^last\s+time(?:\s+through)?\s+(?:to\s+)?(.+)$/i);
  if (lastTime) return cleanInstructionTarget(lastTime[1]);
  const jump = inner.match(/^(?:back\s+to|to)\s+(.+)$/i);
  if (jump) return cleanInstructionTarget(jump[1]);
  const repeat = inner.match(/^repeat\s+(?:the\s+)?(.+)$/i);
  if (repeat) return cleanInstructionTarget(repeat[1]);
  return null;
}

interface InstructionSection {
  id: string;
  label: string;
}

function instructionSectionAliases(section: InstructionSection): Set<string> {
  const aliases = new Set<string>();
  const add = (value: string) => {
    const token = instructionToken(value);
    if (token) aliases.add(token);
  };
  add(section.label);
  add(section.id);
  const id = instructionToken(section.id);
  for (const prefix of INSTRUCTION_PREFIXES) {
    if (!id.startsWith(prefix)) continue;
    const suffix = id.slice(prefix.length);
    if (!/^\d*[a-z]?$/.test(suffix)) continue;
    for (const word of INSTRUCTION_SECTION_WORDS[prefix] ?? []) add(`${word}${suffix}`);
    break;
  }
  return aliases;
}

function resolveInstructionSection(
  phrase: string,
  sections: InstructionSection[],
): string | null {
  const target = {
    id: suggestSongPageId(phrase) ?? instructionToken(phrase),
    label: phrase,
  };
  const targetAliases = instructionSectionAliases(target);
  for (const section of sections) {
    const aliases = instructionSectionAliases(section);
    if ([...targetAliases].some((alias) => aliases.has(alias))) return section.id;
  }
  return null;
}

function suggestInstructionOrder(
  instructions: SongInstructionMatch[],
  sections: InstructionSection[],
  allSectionIds: string[],
): Pick<SongInstructionAnalysis, "suggestedVerseOrder" | "suggestedOrderReason"> {
  const instruction = instructions.find(
    (entry) => entry.kind === "last-time" && entry.section && entry.target,
  );
  if (!instruction?.section || !instruction.target) {
    return { suggestedVerseOrder: null, suggestedOrderReason: null };
  }
  const ids = [...new Set(sections.map((section) => section.id))];
  const verses = ids.filter((id) => /^v\d+[a-z]?$/i.test(id));
  if (verses.length < 2) {
    return { suggestedVerseOrder: null, suggestedOrderReason: null };
  }

  const source = instruction.section;
  const target = instruction.target;
  if (source === target || !/^c\d*[a-z]?$/i.test(source)) {
    return { suggestedVerseOrder: null, suggestedOrderReason: null };
  }
  const firstVerse = ids.indexOf(verses[0]);
  const prefix = ids
    .slice(0, firstVerse)
    .filter((id) => id !== source && id !== target && !verses.includes(id));
  const order = [...prefix];
  verses.forEach((verse, index) => {
    order.push(verse);
    if (source !== verse) order.push(source);
    if (index === verses.length - 1 && target !== source) order.push(target);
  });
  // Keep duplicate section blocks (for example two turnarounds) in the
  // suggested order so the renderer does not append an unused copy later.
  const coreCounts = new Map<string, number>();
  for (const id of order) coreCounts.set(id, (coreCounts.get(id) ?? 0) + 1);
  const seenCounts = new Map<string, number>();
  for (const id of allSectionIds) {
    const seen = (seenCounts.get(id) ?? 0) + 1;
    seenCounts.set(id, seen);
    if (seen <= (coreCounts.get(id) ?? 0)) continue;
    order.push(id);
  }

  const sourceLabel = sections.find((section) => section.id === source)?.label ?? source;
  const targetLabel = sections.find((section) => section.id === target)?.label ?? target;
  const labelById = new Map(sections.map((section) => [section.id, section.label]));
  return {
    suggestedVerseOrder: formatVerseOrder(
      order.map((id) => labelById.get(id) ?? id),
    ),
    suggestedOrderReason: `${instruction.text} — repeat ${sourceLabel} after each verse, then use ${targetLabel} after the final verse.`,
  };
}

/**
 * Finds SongSelect-style performance instructions such as
 * "(Last time to Chorus 1b)" and proposes a verse order when the instruction
 * describes a last-time jump.
 */
export function songInstructionAnalysis(lyrics: string): SongInstructionAnalysis {
  const lines = lyrics.replace(/\r\n?/g, "\n").split("\n");
  const sections: InstructionSection[] = [];
  const allSectionIds: string[] = [];
  for (const line of lines) {
    const match = line.match(/^\s*\[([^\]]+)\]\s*$/);
    if (!match) continue;
    const label = match[1].trim();
    const id = suggestSongPageId(label) ?? label;
    allSectionIds.push(id);
    if (!sections.some((section) => section.id === id)) sections.push({ id, label });
  }

  const instructions: SongInstructionMatch[] = [];
  let currentSection: string | null = null;
  lines.forEach((line, index) => {
    const sectionMatch = line.match(/^\s*\[([^\]]+)\]\s*$/);
    if (sectionMatch) {
      currentSection = suggestSongPageId(sectionMatch[1]) ?? sectionMatch[1].trim();
      return;
    }
    for (const match of line.matchAll(/\(([^)]+)\)/g)) {
      const offset = match.index ?? 0;
      if (markedUpInstruction(line, offset, match[0].length)) continue;
      const inner = match[1].trim().replace(/\s+/g, " ");
      const kind = songInstructionKind(inner);
      if (!kind) continue;
      const targetPhrase = songInstructionTarget(inner);
      instructions.push({
        text: match[0],
        inner,
        line: index + 1,
        section: currentSection,
        target: targetPhrase ? resolveInstructionSection(targetPhrase, sections) : null,
        kind,
      });
    }
  });

  return { instructions, ...suggestInstructionOrder(instructions, sections, allSectionIds) };
}

/** Removes only recognised SongSelect instructions from the lyrics. */
export function removeSongInstructions(lyrics: string): SongInstructionRemoval {
  const analysis = songInstructionAnalysis(lyrics);
  if (!analysis.instructions.length) return { lyrics, removed: [] };
  const cleaned = lyrics
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => {
      let changed = false;
      const without = line.replace(
        /\(([^)]+)\)/g,
        (match: string, raw: string, offset: number, whole: string) => {
          if (markedUpInstruction(whole, offset, match.length)) return match;
          const inner = raw.trim().replace(/\s+/g, " ");
          if (!songInstructionKind(inner)) return match;
          changed = true;
          return "";
        },
      );
      if (!changed) return line;
      return without
        .replace(/[ \t]{2,}/g, " ")
        .replace(/^[ \t]+/, "")
        .replace(/[ \t]+$/, "");
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { lyrics: cleaned, removed: analysis.instructions };
}

/**
 * Wraps simple repeat/count annotations in Markdown italics and leaves the
 * rest of the lyrics untouched. Calling this more than once is safe.
 */
export function italicizeRepeatInstructions(lyrics: string): SongInstructionItalics {
  const analysis = songInstructionAnalysis(lyrics);
  const matches = analysis.instructions.filter((instruction) =>
    isRepeatCountInstruction(instruction),
  );
  if (!matches.length) return { lyrics, italicized: [] };
  const lines = lyrics.replace(/\r\n?/g, "\n").split("\n").map((line) =>
    line.replace(
      /\(([^)]+)\)/g,
      (match: string, raw: string, offset: number, whole: string) => {
        const inner = raw.trim().replace(/\s+/g, " ");
        if (!isRepeatCountInstruction(inner)) return match;
        if (markedUpInstruction(whole, offset, match.length)) return match;
        return `*${match}*`;
      },
    ),
  );
  return { lyrics: lines.join("\n"), italicized: matches };
}

export function songPageNameCandidates(lyrics: string): string[] {
  const seen = new Map<string, string>();
  for (const match of lyrics.matchAll(/\[([^\]]+)\]/g)) {
    const name = match[1].trim();
    const key = name.toLowerCase();
    if (!name || seen.has(key) || !sectionPageId(name)) continue;
    seen.set(key, compactPageToken(name) ?? name);
  }
  return [...seen.values()];
}

function compactPageToken(value: string): string | null {
  const cleaned = value.trim();
  if (!cleaned || /\s/.test(cleaned)) return null;
  if (
    !/^(?:[vcbioetrp]\d+[a-z]?|(?:pc|tr|il|ins|inst|instr|int|in|out)\d*[a-z]?|[vcbioetrp])$/i.test(
      cleaned,
    )
  ) {
    return null;
  }
  const candidate =
    cleaned.length === 1 && /^[A-Z]$/.test(cleaned)
      ? cleaned.toLowerCase()
      : cleaned;
  return sectionPageId(candidate)?.id ?? null;
}

/**
 * Parses a verse order using semicolons as the primary separator so page
 * labels supplied by SongSelect can contain spaces. Older whitespace-separated
 * compact IDs remain supported.
 */
export function parseVerseOrder(value: string | null | undefined): string[] {
  const text = value?.trim();
  if (!text) return [];
  let parts: string[];
  if (text.includes(";")) {
    parts = text.split(";");
  } else {
    const words = text.split(/[\s,]+/).filter(Boolean);
    // A legacy compact order such as "V1 C1 V2 C1" is safe to split. A single
    // SongSelect page name such as "Verse 1" is not, so keep it as one token.
    parts =
      words.length > 1 && words.every((word) => compactSectionLike(word))
        ? words
        : [text];
  }
  return parts
    .map((part) => part.replace(/;/g, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .map((part) => compactPageToken(part) ?? part);
}

export function formatVerseOrder(tokens: readonly string[]): string | null {
  const cleaned = tokens
    .map((token) => token.replace(/;/g, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean);
  return cleaned.length ? cleaned.join("; ") : null;
}

/**
 * Lists recognised page labels in source order, using the names supplied in
 * the lyrics. Repeats are preserved so a generated verse order can mirror the
 * song's page sequence.
 */
export function songPageOrder(lyrics: string): string {
  const tokens: string[] = [];
  for (const line of lyrics.replace(/\r\n?/g, "\n").split("\n")) {
    const match = line.match(/^\s*\[([^\]]+)\]\s*$/);
    if (!match) continue;
    const name = match[1].trim();
    if (sectionPageId(name)) tokens.push(compactPageToken(name) ?? name);
  }
  return formatVerseOrder(tokens) ?? "";
}

export function simplifySongPageIds(
  lyrics: string,
  verseOrder?: string | null,
  shortcuts: Record<string, string> = {},
): SimplifiedSongPageIds {
  const shortcutMap = new Map(
    Object.entries(shortcuts).map(([name, id]) => [name.trim().toLowerCase(), id]),
  );
  const labels = [...lyrics.matchAll(/\[([^\]]+)\]/g)].map((match) => match[1]);
  const originalToId = new Map<string, string>();
  const canonicalToId = new Map<string, string>();
  const tokenToId = new Map<string, string>();
  const changes: SongPageIdChange[] = [];
  const used = new Set<string>();

  for (const label of labels) {
    const originalKey = label.trim().toLowerCase();
    if (!originalKey || originalToId.has(originalKey)) continue;
    const info = sectionPageId(label);
    const explicit = shortcutMap.get(originalKey);
    if (!info && !explicit) continue;
    const base = cleanPageId(explicit ?? info?.id ?? "section") || info?.id || "section";
    const canonicalKey = explicit ? `explicit:${originalKey}` : info!.canonical;
    let id = canonicalToId.get(canonicalKey);
    if (!id) {
      let candidate = base;
      let suffix = 2;
      while (used.has(candidate.toLowerCase())) {
        candidate = `${base}_${suffix}`;
        suffix += 1;
      }
      id = candidate;
      used.add(candidate.toLowerCase());
      canonicalToId.set(canonicalKey, id);
    }
    originalToId.set(originalKey, id);
    if (label.trim() !== id) changes.push({ from: label.trim(), to: id });
    tokenToId.set(pageIdToken(label), id);
    if (info) tokenToId.set(pageIdToken(info.id), id);
    tokenToId.set(pageIdToken(id), id);
  }

  const simplifiedLyrics = lyrics.replace(/\[([^\]]+)\]/g, (whole, label: string) => {
    const id = originalToId.get(label.trim().toLowerCase());
    return id ? `[${id}]` : whole;
  });

  const simplifiedOrder =
    verseOrder == null
      ? null
      : formatVerseOrder(
          parseVerseOrder(verseOrder).map(
            (token) => tokenToId.get(pageIdToken(token)) ?? token,
          ),
        );

  return { lyrics: simplifiedLyrics, verseOrder: simplifiedOrder, changes };
}

export interface SongImportPreview {
  path: string;
  bytes: number;
  format: "openlp" | "chordpro" | "text";
  title: string;
  alternateTitles: string | null;
  author: string | null;
  copyright: string | null;
  ccli: string | null;
  key: string | null;
  lyrics: string;
  warnings: string[];
  duplicate: {
    songId: string;
    title: string;
    reason: "ccli" | "title";
  } | null;
  sourceMatch: {
    songId: string;
    title: string;
  } | null;
}

export interface SongImportDecision {
  path: string;
  action: "skip" | "replace" | "duplicate";
  title?: string;
  alternateTitles?: string | null;
}

export interface SongImportScan {
  root: string;
  files: SongImportPreview[];
  errors: Array<{ path: string; error: string }>;
  skipped: number;
}

export interface SongImportReport {
  imported: number;
  updated: number;
  replaced: number;
  duplicated: number;
  skipped: Array<{ path: string; reason: string }>;
  errors: Array<{ path: string; error: string }>;
  songs: Array<{ id: string; title: string; path: string }>;
}

export type OpenLpSongStatus = "new" | "changed" | "unchanged";

export interface OpenLpSongPreview {
  sourceRef: string;
  openlpId: number;
  title: string;
  alternateTitles: string | null;
  author: string | null;
  copyright: string | null;
  ccli: string | null;
  lyrics: string;
  verseOrder: string | null;
  status: OpenLpSongStatus;
  localSongId: string | null;
  previousTitle: string | null;
  matchedBy: "source" | "ccli" | "title" | null;
  changes: string[];
  localChanges?: string[];
  warnings: string[];
}

export interface OpenLpScan {
  scanId: string;
  filename: string;
  total: number;
  newCount: number;
  changedCount: number;
  unchangedCount: number;
  songs: OpenLpSongPreview[];
  errors: string[];
}

export interface OpenLpApplyRequest {
  scanId: string;
  sourceRefs: string[];
  approvedBy?: string | null;
}

export interface OpenLpApplyReport {
  imported: number;
  updated: number;
  skipped: number;
  songs: Array<{ id: string; title: string; sourceRef: string }>;
  errors: string[];
  conflicts?: Array<{
    id: string;
    title: string;
    sourceRef: string;
    fields: string[];
  }>;
}

export interface OpenLpRemoteInfo {
  url: string | null;
  username: string;
  hasPassword: boolean;
  /** Church-wide CCLI number sometimes stored in OpenLP's song CCLI field. */
  ignoreChurchCcli: string;
}

export interface OpenLpSyncResult {
  preview: {
    total: number;
    newCount: number;
    changedCount: number;
    unchangedCount: number;
  };
  report: OpenLpApplyReport;
}

export const REPORT_EXPORT_FORMATS = ["csv", "ods", "pdf", "doc", "odt"] as const;
export type ReportExportFormat = (typeof REPORT_EXPORT_FORMATS)[number];

export interface SongUsageDate {
  date: string;
  setlistId: string;
  setlistName: string;
  archived: boolean;
}

export interface SongUsageRow {
  songId: string;
  title: string;
  author: string | null;
  ccli: string | null;
  uses: number;
  services: number;
  archivedServices: number;
  firstUsed: string;
  lastUsed: string;
  dates: SongUsageDate[];
}

export interface SongUsageReport {
  from: string;
  to: string;
  generatedAt: string;
  services: number;
  archivedServices: number;
  songs: number;
  totalUses: number;
  rows: SongUsageRow[];
}

export interface SongHistoryEntry {
  setlistId: string;
  setlistName: string;
  serviceDate: string;
  archived: boolean;
  position: number;
}

export interface SongHistory {
  songId: string;
  title: string;
  entries: SongHistoryEntry[];
}

export interface BibleTranslationInfo {
  code: string;
  name: string;
  shortName: string;
  schema: "mybible" | "bibledb" | "json";
  books: number;
  verses: number;
  copyright: string | null;
}

export interface BibleBook {
  number: number;
  name: string;
  chapters: number;
}

export interface BibleVerse {
  number: number;
  text: string;
  chapter?: number;
}

export interface BiblePassage {
  translation: string;
  translationName: string;
  book: number;
  bookName: string;
  chapter: number;
  toChapter?: number;
  from: number;
  to: number;
  verses: BibleVerse[];
}

export type BibleLayout = "paragraph" | "verses";

export interface BibleItemReference {
  translation: string;
  translationName: string;
  book: number;
  bookName: string;
  chapter: number;
  toChapter: number | null;
  from: number;
  to: number;
  layout: BibleLayout;
  includeReference: boolean;
  separateReference: boolean;
}

export interface BibleItemPage {
  index: number;
  section: string | null;
  html: string;
  source: string | null;
  /** Markup format for locally edited cached pages. */
  format?: TextFormat | null;
}

export function formatBibleItemReference(
  reference: Pick<
    BibleItemReference,
    | "bookName"
    | "chapter"
    | "toChapter"
    | "from"
    | "to"
    | "translationName"
    | "translation"
  >,
): string {
  const bookName = reference.bookName.trim() || "Bible";
  const endChapter =
    reference.toChapter && reference.toChapter !== reference.chapter
      ? reference.toChapter
      : null;
  const verseRange = endChapter
    ? `${reference.chapter}:${reference.from}–${endChapter}:${reference.to}`
    : `${reference.chapter}:${reference.from}${
        reference.to !== reference.from ? `–${reference.to}` : ""
      }`;
  const translation =
    reference.translationName.trim() || reference.translation.trim();
  return `${bookName} ${verseRange}${translation ? ` (${translation})` : ""}`;
}

export function formatBibleVerses(
  verses: BibleVerse[],
  layout: BibleLayout,
  options: { verseNumbers?: boolean } = {},
): string {
  const texts = verses
    .map((verse) => {
      const text = verse.text.trim();
      if (!text) return "";
      return options.verseNumbers && layout === "paragraph"
        ? `<sup class="sm-bible-verse">${verse.number}</sup> ${text}`
        : text;
    })
    .filter(Boolean);
  return layout === "paragraph" ? texts.join(" ") : texts.join("\n");
}

export function formatBiblePassageContent(
  reference: string,
  body: string,
  options: { includeReference?: boolean; separateReference?: boolean } = {},
): string {
  if (!options.includeReference || !reference.trim()) return body;
  return options.separateReference
    ? `${reference}\n\n<!-- page -->\n\n${body}`
    : `${reference}\n${body}`;
}

/**
 * Infer a service start time from a plan title such as "The 10:30 Service".
 * Returns a 24-hour HH:MM string, or null when no credible time is present.
 */
export function inferServiceTimeFromText(value: string | null | undefined): string | null {
  const text = value?.trim();
  if (!text) return null;

  const toHours = (hour: number, meridiem: string | undefined): number | null => {
    const marker = meridiem?.replace(/\./g, "").toLowerCase();
    if (!marker) return hour;
    if (marker !== "am" && marker !== "pm") return null;
    if (hour === 12) return marker === "am" ? 0 : 12;
    return marker === "pm" ? hour + 12 : hour;
  };

  const withMinutes = text.match(
    /\b([01]?\d|2[0-3])[:.]([0-5]\d)\s*(a\.?m\.?|p\.?m\.?)?\b/i,
  );
  if (withMinutes) {
    const hour = toHours(Number(withMinutes[1]), withMinutes[3]);
    if (hour != null && hour >= 0 && hour <= 23) {
      return `${String(hour).padStart(2, "0")}:${withMinutes[2]}`;
    }
  }

  const hourOnly = text.match(/\b(1[0-2]|0?[1-9])\s*(a\.?m\.?|p\.?m\.?)\b/i);
  if (hourOnly) {
    const hour = toHours(Number(hourOnly[1]), hourOnly[2]);
    if (hour != null && hour >= 0 && hour <= 23) {
      return `${String(hour).padStart(2, "0")}:00`;
    }
  }
  return null;
}

export type SongAssetKind = "score_pdf" | "guitar_tab" | "chordpro" | "lyrics" | "image";

export const SONG_FILE_KINDS = [
  "lead_sheet",
  "score",
  "vocal",
  "chords",
  "guitar_tab",
  "lyrics",
  "image",
  "any",
] as const;
export type SongFileKind = (typeof SONG_FILE_KINDS)[number];
export type SongFileFallback = SongFileKind | "none";

export interface DisplayOutputFiles {
  enabled: boolean;
  primary: SongFileKind;
  fallback: SongFileFallback;
}

export interface DisplayOutputShowIn {
  livePreviews: boolean;
  outputsMenu: boolean;
  musicians: boolean;
}

export interface SongAsset {
  id: string;
  songId: string;
  kind: SongAssetKind;
  title: string;
  key: string | null;
  format: string;
  mime: string;
  bytes: number;
  sha256: string;
  pages: number | null;
  source: string | null;
  createdAt: string;
  createdBy: string | null;
}

export interface ImageAsset {
  path: string;
  name: string;
  folder: string;
  mime: string;
  bytes: number;
  modifiedAt: string;
  url: string;
}

export interface VideoAsset {
  path: string;
  name: string;
  folder: string;
  mime: string;
  bytes: number;
  modifiedAt: string;
  url: string;
  /** False when browsers cannot decode the container/codec without conversion. */
  playable?: boolean;
}

export interface YtDlpStatus {
  available: boolean;
  version: string | null;
}

export type VideoConversionStatus = "queued" | "running" | "done" | "error";

export interface VideoConversionJob {
  id: string;
  /** Source video library path. */
  path: string;
  /** Target MP4 library path; present while converting and after success. */
  outputPath: string;
  status: VideoConversionStatus;
  /** 0-100 while running (approximate). */
  progress: number;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

/* ------------------------------------------------------------------ */
/* Validation schemas                                                  */
/* ------------------------------------------------------------------ */

export const ROLES = ["admin", "editor", "operator", "musician", "viewer"] as const;

export const loginSchema = z.object({
  username: z.string().min(1).max(80),
  password: z.string().min(1).max(200),
});

export const musiciansLoginTokenInputSchema = z.object({
  label: z.string().trim().max(100).optional().nullable(),
  baseUrl: z
    .string()
    .trim()
    .max(2000)
    .refine((value) => {
      if (!value) return true;
      try {
        const url = new URL(value);
        return url.protocol === "http:" || url.protocol === "https:";
      } catch {
        return false;
      }
    }, "Enter a valid http or https base URL")
    .optional()
    .nullable(),
  expiresInDays: z.number().int().min(1).max(3650).nullable().optional(),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(8).max(200),
});

export const userCreateSchema = z.object({
  username: z.string().trim().min(2).max(80),
  password: z.string().min(8).max(200),
  role: z.enum(ROLES),
  permissions: z.record(z.boolean()).optional(),
  readPermissions: z.record(z.boolean()).optional(),
  songApproval: z.boolean().optional(),
  mustChangePassword: z.boolean().optional(),
  mixerMaestro: mixerMaestroGrantsSchema.nullable().optional(),
});

export const userUpdateSchema = z.object({
  username: z.string().trim().min(2).max(80).optional(),
  role: z.enum(ROLES).optional(),
  permissions: z.record(z.boolean()).optional(),
  readPermissions: z.record(z.boolean()).optional(),
  songApproval: z.boolean().optional(),
  mustChangePassword: z.boolean().optional(),
  mixerMaestro: mixerMaestroGrantsSchema.nullable().optional(),
});

export const userPasswordResetSchema = z.object({
  password: z.string().min(8).max(200),
});

export const passkeyLoginOptionsSchema = z.object({
  username: z.string().trim().min(1).max(80),
});

export const passkeyLoginVerifySchema = z.object({
  username: z.string().trim().min(1).max(80),
  response: z.unknown(),
});

export const passkeyRegistrationVerifySchema = z.object({
  response: z.unknown(),
  name: z.string().trim().max(80).optional(),
});

export const siteCredentialInputSchema = z.object({
  username: z.string().trim().max(200).optional(),
  password: z.string().max(500).optional(),
  cookie: z.string().max(8000).optional(),
});

export const siteScraperDownloadSchema = z.object({
  songNumber: z.string().trim().min(1).max(50),
  slug: z.string().trim().min(1).max(300),
  title: z.string().trim().min(1).max(300),
  authors: z.array(z.string().max(200)).max(30).optional(),
  availableKinds: z
    .array(z.enum(["songpro", "chord", "lead", "vocal", "lyrics"]))
    .optional(),
  kinds: z.array(z.enum(["songpro", "chord", "lead", "vocal", "lyrics"])).optional(),
});

export const chordProPreviewSchema = z.object({
  filename: z.string().trim().min(1).max(300),
  content: z.string().min(1).max(500_000),
});

export const songExternalLinkSchema = z.object({
  url: z
    .string()
    .trim()
    .min(1)
    .max(2000)
    .refine((value) => {
      try {
        const parsed = new URL(value);
        return parsed.protocol === "http:" || parsed.protocol === "https:";
      } catch {
        return false;
      }
    }, "Enter a valid http or https link"),
  label: z.string().trim().max(200).optional().nullable(),
  provider: z.string().trim().max(50).optional().nullable(),
});

export const songInputSchema = z.object({
  title: z.string().trim().min(1).max(300),
  alternateTitles: z.string().trim().max(2000).optional().nullable(),
  author: z.string().trim().max(300).optional().nullable(),
  copyright: z.string().trim().max(500).optional().nullable(),
  ccli: z.string().trim().max(50).optional().nullable(),
  key: z.string().trim().max(10).optional().nullable(),
  lyrics: z.string().max(200_000),
  verseOrder: z.string().trim().max(1000).optional().nullable(),
  lyricsMarkdown: z.boolean().optional(),
  songSelectInfo: z.string().trim().max(20_000).optional().nullable(),
  externalLinks: z.array(songExternalLinkSchema).max(50).optional(),
  backingTrackPath: z.string().trim().max(2000).nullable().optional(),
  backingTrackEnabled: z.boolean().optional(),
  backingTrackVideoMode: z.enum(["fullscreen", "boxed"]).optional(),
  backingTrackStartSeconds: z.number().min(0).max(86_400).nullable().optional(),
  backingTrackEndSeconds: z.number().min(0).max(86_400).nullable().optional(),
  approved: z.boolean().optional(),
});

export const songApprovalSchema = z.object({
  approved: z.boolean(),
});

export const songFullscreenPreviewSchema = z.object({
  title: z.string().trim().max(300).default("Song preview"),
  lyrics: z.string().max(200_000),
  lyricsMarkdown: z.boolean().optional().default(false),
  verseOrder: z.string().trim().max(1000).optional().nullable(),
  key: z.string().trim().max(10).optional().nullable(),
});

export type SongFullscreenPreviewInput = z.infer<typeof songFullscreenPreviewSchema>;

export const songBulkDeleteSchema = z.object({
  ids: z.array(z.string().trim().min(1).max(100)).min(1).max(1000),
});

export const archiveBulkSchema = z.object({
  ids: z.array(z.string().trim().min(1).max(100)).min(1).max(1000),
});

export const songPrioritySchema = z.object({
  priority: z.number().int().min(0).max(10),
});

export const songDifferentSchema = z.object({
  songIds: z.array(z.string().trim().min(1).max(100)).length(2),
});

export const songAlternativeSchema = songDifferentSchema;

export const songPageIdFixApplySchema = z.object({
  songIds: z.array(z.string().trim().min(1).max(100)).max(1000).optional(),
});

export const songVerseOrderInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  order: z.string().trim().min(1).max(1000),
});

export const songVerseOrderPatchSchema = songVerseOrderInputSchema.partial();

export const setlistInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  serviceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  serviceTime: z.string().trim().max(10).optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
  externalLinks: z.array(songExternalLinkSchema).max(50).optional(),
  backgroundId: z.string().trim().max(100).optional().nullable(),
  stingerId: z.string().trim().max(100).optional().nullable(),
  syncChurchSuite: z.boolean().optional(),
});

export const bibleItemReferenceSchema = z.object({
  translation: z.string().trim().min(1).max(80),
  translationName: z.string().trim().max(200).default(""),
  book: z.number().int().min(1).max(200),
  bookName: z.string().trim().max(200).default(""),
  chapter: z.number().int().min(1).max(1000),
  toChapter: z.number().int().min(1).max(1000).nullable().default(null),
  from: z.number().int().min(1).max(2000),
  to: z.number().int().min(1).max(2000),
  layout: z.enum(["paragraph", "verses"]).default("verses"),
  includeReference: z.boolean().default(true),
  separateReference: z.boolean().default(true),
});

export const bibleItemPageSchema = z.object({
  index: z.number().int().min(0),
  section: z.string().nullable().default(null),
  html: z.string(),
  source: z.string().nullable().default(null),
  format: z.enum(["text", "markdown", "html", "rst"]).nullable().optional(),
});

export function parseBibleItemReference(value: unknown): BibleItemReference | null {
  const parsed = bibleItemReferenceSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export const setlistItemInputSchema = z.object({
  kind: z.enum(["song", "text", "bible", "image", "image_list", "video", "tarp"]),
  songId: z.string().optional().nullable(),
  title: z.string().trim().max(300).optional(),
  content: z.string().max(200_000).optional().nullable(),
  format: z.enum(["text", "markdown", "html", "rst"]).optional().nullable(),
  textAlign: z.enum(["left", "center"]).optional(),
  imageFit: z.enum(["scale", "actual", "crop", "stretch"]).optional(),
  rotation: z.number().min(-3600).max(3600).default(0),
  contentSource: z.enum(["text", "bible"]).optional(),
  backgroundId: z.string().trim().max(100).optional().nullable(),
  stingerId: z.string().trim().max(100).optional().nullable(),
  stingerPageOverrides: z
    .record(z.string().regex(/^\d+$/), z.string().trim().max(100))
    .optional(),
  keyOverride: z.string().trim().max(10).optional().nullable(),
  transpose: z.number().int().min(-24).max(24).optional(),
  maxLines: z.number().int().min(1).max(30).optional(),
  maxLinesOverride: z.number().int().min(1).max(30).nullable().optional(),
  pageSplits: z
    .record(
      z.string().regex(/^\d+$/),
      z.object({
        mode: z.enum(PAGE_SPLIT_MODES).optional(),
        expanded: z.boolean().optional(),
      }),
    )
    .optional(),
  verseOrder: z.string().trim().max(1000).optional().nullable(),
  songVersionId: z.string().trim().max(100).optional().nullable(),
  externalLinksOverride: z.array(songExternalLinkSchema).max(50).nullable().optional(),
  backingTrackPath: z.string().trim().max(2000).nullable().optional(),
  backingTrackEnabled: z.boolean().optional(),
  backingTrackVideoMode: z.enum(["fullscreen", "boxed"]).optional(),
  backingTrackStartSeconds: z.number().min(0).max(86_400).nullable().optional(),
  backingTrackEndSeconds: z.number().min(0).max(86_400).nullable().optional(),
  backingTrackOverride: z.boolean().optional(),
  bibleReference: bibleItemReferenceSchema.nullable().optional(),
  notes: z.string().trim().max(2000).optional().nullable(),
  confirmUnapprovedSong: z.boolean().optional(),
});

export const setlistItemPatchSchema = setlistItemInputSchema.partial().omit({ kind: true, songId: true });

export const setlistSongReplacementSchema = z.object({
  songId: z.string().trim().min(1).max(100),
  confirmUnapprovedSong: z.boolean().optional(),
});

export const reorderSchema = z.object({
  ids: z.array(z.string()).min(1).max(500),
});

export const liveCommandSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("next") }),
  z.object({ type: z.literal("prev") }),
  z.object({ type: z.literal("nextHalf") }),
  z.object({ type: z.literal("prevHalf") }),
  z.object({ type: z.literal("transition"), value: z.enum(["fade", "scroll"]) }),
  z.object({ type: z.literal("stagePreview") }),
  z.object({ type: z.literal("obsForward"), value: z.boolean().optional() }),
  z.object({
    type: z.literal("rClickerTarget"),
    value: z.enum(["sm", "obs"]).optional(),
  }),
  z.object({ type: z.literal("page"), delta: z.number().int().min(-50).max(50) }),
  z.object({ type: z.literal("goto"), itemIndex: z.number().int().min(0).optional(), pageIndex: z.number().int().min(0).optional() }),
  z.object({ type: z.literal("queueItem"), itemIndex: z.number().int().min(0) }),
  z.object({ type: z.literal("appendItem"), itemIndex: z.number().int().min(0) }),
  z.object({ type: z.literal("refreshItems") }),
  z.object({
    type: z.literal("backingTrack"),
    playing: z.boolean(),
    itemIndex: z.number().int().min(0).optional(),
  }),
  z.object({ type: z.literal("blank"), value: z.boolean().optional() }),
  z.object({ type: z.literal("transpose"), delta: z.number().int().min(-12).max(12) }),
  z.object({ type: z.literal("maxLines"), value: z.number().int().min(1).max(30) }),
  z.object({
    type: z.literal("videoSeek"),
    seconds: z.number().min(0).max(86_400),
  }),
  z.object({
    type: z.literal("verseOrder"),
    value: z.string().trim().max(1000).nullable(),
  }),
  z.object({
    type: z.literal("editPage"),
    itemIndex: z.number().int().min(0),
    pageIndex: z.number().int().min(0),
    source: z.string().max(200_000),
    format: z.enum(["text", "markdown", "html", "rst"]).optional(),
    target: z.enum(["queue", "setlist", "source"]),
  }),
  z.object({
    type: z.literal("deletePage"),
    itemIndex: z.number().int().min(0),
    pageIndex: z.number().int().min(0),
    target: z.enum(["queue", "setlist"]),
  }),
  z.object({
    type: z.literal("setPageSplit"),
    itemIndex: z.number().int().min(0),
    groupIndex: z.number().int().min(0),
    pageIndex: z.number().int().min(0),
    mode: z.enum(PAGE_SPLIT_MODES).nullable().optional(),
    expanded: z.boolean().optional(),
  }),
  z.object({ type: z.literal("footer"), text: z.string().max(500) }),
  z.object({ type: z.literal("bibleVerseNumbers"), value: z.boolean().optional() }),
  z.object({
    type: z.literal("autoplay"),
    autoplay: z.boolean().optional(),
    mode: z.enum(["single", "loop", "bounce"]).optional(),
    delaySeconds: z.number().int().min(1).max(300).optional(),
    reset: z.boolean().optional(),
  }),
]);

export const livePagePreviewSchema = z.object({
  itemIndex: z.number().int().min(0),
  source: z.string().max(200_000),
  format: z.enum(["text", "markdown", "html", "rst"]).optional(),
});

export const quickTextSchema = z.object({
  text: z.string().min(1).max(50_000),
  mode: z.enum(["direct", "setlist"]).default("direct"),
  replace: z.boolean().optional(),
});

export const quickSongSchema = z.object({
  songId: z.string().min(1),
  mode: z.enum(["now", "append"]).default("now"),
  keyOverride: z.string().trim().max(10).optional().nullable(),
  transpose: z.number().int().min(-24).max(24).optional(),
  verseOrder: z.string().trim().max(1000).optional().nullable(),
});

export const quickImageSchema = z.object({
  path: z.string().trim().min(1).max(2000),
  title: z.string().trim().max(300).optional(),
});

export const quickVideoSchema = quickImageSchema;

export const startSessionSchema = z.object({
  setlistId: z.string().min(1),
  status: z.enum(["live", "rehearsal"]).default("live"),
});

export const liveApplySchema = z
  .object({
    mode: z.enum(["after-current", "now"]).default("after-current"),
    setlistId: z.string().min(1).optional(),
    revisionId: z.string().min(1).optional(),
  })
  .refine((value) => Boolean(value.setlistId || value.revisionId), {
    message: "setlistId or revisionId is required",
  });

const layoutItemSchema = z.object({
  i: z.string().min(1).max(100),
  x: z.number().int().min(0).max(200),
  y: z.number().int().min(0).max(5000),
  w: z.number().int().min(1).max(200),
  h: z.number().int().min(1).max(200),
  minW: z.number().int().min(1).max(200).optional(),
  minH: z.number().int().min(1).max(200).optional(),
  maxW: z.number().int().min(1).max(200).optional(),
  maxH: z.number().int().min(1).max(200).optional(),
  static: z.boolean().optional(),
});

const displayColorSchema = z.string().trim().regex(/^#[0-9a-f]{6}$/i);

export const displayThemeSchema = z.object({
  id: z.string().trim().min(1).max(100),
  name: z.string().trim().min(1).max(120),
  fontFamily: z.string().trim().min(1).max(200),
  textColor: displayColorSchema,
  textScale: z.number().min(0.5).max(2.5),
  lowerThirdFontFamily: z.string().trim().min(1).max(200),
  lowerThirdTextScale: z.number().min(0.5).max(2.5),
});

export const displayBackgroundSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("none") }),
  z.object({ type: z.literal("color"), color: displayColorSchema }),
  z.object({
    type: z.literal("gradient"),
    from: displayColorSchema,
    to: displayColorSchema,
    angle: z.number().min(0).max(360).default(180),
  }),
  z.object({
    type: z.literal("pattern"),
    preset: z.enum(DISPLAY_BACKGROUND_PATTERNS),
    background: displayColorSchema,
    foreground: displayColorSchema,
  }),
  z.object({ type: z.literal("asset"), backgroundId: z.string().trim().min(1).max(120) }),
  z.object({ type: z.literal("image"), path: z.string().trim().min(1).max(2000) }),
  z.object({ type: z.literal("video"), path: z.string().trim().min(1).max(2000) }),
]);

export const displayConfigSchema = z.object({
  fontFamily: z.string().trim().min(1).max(200),
  textColor: z.string().trim().regex(/^#[0-9a-f]{6}$/i),
  textScale: z.number().min(0.5).max(2.5),
  fontSizeUnit: z.enum(["responsive", "vmin"]).default("responsive"),
  background: displayBackgroundSchema.default({ type: "none" }),
  backgroundOpacity: z.number().min(0).max(1).default(1),
  keepBackgroundOnBlank: z.boolean().default(false),
  maxLines: z.number().int().min(1).max(30),
  maxWords: z.number().int().min(1).max(500).default(90),
  smartPageSplits: z.boolean().default(true),
  smartWrapMinWords: z.number().int().min(1).max(100).default(15),
  smartWrapModules: z.array(z.enum(SMART_WRAP_MODULES)).max(3).default([...SMART_WRAP_MODULES]),
  lowerThirdImageMaxHeightPercent: z.number().min(5).max(100).default(30),
  lowerThirdImagePadding: z.number().int().min(0).max(200).default(48),
  lowerThirdFontFamily: z.string().trim().min(1).max(200),
  lowerThirdTextScale: z.number().min(0.5).max(2.5),
  themes: z.array(displayThemeSchema).max(50).default(DEFAULT_DISPLAY_THEMES),
});

const displayOutputHexColor = z.string().trim().regex(/^#[0-9a-f]{6}$/i);
const displayOutputTextSchema = z.object({
  fontFamily: z.string().trim().max(200).nullable().default(null),
  textColor: displayOutputHexColor.nullable().default(null),
  scale: z.number().min(0.5).max(2.5).default(1),
  lineHeight: z.number().min(0.5).max(2).default(1.1),
  weight: z.number().int().min(100).max(900).nullable().default(null),
  metaWeight: z.number().int().min(100).max(900).nullable().default(null),
  footerWeight: z.number().int().min(100).max(900).nullable().default(null),
});
const displayOutputLayoutSchema = z.object({
  align: z.enum(["left", "center"]).default("center"),
  verticalAlign: z.enum(["start", "center", "end"]).default("center"),
  textAlign: z.enum(["left", "center", "right"]).default("center"),
  paddingX: z.number().min(0).max(20).default(6),
  paddingTop: z.number().min(0).max(20).default(4),
  paddingBottom: z.number().min(0).max(20).default(4),
  maxWidthPercent: z.number().min(10).max(100).default(100),
  maxHeightPercent: z.number().min(10).max(100).default(100),
});
const displayOutputPanelSchema = z.object({
  enabled: z.boolean().default(false),
  color: displayOutputHexColor.default("#060a10"),
  alpha: z.number().min(0).max(1).default(0.8),
  paddingX: z.number().int().min(0).max(200).default(28),
  paddingY: z.number().int().min(0).max(200).default(20),
  radius: z.number().int().min(0).max(100).default(18),
  border: z.boolean().default(true),
  maxWidthPercent: z.number().min(10).max(100).default(100),
  maxHeightPercent: z.number().min(10).max(100).default(100),
});
const displayOutputContentSchema = z.object({
  pages: z.enum(["current", "upcoming"]).default("current"),
  showMeta: z.boolean().default(false),
  showFooter: z.boolean().default(true),
  showChords: z.boolean().default(false),
  showSectionLabels: z.boolean().default(false),
  showSplitWords: z.boolean().default(false),
  showScrollbars: z.boolean().default(false),
});
const displayOutputImageSchema = z.object({
  maxHeightPercent: z.number().min(5).max(100).nullable().default(null),
  padding: z.number().int().min(0).max(200).nullable().default(null),
});

const displayVideoSchema = z.object({
  show: z.boolean().default(true),
  showTitle: z.boolean().default(false),
  audio: z.boolean().default(false),
  backingTrackAudio: z.boolean().default(false),
});

const displayWatermarkSchema = z.object({
  enabled: z.boolean().default(false),
  imagePath: z.string().trim().max(2000).nullable().default(null),
  position: z
    .enum([
      "top-left",
      "top-center",
      "top-right",
      "center-left",
      "center-right",
      "bottom-left",
      "bottom-center",
      "bottom-right",
    ])
    .default("bottom-right"),
  size: z.number().min(0.5).max(60).default(10),
  opacity: z.number().min(0).max(1).default(0.7),
  halo: z.boolean().default(true),
});

const displayClockSchema = z.object({
  enabled: z.boolean().default(false),
  mode: z.enum(["digital", "analog"]).default("digital"),
  fontFamily: z.string().trim().max(200).nullable().default(null),
  size: z.number().min(1).max(30).default(8),
  color: displayOutputHexColor.default("#ffffff"),
  position: z
    .enum([
      "top-left",
      "top-center",
      "top-right",
      "center-left",
      "center",
      "center-right",
      "bottom-left",
      "bottom-center",
      "bottom-right",
    ])
    .default("top-right"),
  shadow: z.boolean().default(true),
  seconds: z.boolean().default(false),
  hour12: z.boolean().default(false),
});

const displayResolutionSchema = z
  .string()
  .trim()
  .regex(/^\d{3,5}x\d{3,5}$/);

const displayStreamSchema = z.object({
  ndi: z
    .object({
      enabled: z.boolean().default(false),
      sourceName: z.string().trim().max(120).nullable().default(null),
      resolutions: z
        .array(displayResolutionSchema)
        .min(1)
        .max(6)
        .default(["1920x1080"]),
      format: z.enum(["bgra", "uyvy"]).default("uyvy"),
      transport: z.enum(["unicast", "multicast"]).default("unicast"),
      protocol: z.enum(["udp", "tcp"]).default("udp"),
      multicastAddress: z.string().trim().max(64).nullable().default(null),
    })
    .default({}),
  teleport: z
    .object({
      enabled: z.boolean().default(false),
      port: z.number().int().min(0).max(65535).default(0),
      quality: z.number().int().min(10).max(100).default(70),
      resolution: displayResolutionSchema.default("1920x1080"),
    })
    .default({}),
});

export const displayOutputSchema = z.object({
  id: z.string().trim().min(1).max(80).regex(/^[a-z0-9][a-z0-9-]*$/),
  label: z.string().trim().min(1).max(80),
  friendlyName: z.string().trim().max(80).default(""),
  description: z.string().trim().max(300).default(""),
  template: z.enum(DISPLAY_OUTPUT_TEMPLATES),
  enabled: z.boolean().default(true),
  aliases: z.array(z.string().trim().min(1).max(80)).max(30).default([]),
  fade: z.enum(["none", "text", "template", "scroll"]).default("template"),
  fadeDurationMs: z.number().int().min(0).max(2000).default(240),
  stagePreviews: z.boolean().default(false),
  files: z
    .object({
      enabled: z.boolean().default(false),
      primary: z.enum(SONG_FILE_KINDS).default("lead_sheet"),
      fallback: z.enum([...SONG_FILE_KINDS, "none"]).default("chords"),
    })
    .default({ enabled: false, primary: "lead_sheet", fallback: "chords" }),
  showIn: z
    .object({
      livePreviews: z.boolean().default(true),
      outputsMenu: z.boolean().default(true),
      musicians: z.boolean().default(true),
    })
    .default({ livePreviews: true, outputsMenu: true, musicians: true }),
  background: displayOutputHexColor.default("#000000"),
  backgroundAlpha: z.number().min(0).max(1).default(1),
  themeId: z.string().trim().max(100).nullable().default(null),
  honourBlanking: z.boolean().default(true),
  layout: displayOutputLayoutSchema.default({}),
  panel: displayOutputPanelSchema.default({}),
  text: displayOutputTextSchema.default({}),
  content: displayOutputContentSchema.default({}),
  image: displayOutputImageSchema.default({}),
  clock: displayClockSchema.default({}),
  watermark: displayWatermarkSchema.default({}),
  video: displayVideoSchema.default({}),
  stream: displayStreamSchema.default({}),
});

export const displayOutputInputSchema = displayOutputSchema;

const tarpColorSchema = z.string().trim().regex(/^#[0-9a-f]{6}$/i);

export const tarpBackgroundSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("color"), color: tarpColorSchema }),
  z.object({
    type: z.literal("gradient"),
    from: tarpColorSchema,
    to: tarpColorSchema,
    angle: z.number().min(0).max(360).default(180),
  }),
  z.object({ type: z.literal("image"), path: z.string().trim().min(1).max(2000) }),
]);

export const tarpAnimationSchema = z.object({
  id: z.string().min(1).max(100),
  type: z.enum(["fade-in", "fade-out", "slide-in", "move", "scale", "rotate"]),
  delayMs: z.number().int().min(0).max(600_000).default(0),
  durationMs: z.number().int().min(0).max(600_000).default(600),
  easing: z.string().trim().max(80).default("ease"),
});

export const tarpPlacementSchema = z.object({
  x: z.number().min(-1).max(2).default(0),
  y: z.number().min(-1).max(2).default(0),
  width: z.number().min(0.001).max(2).default(1),
  height: z.number().min(0.001).max(2).default(0.2),
  rotation: z.number().min(-360).max(360).default(0),
  opacity: z.number().min(0).max(1).default(1),
  fontSize: z.number().min(0.005).max(0.5).nullable().default(null),
  fontWeight: z.number().int().min(100).max(900).nullable().default(null),
  textAlign: z.enum(["left", "center", "right"]).default("left"),
  fit: z.enum(["contain", "cover"]).default("contain"),
  color: z.string().trim().max(40).nullable().default(null),
  fontFamily: z.string().trim().max(200).nullable().default(null),
  animations: z.array(tarpAnimationSchema).max(100).default([]),
});

export const tarpObjectSchema = z.object({
  id: z.string().min(1).max(100),
  kind: z.enum(["text", "markdown", "image"]),
  content: z.string().max(200_000).default(""),
  locked: z.boolean().default(false),
  visible: z.boolean().default(true),
  normal: tarpPlacementSchema,
  lowerthird: tarpPlacementSchema,
});

export const tarpViewSchema = z.object({
  background: tarpBackgroundSchema.nullable().default(null),
  backgroundId: z.string().trim().max(100).nullable().default(null),
  fontFamily: z.string().trim().max(200).nullable().default(null),
  textColor: z.string().trim().max(40).nullable().default(null),
  objects: z.array(tarpObjectSchema).max(200).default([]),
});

export const tarpPageTransitionSchema = z.object({
  type: z.enum(["cut", "fade", "move"]).default("fade"),
  durationMs: z.number().int().min(0).max(10_000).default(500),
  easing: z.string().trim().max(80).default("ease"),
  objectMode: z.enum(["animate", "migrate"]).default("animate"),
});

export const tarpPageInputSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  themeId: z.string().trim().max(100).nullable().optional(),
  startFromPrevious: z.boolean().optional(),
  transition: tarpPageTransitionSchema.nullable().optional(),
  normal: tarpViewSchema.optional(),
  lowerthird: tarpViewSchema.optional(),
});

export const tarpThemeInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  background: tarpBackgroundSchema,
  fontFamily: z.string().trim().min(1).max(200),
  textColor: tarpColorSchema,
  accentColor: tarpColorSchema,
});

export const tarpPresentationInputSchema = z.object({
  name: z.string().trim().min(1).max(160),
  aspect: z.enum(["16:9", "16:10", "flex"]).default("16:9"),
  themeId: z.string().trim().max(100).nullable().optional(),
});

export const tarpReorderSchema = z.object({
  pageIds: z.array(z.string().min(1)).max(500),
});

export type TarpThemeInput = z.infer<typeof tarpThemeInputSchema>;
export type TarpPresentationInput = z.infer<typeof tarpPresentationInputSchema>;
export type TarpPageInput = z.infer<typeof tarpPageInputSchema>;

export const backgroundColorsSchema = z.object({
  background: tarpColorSchema,
  primary: tarpColorSchema,
  secondary: tarpColorSchema,
  accent: tarpColorSchema,
});

export const backgroundInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    kind: z.enum(["image", "video", "css", "svg"]).default("image"),
    preset: z.string().trim().max(80).nullable().optional(),
    imagePath: z.string().trim().max(2000).nullable().optional(),
    useGlobalColors: z.boolean().default(false),
    colors: backgroundColorsSchema.optional(),
  })
  .superRefine((value, context) => {
    if ((value.kind === "image" || value.kind === "video") && !value.imagePath) {
      context.addIssue({ code: "custom", message: "imagePath is required for image/video backgrounds" });
    }
    if (value.kind !== "image" && value.kind !== "video" && !value.preset) {
      context.addIssue({ code: "custom", message: "preset is required for animated backgrounds" });
    }
  });

export type BackgroundInput = z.infer<typeof backgroundInputSchema>;

export const stingerInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    kind: z.enum(["svg", "image"]).default("svg"),
    preset: z.string().trim().max(80).nullable().optional(),
    imagePath: z.string().trim().max(2000).nullable().optional(),
    durationMs: z.number().int().min(200).max(10_000).default(1200),
  })
  .superRefine((value, context) => {
    if (value.kind === "image" && !value.imagePath) {
      context.addIssue({ code: "custom", message: "imagePath is required for image stingers" });
    }
    if (value.kind === "svg" && !value.preset) {
      context.addIssue({ code: "custom", message: "preset is required for SVG stingers" });
    }
  });

export type StingerInput = z.infer<typeof stingerInputSchema>;

export const fontImportSchema = z
  .object({
    family: z.string().trim().min(1).max(120).optional(),
    url: z.string().trim().url().max(2000).optional(),
  })
  .refine((value) => Boolean(value.family || value.url), {
    message: "family or url is required",
  });

export const appSettingsSchema = z.object({
  pageNavigation: z.enum(["stop", "next-item"]).default("stop"),
  autoShowOnPageChange: z.boolean().default(false),
  churchsuiteEmptyTypes: z
    .array(z.string().trim().min(1).max(120))
    .max(100)
    .default(DEFAULT_CHURCHSUITE_EMPTY_TYPES),
  defaultBibleTranslation: z.string().trim().max(40).nullable().default(null),
  bibleShortNames: z.record(z.string().trim().min(1).max(40), z.string().trim().max(60)).default({}),
  pageIdShortcuts: z.record(z.string().trim().min(1).max(120), z.string().trim().min(1).max(40)).default({}),
  songSheetFontFamily: z
    .enum(SONG_SHEET_FONTS.map((font) => font.id) as [SongSheetFont, ...SongSheetFont[]])
    .default("Helvetica"),
  songSheetFontSize: z.number().int().min(8).max(28).default(15),
  songSheetColumns: z.number().int().min(1).max(3).default(1),
  songApproval: z.enum(SONG_APPROVAL_MODES).default("not-required"),
  songTitleFilter: z.string().trim().max(300).default(""),
  songTitleFilterMode: z.enum(["text", "regex"]).default("text"),
  openLpRemoteUrl: z.string().trim().url().max(2000).nullable().default(null),
  musiciansListenerEnabled: z.boolean().default(true),
  musiciansListenerPort: z.number().int().min(1).max(65535).default(8082),
  musiciansListenerProtocol: z.enum(["http", "https"]).default("https"),
}).superRefine((value, ctx) => {
  if (value.songTitleFilterMode !== "regex" || !value.songTitleFilter) return;
  try {
    const match = value.songTitleFilter.match(/^\/(.*)\/([a-z]*)$/i);
    if (match) new RegExp(match[1], match[2]);
    else new RegExp(value.songTitleFilter, "i");
  } catch {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["songTitleFilter"],
      message: "Song title filter is not a valid regular expression",
    });
  }
});

export const adapterModeSchema = z.enum(["off", "local", "shared"]);

export const integrationSettingsSchema = z.object({
  songSelect: adapterModeSchema,
  churchSuite: adapterModeSchema,
  mqtt: adapterModeSchema,
  obs: adapterModeSchema.default("off"),
  avBridge: adapterModeSchema.default("off"),
  x32: adapterModeSchema.default("off"),
  midi: adapterModeSchema.default("off"),
});

const mqttTopicPartSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((value) => !/[+#\s]/.test(value), {
    message: "MQTT topics cannot contain wildcards or whitespace",
  });

export const mqttIncomingMappingSchema = z.object({
  id: z.string().trim().min(1).max(100),
  enabled: z.boolean().default(true),
  command: mqttTopicPartSchema,
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).default("POST"),
  path: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .refine((value) => value.startsWith("/api/"), {
      message: "The API path must start with /api/",
    }),
  bodyTemplate: z.string().max(4000).default(""),
  sourceClients: z.array(z.string().trim().min(1).max(120)).max(30).default([]),
});

export const mqttControlOptionSchema = z.object({
  label: z.string().trim().min(1).max(120),
  payload: z.string().max(4000).default(""),
});

export const mqttControlSchema = z
  .object({
    id: z.string().trim().min(1).max(100),
    enabled: z.boolean().default(true),
    label: z.string().trim().min(1).max(120),
    path: z
      .string()
      .trim()
      .min(1)
      .max(300)
      .refine((value) => !/[+#\s]/.test(value), {
        message: "MQTT control paths cannot contain wildcards or whitespace",
      }),
    usePrefix: z.boolean().default(true),
    type: z.enum(["button", "select", "slider"]).default("button"),
    payload: z.string().max(4000).default(""),
    options: z.array(mqttControlOptionSchema).max(50).default([]),
    placement: z.enum(["live", "menu"]).default("live"),
    group: z.string().trim().max(120).default(""),
    feedbackTopic: z
      .string()
      .trim()
      .max(300)
      .refine((value) => !/[+#\s]/.test(value), {
        message: "MQTT feedback topics cannot contain wildcards or whitespace",
      })
      .default(""),
    feedbackOnValue: z.string().trim().max(300).default(""),
    feedbackColour: z
      .string()
      .trim()
      .regex(/^#[0-9a-fA-F]{6}$/, { message: "Use a six-digit hex colour" })
      .default("#22c55e"),
    min: z.number().int().min(-1_000_000).max(1_000_000).default(0),
    max: z.number().int().min(-1_000_000).max(1_000_000).default(100),
  })
  .refine((value) => value.type !== "select" || value.options.length > 0, {
    message: "Select controls need at least one option",
    path: ["options"],
  })
  .refine((value) => value.type !== "slider" || value.min < value.max, {
    message: "Slider minimum must be lower than maximum",
    path: ["max"],
  });

export const mqttSettingsInputSchema = z.object({
  brokerUrl: z.string().trim().max(500).default(""),
  protocol: z.enum(["", "mqtt", "mqtts", "ws", "wss"]).default(""),
  username: z.string().trim().max(200).default(""),
  clientId: z.string().trim().max(120).default(""),
  password: z.string().max(500).optional(),
  clearPassword: z.boolean().optional(),
  incomingPrefix: mqttTopicPartSchema.default("service-maestro/in"),
  mappings: z.array(mqttIncomingMappingSchema).max(100).default([]),
  outgoingPrefix: mqttTopicPartSchema.default("service-maestro/out"),
  publishDebug: z.boolean().default(false),
  publishInformation: z.boolean().default(true),
  publishEvents: z.boolean().default(true),
  controls: z.array(mqttControlSchema).max(100).default([]),
  placements: z.array(z.enum(INTEGRATION_PLACEMENTS)).max(3).default([...DEFAULT_INTEGRATION_PLACEMENTS]),
});

export const mqttControlPublishSchema = z.object({
  optionIndex: z.number().int().min(0).max(49).optional(),
  value: z.number().int().optional(),
});

function obsKeyStanza(key: string): string {
  return JSON.stringify(
    {
      vendorName: "obs-browser-hid",
      requestType: "SendKey",
      requestData: { sourceName: "current", key },
    },
    null,
    2,
  );
}

export const OBS_DEFAULT_PAGE_PREVIOUS = obsKeyStanza("Left");
export const OBS_DEFAULT_PAGE_NEXT = obsKeyStanza("Right");

const obsCommandStanzaSchema = z
  .string()
  .trim()
  .min(1)
  .max(10_000)
  .refine((value) => {
    try {
      const parsed = JSON.parse(value) as unknown;
      return Boolean(parsed) && typeof parsed === "object" && !Array.isArray(parsed);
    } catch {
      return false;
    }
  }, { message: "Command must be a JSON object" });

export const obsControlSchema = z
  .object({
    id: z.string().trim().min(1).max(100),
    enabled: z.boolean().default(true),
    label: z.string().trim().min(1).max(120),
    command: obsCommandStanzaSchema,
    placement: z.enum(["obs", "transport", "both"]).default("obs"),
    action: z.enum(["command", "scene"]).default("command"),
    sceneName: z.string().trim().max(200).nullable().default(null),
    group: z.string().trim().max(120).default(""),
    confirm: z.enum(["never", "on", "off", "always"]).default("never"),
  })
  .refine((value) => value.action !== "scene" || Boolean(value.sceneName?.trim()), {
    message: "Scene buttons need a scene name",
    path: ["sceneName"],
  });

export const obsSourceNameSchema = z.object({
  sourceName: z.string().trim().min(1).max(200),
});

const midiChannelMatchSchema = z
  .union([z.number().int().min(1).max(16), z.literal("none")])
  .nullable()
  .default(null);
const midiValueMatchSchema = z
  .union([z.number().int().min(0).max(16383), z.literal("none")])
  .nullable()
  .default(null);

export const midiMappingSchema = z.object({
  id: z.string().trim().min(1).max(100),
  enabled: z.boolean().default(true),
  label: z.string().trim().min(1).max(200),
  eventType: z.enum(MIDI_MAPPING_EVENT_TYPES).default("any"),
  channel: midiChannelMatchSchema,
  number: midiValueMatchSchema,
  value: midiValueMatchSchema,
  chordName: z.string().trim().max(300).nullable().default(null),
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).default("POST"),
  path: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .refine((value) => value.startsWith("/api/"), {
      message: "The API path must start with /api/",
    }),
  bodyTemplate: z.string().max(4000).default(""),
});

export const avBridgeConnectionSchema = z.object({
  id: z.string().trim().min(1).max(100),
  url: z.string().trim().max(500).default(""),
  token: z.string().max(500).optional(),
  clearToken: z.boolean().optional(),
});

export const avBridgeX32SliderSchema = z.object({
  id: z.string().trim().min(1).max(100),
  target: z.enum(X32_CONTROL_TARGETS),
  number: z.number().int().min(1).max(32).optional(),
  label: z.string().trim().min(1).max(100),
});

export const avBridgeDeviceSchema = z.object({
  connectionId: z.string().trim().min(1).max(100),
  id: z.string().trim().min(1).max(100),
  enabled: z.boolean().default(true),
  model: z.string().trim().max(80).default(""),
  modelDescription: z.string().trim().max(200).default(""),
  x32Sliders: z.array(avBridgeX32SliderSchema).max(64).default([]),
  mappings: z.array(midiMappingSchema).max(200).default([]),
});

export const avBridgeSettingsInputSchema = z.object({
  connections: z.array(avBridgeConnectionSchema).max(20).default([]),
  devices: z.array(avBridgeDeviceSchema).max(100).default([]),
  placements: z.array(z.enum(INTEGRATION_PLACEMENTS)).max(3).default([...DEFAULT_INTEGRATION_PLACEMENTS]),
});

export const avBridgeDiscoverSchema = z.object({
  connectionId: z.string().trim().max(100).optional(),
  url: z.string().trim().max(500).optional(),
  token: z.string().max(500).optional(),
});

export const avBridgeSharedSettingsSchema = z.object({
  connections: z
    .array(avBridgeConnectionSchema.omit({ token: true, clearToken: true }))
    .max(20)
    .default([]),
  placements: z.array(z.enum(INTEGRATION_PLACEMENTS)).max(3).default([...DEFAULT_INTEGRATION_PLACEMENTS]),
  devices: z.array(avBridgeDeviceSchema).max(100).default([]),
});

export const avBridgeCommandSchema = z
  .object({
    connectionId: z.string().trim().min(1).max(100),
    deviceId: z.string().trim().min(1).max(100),
    command: z.enum([
      "input",
      "transformer",
      "fader",
      "outputFade",
      "mute",
      "pan",
    ]),
    bank: z.enum(["A", "B"]).optional(),
    input: z.number().int().min(1).max(4).optional(),
    target: z.enum(X32_CONTROL_TARGETS).optional(),
    number: z.number().int().min(1).max(32).optional(),
    active: z.boolean().optional(),
    value: z.number().int().min(0).max(16383).optional(),
  })
  .superRefine((value, context) => {
    if (value.command === "input" && (!value.bank || !value.input)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "input commands need bank A/B and input 1-4",
        path: ["input"],
      });
    }
    if (value.command === "transformer" && (!value.bank || value.active === undefined)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "transformer commands need bank A/B and active",
        path: ["active"],
      });
    }
    if (value.command === "outputFade" && value.value === undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "output fade needs a value 0-127",
        path: ["value"],
      });
    }
    if (value.command === "fader") {
      if (value.target) {
        const limit = X32_TARGET_LIMITS[value.target];
        if (limit !== null && (value.number === undefined || value.number > limit)) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            message: `${value.target} number must be 1-${limit}`,
            path: ["number"],
          });
        }
      }
      if (value.value === undefined) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "fader commands need a value",
          path: ["value"],
        });
      }
    }
    if (value.command === "mute") {
      if (!value.target) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "mute commands need a target",
          path: ["target"],
        });
      }
      if (value.active === undefined) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "mute commands need active",
          path: ["active"],
        });
      }
    }
    if (value.command === "pan") {
      if (!value.target) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "pan commands need a target",
          path: ["target"],
        });
      }
      if (value.value === undefined) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "pan commands need a value 0-127",
          path: ["value"],
        });
      }
    }
  });

export const x32SettingsInputSchema = z.object({
  url: z.string().trim().max(500).default(""),
  token: z.string().max(500).optional(),
  clearToken: z.boolean().optional(),
  placements: z.array(z.enum(INTEGRATION_PLACEMENTS)).max(3).default([...DEFAULT_INTEGRATION_PLACEMENTS]),
});

export const x32CommandSchema = z
  .object({
    command: z.enum(["fader", "mute", "pan"]),
    target: z.enum(X32_CONTROL_TARGETS),
    number: z.number().int().min(1).max(32).optional(),
    value: z.number().int().min(0).max(127).optional(),
    active: z.boolean().optional(),
  })
  .superRefine((value, context) => {
    const limit = X32_TARGET_LIMITS[value.target];
    if (
      limit !== null &&
      (value.number === undefined || value.number < 1 || value.number > limit)
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${value.target} number must be 1-${limit}`,
        path: ["number"],
      });
    }
    if ((value.command === "fader" || value.command === "pan") && value.value === undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "slider commands need a value 0-127",
        path: ["value"],
      });
    }
    if (value.command === "mute" && value.active === undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "mute commands need active",
        path: ["active"],
      });
    }
  });

export const obsSettingsInputSchema = z.object({
  host: z.string().trim().max(300).default(""),
  protocol: z.enum(["ws", "wss"]).default("ws"),
  password: z.string().max(500).optional(),
  clearPassword: z.boolean().optional(),
  pagePrevious: obsCommandStanzaSchema.default(OBS_DEFAULT_PAGE_PREVIOUS),
  pageNext: obsCommandStanzaSchema.default(OBS_DEFAULT_PAGE_NEXT),
  sourceNameOverride: z.boolean().default(false),
  sourceName: z.string().trim().max(200).default("current"),
  commands: z.array(obsControlSchema).max(100).default([]),
  placements: z.array(z.enum(INTEGRATION_PLACEMENTS)).max(3).default([...DEFAULT_INTEGRATION_PLACEMENTS]),
});

export const midiSettingsInputSchema = z.object({
  bridgeUrl: z.string().trim().max(500).default(""),
  deviceId: z.string().trim().max(100).default(""),
  token: z.string().max(500).optional(),
  clearToken: z.boolean().optional(),
  mappings: z.array(midiMappingSchema).max(200).default([]),
  placements: z.array(z.enum(INTEGRATION_PLACEMENTS)).max(3).default([...DEFAULT_INTEGRATION_PLACEMENTS]),
});

export const sharedAdapterSettingsSchema = z.object({
  songSelect: z.boolean().optional(),
  churchSuite: z.boolean().optional(),
  mqtt: mqttSettingsInputSchema
    .omit({ password: true, clearPassword: true, clientId: true })
    .nullable()
    .optional(),
  obs: obsSettingsInputSchema
    .omit({ password: true, clearPassword: true })
    .nullable()
    .optional(),
  avBridge: avBridgeSharedSettingsSchema.nullable().optional(),
  x32: x32SettingsInputSchema
    .omit({ token: true, clearToken: true })
    .nullable()
    .optional(),
  midi: midiSettingsInputSchema
    .omit({ token: true, clearToken: true })
    .nullable()
    .optional(),
});

export const gitSettingsSchema = z.object({
  autoSave: z.boolean(),
  autoPush: z.boolean(),
  pullIntervalSeconds: z.number().int().min(0).max(86_400),
  mergeMode: z.enum(["ff-only", "merge"]),
});

export const layoutConfigSchema = z
  .object({
    version: z.literal(1),
    navOrder: z.array(z.enum(LAYOUT_PAGE_IDS)).max(LAYOUT_PAGE_IDS.length),
    pages: z
      .record(
        z.string().trim().min(1).max(100),
        z.record(
          z.string().trim().max(500),
          z.array(z.number().int().min(0).max(5000)).max(500),
        ),
      )
      .default({}),
  })
  .refine((value) => new Set(value.navOrder).size === value.navOrder.length, {
    message: "Layout navigation order contains duplicate pages",
    path: ["navOrder"],
  });

export const layoutSaveSchema = z.object({
  target: z.enum(["local", "shared"]),
  config: layoutConfigSchema,
});

export const churchsuiteImportSchema = z.object({
  mode: z.enum(["create", "sync"]).default("create"),
  name: z.string().trim().min(1).max(200).optional(),
  serviceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  serviceTime: z.string().trim().max(10).optional().nullable(),
  songSelections: z.record(z.string(), z.string().min(1).max(100)).optional(),
  bibleLayouts: z
    .record(z.string(), z.enum(["paragraph", "verses"]))
    .optional(),
  includeSkipped: z.array(z.number().int().positive()).max(200).optional(),
  syncChurchSuite: z.boolean().default(true),
});

export const activityRetentionSchema = z.object({
  retentionDays: z.number().int().min(0).max(3650),
});

export const dashboardLayoutSchema = z.object({  version: z.literal(1),
  layouts: z.object({
    lg: z.array(layoutItemSchema).max(100),
    md: z.array(layoutItemSchema).max(100).optional(),
    sm: z.array(layoutItemSchema).max(100).optional(),
  }),
  widgets: z.record(
    z.string().min(1).max(100),
    z.object({
      type: z.string().min(1).max(80),
      props: z.record(z.string(), z.unknown()).optional(),
    }),
  ),
});
