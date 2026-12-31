import type {
  ExternalLinkSearchProvider,
  ExternalLinkSearchSuggestion,
  SongExternalLink,
} from "@sm/shared";

const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

const SEARCH_LIMIT = 8;
const FETCH_TIMEOUT_MS = 9000;

interface SpotifyTokenCache {
  token: string;
  expiresAt: number;
}

let spotifyTokenCache: SpotifyTokenCache | null = null;

export function parseSongExternalLinks(value: string | null | undefined): SongExternalLink[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return [];
    const links: SongExternalLink[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== "object") continue;
      const candidate = entry as Record<string, unknown>;
      const url = typeof candidate.url === "string" ? candidate.url.trim().slice(0, 2000) : "";
      if (!url) continue;
      const label =
        typeof candidate.label === "string" && candidate.label.trim()
          ? candidate.label.trim().slice(0, 200)
          : null;
      const provider =
        typeof candidate.provider === "string" && candidate.provider.trim()
          ? candidate.provider.trim().slice(0, 50)
          : null;
      links.push({ url, label, provider });
    }
    return links;
  } catch {
    return [];
  }
}

export function parseSongExternalLinkOverride(
  value: string | null | undefined,
): SongExternalLink[] | null {
  if (value == null || value === "") return null;
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return null;
  } catch {
    return null;
  }
  return parseSongExternalLinks(value);
}

function cleanExternalLinks(links: SongExternalLink[]): SongExternalLink[] {
  const cleaned: SongExternalLink[] = [];
  for (const link of links) {
    const url = link.url.trim().slice(0, 2000);
    if (!url) continue;
    const label = link.label?.trim().slice(0, 200) || null;
    const provider = link.provider?.trim().slice(0, 50) || null;
    cleaned.push({ url, label, provider });
  }
  return cleaned;
}

export function serializeSongExternalLinkOverride(
  links: SongExternalLink[] | null | undefined,
): string | null {
  if (links == null) return null;
  return JSON.stringify(cleanExternalLinks(links));
}

export function serializeSongExternalLinks(links: SongExternalLink[] | undefined): string | null {
  if (!links?.length) return null;
  const cleaned = cleanExternalLinks(links);
  return cleaned.length ? JSON.stringify(cleaned) : null;
}

function findMatchingBrace(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function extractAssignedJson(html: string, markers: string[]): unknown {
  for (const marker of markers) {
    const markerIndex = html.indexOf(marker);
    if (markerIndex === -1) continue;
    const start = html.indexOf("{", markerIndex + marker.length);
    if (start === -1) continue;
    const end = findMatchingBrace(html, start);
    if (end <= start) continue;
    try {
      return JSON.parse(html.slice(start, end + 1)) as unknown;
    } catch {
      // Try the next marker.
    }
  }
  return null;
}

function walkObjects(value: unknown, visit: (object: Record<string, unknown>) => void): void {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const entry of value) walkObjects(entry, visit);
    return;
  }
  const object = value as Record<string, unknown>;
  visit(object);
  for (const entry of Object.values(object)) walkObjects(entry, visit);
}

function nestedText(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object") return null;
  if (Array.isArray(value)) {
    const parts = value.map(nestedText).filter((part): part is string => Boolean(part));
    return parts.length ? parts.join("") : null;
  }
  const object = value as Record<string, unknown>;
  if (typeof object.simpleText === "string") return object.simpleText;
  if (typeof object.content === "string") return object.content;
  if (typeof object.text === "string") return object.text;
  if (Array.isArray(object.runs)) {
    const text = object.runs
      .map((run) =>
        run && typeof run === "object" && typeof (run as { text?: unknown }).text === "string"
          ? (run as { text: string }).text
          : "",
      )
      .join("");
    if (text) return text;
  }
  return null;
}

function extractYouTubeSuggestions(initialData: unknown): ExternalLinkSearchSuggestion[] {
  const suggestions: ExternalLinkSearchSuggestion[] = [];
  const seen = new Set<string>();
  const push = (
    videoId: string,
    title: string | null,
    channel: string | null,
    thumbnailUrl: string | null,
  ) => {
    if (!/^[A-Za-z0-9_-]{6,20}$/.test(videoId) || seen.has(videoId)) return;
    const url = `https://www.youtube.com/watch?v=${videoId}`;
    seen.add(videoId);
    suggestions.push({
      provider: "youtube",
      title: title?.trim() || "YouTube video",
      subtitle: channel?.trim() || null,
      url,
      thumbnailUrl: thumbnailUrl ?? `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
    });
  };

  walkObjects(initialData, (object) => {
    if (suggestions.length >= SEARCH_LIMIT) return;
    const video = object.videoRenderer as Record<string, unknown> | undefined;
    if (video && typeof video === "object") {
      const videoId = typeof video.videoId === "string" ? video.videoId : "";
      if (videoId) {
        const title = nestedText(video.title);
        const channel = nestedText(video.ownerText) ?? nestedText(video.longBylineText);
        let thumbnail: string | null = null;
        const thumbnails = (video.thumbnail as { thumbnails?: unknown } | undefined)?.thumbnails;
        if (Array.isArray(thumbnails) && thumbnails.length) {
          const last = thumbnails[thumbnails.length - 1] as { url?: unknown } | undefined;
          if (typeof last?.url === "string") thumbnail = last.url;
        }
        push(videoId, title, channel, thumbnail);
      }
      return;
    }
    const playlist = object.playlistRenderer as Record<string, unknown> | undefined;
    if (playlist && typeof playlist === "object") {
      const playlistId = typeof playlist.playlistId === "string" ? playlist.playlistId : "";
      if (playlistId && !seen.has("playlist:" + playlistId)) {
        const title = nestedText(playlist.title);
        const channel =
          nestedText(playlist.shortBylineText) ??
          nestedText(playlist.longBylineText) ??
          nestedText(playlist.ownerText);
        let thumbnail: string | null = null;
        const thumbnails = Array.isArray(playlist.thumbnails)
          ? playlist.thumbnails
          : Array.isArray(playlist.thumbnail)
            ? playlist.thumbnail
            : [];
        if (thumbnails.length) {
          const last = thumbnails[thumbnails.length - 1] as { url?: unknown } | undefined;
          if (typeof last?.url === "string") thumbnail = last.url;
        }
        seen.add("playlist:" + playlistId);
        suggestions.push({
          provider: "youtube",
          title: title?.trim() || "YouTube playlist",
          subtitle: channel ? `Playlist · ${channel.trim()}` : "Playlist",
          url: `https://www.youtube.com/playlist?list=${encodeURIComponent(playlistId)}`,
          thumbnailUrl: thumbnail,
        });
      }
      return;
    }
    const lockup = object.lockupViewModel as Record<string, unknown> | undefined;
    if (lockup && typeof lockup === "object") {
      const videoId =
        typeof lockup.contentId === "string"
          ? lockup.contentId
          : typeof lockup.contentImageOverlayViewModel === "object"
            ? ""
            : "";
      if (!videoId) return;
      const metadata = lockup.metadata as Record<string, unknown> | undefined;
      const lockupMeta = metadata?.lockupMetadataViewModel as
        | Record<string, unknown>
        | undefined;
      const title = nestedText(lockupMeta?.title);
      const contentMetadata = lockupMeta?.contentMetadataViewModel as
        | Record<string, unknown>
        | undefined;
      let channel: string | null = null;
      const rows = contentMetadata?.metadataRows;
      if (Array.isArray(rows) && rows.length) {
        const firstRow = rows[0] as { metadataParts?: unknown } | undefined;
        const parts = firstRow?.metadataParts;
        if (Array.isArray(parts)) {
          const texts = parts
            .map((part) => {
              if (!part || typeof part !== "object") return null;
              const record = part as Record<string, unknown>;
              return nestedText(record.text);
            })
            .filter((text): text is string => Boolean(text));
          channel = texts.find((text) => !/views?|watching|ago$/i.test(text)) ?? texts[0] ?? null;
        }
      }
      push(videoId, title, channel, null);
    }
  });

  return suggestions.slice(0, SEARCH_LIMIT);
}

export function parseYouTubeSearchHtml(html: string): ExternalLinkSearchSuggestion[] {
  const initialData = extractAssignedJson(html, [
    "var ytInitialData = ",
    "ytInitialData = ",
    'window["ytInitialData"] = ',
  ]);
  if (initialData) {
    const suggestions = extractYouTubeSuggestions(initialData);
    if (suggestions.length) return suggestions;
  }
  // Fallback for markup variants where the initial data shape changes.
  const suggestions: ExternalLinkSearchSuggestion[] = [];
  const seen = new Set<string>();
  for (const match of html.matchAll(/"videoId":"([A-Za-z0-9_-]{6,20})"/g)) {
    const id = match[1];
    if (seen.has(id)) continue;
    seen.add(id);
    suggestions.push({
      provider: "youtube",
      title: "YouTube video",
      subtitle: null,
      url: `https://www.youtube.com/watch?v=${id}`,
      thumbnailUrl: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
    });
    if (suggestions.length >= SEARCH_LIMIT) break;
  }
  return suggestions;
}

export async function searchYouTube(query: string): Promise<ExternalLinkSearchSuggestion[]> {
  const url = new URL("https://www.youtube.com/results");
  url.searchParams.set("search_query", query);
  url.searchParams.set("hl", "en");
  url.searchParams.set("gl", "US");
  const response = await fetch(url, {
    headers: {
      "User-Agent": BROWSER_USER_AGENT,
      "Accept-Language": "en-US,en;q=0.9",
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      Cookie: "CONSENT=YES+1",
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`YouTube search failed (${response.status})`);
  }
  const html = await response.text();
  return parseYouTubeSearchHtml(html);
}

async function fetchSpotifyToken(): Promise<string> {
  if (spotifyTokenCache && spotifyTokenCache.expiresAt > Date.now() + 30_000) {
    return spotifyTokenCache.token;
  }
  const clientId = process.env.SM_SPOTIFY_CLIENT_ID?.trim();
  const clientSecret = process.env.SM_SPOTIFY_CLIENT_SECRET?.trim();
  if (clientId && clientSecret) {
    const response = await fetch("https://accounts.spotify.com/api/token", {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`Spotify authentication failed (${response.status})`);
    }
    const data = (await response.json()) as { access_token?: unknown; expires_in?: unknown };
    if (typeof data.access_token !== "string" || !data.access_token) {
      throw new Error("Spotify authentication returned no token");
    }
    const expiresIn = typeof data.expires_in === "number" ? data.expires_in : 3600;
    spotifyTokenCache = {
      token: data.access_token,
      expiresAt: Date.now() + Math.max(60, expiresIn) * 1000,
    };
    return data.access_token;
  }

  const manualToken = process.env.SM_SPOTIFY_ACCESS_TOKEN?.trim();
  if (manualToken) {
    spotifyTokenCache = {
      token: manualToken,
      expiresAt: Date.now() + 10 * 60 * 1000,
    };
    return manualToken;
  }

  try {
    const response = await fetch(
      "https://open.spotify.com/get_access_token?reason=transport&productType=web_player",
      {
        headers: {
          "User-Agent": BROWSER_USER_AGENT,
          Accept: "application/json",
          "Accept-Language": "en-US,en;q=0.9",
        },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      },
    );
    if (response.ok) {
      const data = (await response.json()) as {
        accessToken?: unknown;
        accessTokenExpirationTimestampMs?: unknown;
      };
      if (typeof data.accessToken === "string" && data.accessToken) {
        const expiresAt =
          typeof data.accessTokenExpirationTimestampMs === "number"
            ? data.accessTokenExpirationTimestampMs
            : Date.now() + 30 * 60 * 1000;
        spotifyTokenCache = { token: data.accessToken, expiresAt };
        return data.accessToken;
      }
    }
  } catch {
    // Fall through to the configuration hint below.
  }
  throw new Error(
    "Spotify search is not configured. Add SM_SPOTIFY_CLIENT_ID and SM_SPOTIFY_CLIENT_SECRET (or SM_SPOTIFY_ACCESS_TOKEN) to the server environment.",
  );
}

interface SpotifyTrack {
  name?: unknown;
  artists?: unknown;
  album?: { name?: unknown; images?: unknown };
  external_urls?: { spotify?: unknown };
  id?: unknown;
}

interface SpotifyPlaylist {
  name?: unknown;
  owner?: { display_name?: unknown };
  images?: unknown;
  external_urls?: { spotify?: unknown };
  id?: unknown;
  tracks?: { total?: unknown };
}

function spotifyImageUrl(images: unknown): string | null {
  if (!Array.isArray(images) || !images.length) return null;
  const image = images[0] as { url?: unknown } | undefined;
  return typeof image?.url === "string" ? image.url : null;
}

export function parseSpotifySearchResponse(payload: unknown): ExternalLinkSearchSuggestion[] {
  const data = payload as
    | { tracks?: { items?: unknown }; playlists?: { items?: unknown } }
    | null
    | undefined;
  const tracks = Array.isArray(data?.tracks?.items) ? data!.tracks!.items! : [];
  const playlists = Array.isArray(data?.playlists?.items) ? data!.playlists!.items! : [];
  const suggestions: ExternalLinkSearchSuggestion[] = [];
  const seen = new Set<string>();
  for (const raw of (tracks as unknown[]).slice(0, SEARCH_LIMIT)) {
    if (!raw || typeof raw !== "object") continue;
    const track = raw as SpotifyTrack;
    const title = typeof track.name === "string" ? track.name.trim() : "";
    if (!title) continue;
    const artists = Array.isArray(track.artists)
      ? track.artists
          .map((artist) =>
            artist && typeof artist === "object" && typeof (artist as { name?: unknown }).name === "string"
              ? (artist as { name: string }).name
              : "",
          )
          .filter(Boolean)
      : [];
    const album = typeof track.album?.name === "string" ? track.album.name : "";
    const subtitleParts = [artists.join(", "), album].filter(Boolean);
    const externalUrl =
      typeof track.external_urls?.spotify === "string"
        ? track.external_urls.spotify
        : typeof track.id === "string"
          ? `https://open.spotify.com/track/${track.id}`
          : "";
    if (!externalUrl || seen.has(externalUrl)) continue;
    seen.add(externalUrl);
    suggestions.push({
      provider: "spotify",
      title,
      subtitle: subtitleParts.length ? subtitleParts.join(" · ") : null,
      url: externalUrl,
      thumbnailUrl: spotifyImageUrl(track.album?.images),
    });
  }
  for (const raw of (playlists as unknown[]).slice(0, 4)) {
    if (!raw || typeof raw !== "object") continue;
    const playlist = raw as SpotifyPlaylist;
    const title = typeof playlist.name === "string" ? playlist.name.trim() : "";
    if (!title) continue;
    const externalUrl =
      typeof playlist.external_urls?.spotify === "string"
        ? playlist.external_urls.spotify
        : typeof playlist.id === "string"
          ? `https://open.spotify.com/playlist/${playlist.id}`
          : "";
    if (!externalUrl || seen.has(externalUrl)) continue;
    seen.add(externalUrl);
    const owner =
      typeof playlist.owner?.display_name === "string" ? playlist.owner.display_name.trim() : "";
    const total = typeof playlist.tracks?.total === "number" ? playlist.tracks.total : null;
    const subtitleParts = [
      "Playlist",
      owner,
      total != null ? `${total} tracks` : "",
    ].filter(Boolean);
    suggestions.push({
      provider: "spotify",
      title,
      subtitle: subtitleParts.join(" · "),
      url: externalUrl,
      thumbnailUrl: spotifyImageUrl(playlist.images),
    });
  }
  return suggestions;
}

export async function searchSpotify(query: string): Promise<ExternalLinkSearchSuggestion[]> {
  const token = await fetchSpotifyToken();
  const url = new URL("https://api.spotify.com/v1/search");
  url.searchParams.set("q", query);
  url.searchParams.set("type", "track,playlist");
  url.searchParams.set("limit", String(SEARCH_LIMIT));
  url.searchParams.set("market", "US");
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (response.status === 401) {
    spotifyTokenCache = null;
  }
  if (!response.ok) {
    throw new Error(`Spotify search failed (${response.status})`);
  }
  return parseSpotifySearchResponse(await response.json());
}

export async function searchExternalLinks(
  provider: ExternalLinkSearchProvider,
  query: string,
): Promise<ExternalLinkSearchSuggestion[]> {
  return provider === "youtube" ? searchYouTube(query) : searchSpotify(query);
}
