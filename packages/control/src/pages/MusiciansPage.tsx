import { useEffect, useMemo, useRef, useState } from "react";
import {
  externalLinkDisplayLabel,
  externalLinkSite,
  normalizeSearchText,
  parseImageListContent,
  type DisplayViewLink,
  type SetlistDetail,
  type SetlistItem,
  type SetlistSummary,
  type Song,
  type SongAlternative,
  type SongAsset,
} from "@sm/shared";
import { api, ApiError, type SetlistMediaType } from "../api";
import { FullscreenButton } from "../components/FullscreenButton";
import { RenderedLyrics } from "../components/RenderedLyrics";
import { transposeKey } from "../chords";
import { PdfViewer } from "../components/PdfViewer";
import {
  ExternalLinkButtons,
  ExternalLinkSiteIcon,
} from "../components/SongExternalLinksEditor";
import { compactDate, pickCurrentSetlist } from "../service-date";
import { downloadBlob } from "../site-download";

function TransposeControl({
  value,
  onChange,
}: {
  value: number;
  onChange: (delta: number) => void;
}) {
  return (
    <div className="musician-transpose stepper" aria-label="Transpose chords">
      <span>Transpose</span>
      <button
        type="button"
        className="button ghost small"
        onClick={() => onChange(-1)}
        title="Transpose down one semitone"
      >
        −
      </button>
      <strong>{value > 0 ? `+${value}` : value}</strong>
      <button
        type="button"
        className="button ghost small"
        onClick={() => onChange(1)}
        title="Transpose up one semitone"
      >
        +
      </button>
    </div>
  );
}

function TextAsset({ assetId, semitones = 0 }: { assetId: string; semitones?: number }) {
  const [text, setText] = useState("Loading…");
  useEffect(() => {
    fetch(`/api/assets/${assetId}/file`, { credentials: "include" })
      .then((response) => response.text())
      .then(setText)
      .catch(() => setText("Could not load file"));
  }, [assetId]);
  return <RenderedLyrics text={text} className="text-asset" semitones={semitones} />;
}

function AssetViewer({ asset, semitones = 0 }: { asset: SongAsset; semitones?: number }) {
  if (asset.mime === "application/pdf" || asset.format === "pdf") {
    return <PdfViewer assetId={asset.id} title={asset.title} />;
  }
  if (asset.mime.startsWith("image/")) {
    return <img className="image-asset" src={`/api/assets/${asset.id}/file`} alt={asset.title} />;
  }
  return <TextAsset assetId={asset.id} semitones={semitones} />;
}

function FullscreenTextPanel({
  setlistId,
  itemId,
  fallback,
  transpose = 0,
}: {
  setlistId: string;
  itemId: string;
  fallback: string;
  transpose?: number;
}) {
  const [pages, setPages] = useState<Array<{ index: number; section: string | null; html: string }> | null>(
    null,
  );
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setPages(null);
    setFailed(false);
    api
      .setlistItemFullscreenPreview(setlistId, itemId, transpose)
      .then((result) => {
        if (!cancelled) setPages(result.pages);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [setlistId, itemId, transpose]);

  if (failed) return <RenderedLyrics text={fallback} />;
  if (!pages) return <p className="muted">Rendering fullscreen text…</p>;
  if (!pages.length) return <RenderedLyrics text={fallback} />;
  return (
    <div className="musicians-text-fullscreen">
      {pages.map((page) => (
        <div
          className="musicians-text-page page-text"
          key={page.index}
          dangerouslySetInnerHTML={{ __html: page.html }}
        />
      ))}
    </div>
  );
}

function serviceLabel(setlist: SetlistSummary): string {
  return `${compactDate(setlist.serviceDate)}${setlist.serviceTime ? ` · ${setlist.serviceTime}` : ""}`;
}

const MEDIA_LABELS: Record<SetlistMediaType, string> = {
  default: "Default",
  vocal: "Vocal",
  chords: "Chords",
  lead: "Lead",
  score: "Score",
  tab: "Tab",
};

function assetMediaType(asset: SongAsset): Exclude<SetlistMediaType, "default"> | null {
  if (asset.kind === "chordpro") return "chords";
  if (asset.kind === "guitar_tab") return "tab";
  if (asset.kind !== "score_pdf") return null;
  if (/vocal/i.test(asset.title)) return "vocal";
  if (/lead/i.test(asset.title)) return "lead";
  return "score";
}

function assetForMedia(
  assets: SongAsset[],
  mediaType: SetlistMediaType,
): SongAsset | null {
  if (mediaType === "default") return null;
  return assets.find((asset) => assetMediaType(asset) === mediaType) ?? null;
}

function SongFiles({
  assets,
  selectedAsset,
  onSelect,
  semitones = 0,
}: {
  assets: SongAsset[];
  selectedAsset: string;
  onSelect: (assetId: string) => void;
  semitones?: number;
}) {
  const current = assets.find((asset) => asset.id === selectedAsset);
  if (!assets.length) {
    return <p className="muted">No score, ChordPro file or tab attached to this song.</p>;
  }
  return (
    <div className="musician-score">
      <div className="panel-heading">
        <h3>Scores &amp; tabs</h3>
        <div className="asset-tabs">
          {assets.map((asset) => (
            <button
              key={asset.id}
              className={`button small ${asset.id === selectedAsset ? "primary" : "ghost"}`}
              onClick={() => onSelect(asset.id)}
              title={`View ${asset.kind.replace("_", " ")} “${asset.title}”`}
            >
              {asset.title || asset.kind.replace("_", " ")}
              {asset.key ? ` · ${asset.key}` : ""}
            </button>
          ))}
        </div>
      </div>
      {current ? (
        <AssetViewer asset={current} semitones={semitones} />
      ) : (
        <p className="muted">Choose a file to view.</p>
      )}
    </div>
  );
}

export default function MusiciansPage({
  notify,
}: {
  notify: (text: string, kind?: "info" | "error") => void;
}) {
  const [setlists, setSetlists] = useState<SetlistSummary[]>([]);
  const [selectedSetlist, setSelectedSetlist] = useState("");
  const [detail, setDetail] = useState<SetlistDetail | null>(null);
  const [selectedItem, setSelectedItem] = useState("");
  const [expandAll, setExpandAll] = useState(false);
  const [assets, setAssets] = useState<Record<string, SongAsset[]>>({});
  const [songs, setSongs] = useState<Record<string, Song>>({});
  const [selectedAsset, setSelectedAsset] = useState("");
  const [mediaType, setMediaType] = useState<SetlistMediaType>("default");
  const [downloadingMedia, setDownloadingMedia] = useState<SetlistMediaType | null>(null);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<"setlist" | "songs">("setlist");
  const [liveViews, setLiveViews] = useState<DisplayViewLink[]>([]);
  const [allSongs, setAllSongs] = useState<Song[]>([]);
  const [allSongsLoading, setAllSongsLoading] = useState(false);
  const [allSongsLoaded, setAllSongsLoaded] = useState(false);
  const [songSearch, setSongSearch] = useState("");
  const [selectedSongId, setSelectedSongId] = useState("");
  const [allSongAssets, setAllSongAssets] = useState<Record<string, SongAsset[]>>({});
  const [loadingAllSongAssets, setLoadingAllSongAssets] = useState<Record<string, boolean>>({});
  const [selectedAllAsset, setSelectedAllAsset] = useState("");
  const [knownAlternatives, setKnownAlternatives] = useState<SongAlternative[]>([]);
  const [altMenuOpen, setAltMenuOpen] = useState(false);
  const [itemTranspose, setItemTranspose] = useState<Record<string, number>>({});
  const [songTranspose, setSongTranspose] = useState<Record<string, number>>({});
  const viewerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    api
      .setlists()
      .then((result) => {
        setSetlists(result.setlists);
        const preferred = pickCurrentSetlist(result.setlists)?.id ?? result.setlists[0]?.id ?? "";
        setSelectedSetlist(preferred);
      })
      .catch((error) => notify(error instanceof ApiError ? error.message : "Could not load set lists", "error"))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!selectedSetlist) return;
    setDetail(null);
    setSelectedItem("");
    setSelectedAsset("");
    setAssets({});
    setSongs({});
    api
      .setlist(selectedSetlist)
      .then(async (result) => {
        setDetail(result.setlist);
        const songItems = result.setlist.items.filter((item) => item.kind === "song" && item.songId);
        const songIds = [...new Set(songItems.map((item) => item.songId!))];
        const entries = await Promise.all(
          songIds.map(async (songId) => {
            try {
              const [assetResult, songResult] = await Promise.all([
                api.songAssets(songId),
                api.song(songId),
              ]);
              return [songId, assetResult.assets, songResult.song] as const;
            } catch {
              return [songId, [] as SongAsset[], null] as const;
            }
          }),
        );
        const next: Record<string, SongAsset[]> = {};
        const nextSongs: Record<string, Song> = {};
        for (const [songId, list, song] of entries) {
          next[songId] = list;
          if (song) nextSongs[songId] = song;
        }
        setAssets(next);
        setSongs(nextSongs);
        const first = result.setlist.items[0];
        if (first) {
          setSelectedItem(first.id);
          const firstSong = result.setlist.items.find((item) => item.kind === "song" && item.songId);
          if (firstSong?.songId) setSelectedAsset(next[firstSong.songId]?.[0]?.id ?? "");
        }
      })
      .catch((error) => notify(error instanceof ApiError ? error.message : "Could not load service", "error"));
  }, [selectedSetlist]);

  useEffect(() => {
    api
      .displayViews()
      .then((result) =>
        setLiveViews(
          result.views.filter(
            (view) =>
              view.kind === "display" &&
              view.showInMusicians !== false &&
              Boolean(view.menuTitle),
          ),
        ),
      )
      .catch(() => setLiveViews([]));
  }, []);

  useEffect(() => {
    if (allSongsLoaded) return;
    setAllSongsLoading(true);
    const pageSize = 500;
    const loadAll = async () => {
      const found = new Map<string, Song>();
      for (let offset = 0; offset < 20_000; offset += pageSize) {
        const result = await api.songs("", { limit: pageSize, offset, summary: true });
        for (const song of result.songs) found.set(song.id, song);
        if (result.songs.length < pageSize) break;
      }
      return [...found.values()];
    };
    loadAll()
      .then((result) => {
        setAllSongs(result);
        setAllSongsLoaded(true);
        setSelectedSongId((current) => current || result[0]?.id || "");
      })
      .catch((error) => {
        setAllSongsLoaded(true);
        notify(error instanceof ApiError ? error.message : "Could not load songs", "error");
      })
      .finally(() => setAllSongsLoading(false));
  }, [allSongsLoaded]);

  useEffect(() => {
    if (viewMode !== "songs" || !selectedSongId) return;
    if (allSongAssets[selectedSongId] || loadingAllSongAssets[selectedSongId]) return;
    setLoadingAllSongAssets((current) => ({ ...current, [selectedSongId]: true }));
    api
      .songAssets(selectedSongId)
      .then((result) =>
        setAllSongAssets((current) => ({ ...current, [selectedSongId]: result.assets })),
      )
      .catch((error) => {
        setAllSongAssets((current) => ({ ...current, [selectedSongId]: [] }));
        notify(error instanceof ApiError ? error.message : "Could not load song files", "error");
      })
      .finally(() =>
        setLoadingAllSongAssets((current) => ({ ...current, [selectedSongId]: false })),
      );
  }, [viewMode, selectedSongId, allSongAssets, loadingAllSongAssets]);

  useEffect(() => {
    if (viewMode !== "songs" || !selectedSongId) return;
    const list = allSongAssets[selectedSongId] ?? [];
    if (list.some((asset) => asset.id === selectedAllAsset)) return;
    setSelectedAllAsset(list[0]?.id ?? "");
  }, [viewMode, selectedSongId, allSongAssets, selectedAllAsset]);

  useEffect(() => {
    setAltMenuOpen(false);
    if (viewMode !== "songs" || !selectedSongId) {
      setKnownAlternatives([]);
      return;
    }
    let cancelled = false;
    api
      .songAlternatives(selectedSongId)
      .then((result) => {
        if (cancelled) return;
        setKnownAlternatives(result.alternatives.filter((alternative) => alternative.known));
      })
      .catch(() => {
        if (!cancelled) setKnownAlternatives([]);
      });
    return () => {
      cancelled = true;
    };
  }, [viewMode, selectedSongId]);

  useEffect(() => {
    if (!altMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Element)) return;
      if (!event.target.closest(".musicians-alt-menu")) setAltMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setAltMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [altMenuOpen]);

  const availableMediaTypes = useMemo(() => {
    const present = new Set<Exclude<SetlistMediaType, "default">>();
    for (const list of Object.values(assets)) {
      for (const asset of list) {
        const type = assetMediaType(asset);
        if (type) present.add(type);
      }
    }
    const types: SetlistMediaType[] = ["default", "vocal", "chords", "lead"];
    if (present.has("score")) types.push("score");
    if (present.has("tab")) types.push("tab");
    return types;
  }, [assets]);

  const selected = useMemo(
    () => detail?.items.find((item) => item.id === selectedItem) ?? null,
    [detail, selectedItem],
  );
  const selectedSongAssets = selected?.songId ? assets[selected.songId] ?? [] : [];

  useEffect(() => {
    if (!selected?.songId) {
      setSelectedAsset("");
      return;
    }
    const list = assets[selected.songId] ?? [];
    setSelectedAsset(
      mediaType === "default"
        ? list[0]?.id ?? ""
        : assetForMedia(list, mediaType)?.id ?? "",
    );
  }, [assets, mediaType, selected?.songId]);

  useEffect(() => {
    if (!availableMediaTypes.includes(mediaType)) setMediaType("default");
  }, [availableMediaTypes, mediaType]);
  const selectedAllSong = useMemo(
    () => allSongs.find((song) => song.id === selectedSongId) ?? null,
    [allSongs, selectedSongId],
  );
  const allSongsSemitones = selectedSongId ? songTranspose[selectedSongId] ?? 0 : 0;
  const allSongsKey = transposeKey(selectedAllSong?.key, allSongsSemitones);
  const selectedAllSongAssets = selectedSongId ? allSongAssets[selectedSongId] ?? [] : [];
  const filteredAllSongs = useMemo(() => {
    const query = normalizeSearchText(songSearch);
    if (!query) return allSongs;
    return allSongs.filter((song) =>
      [song.title, song.alternateTitles ?? "", song.author ?? "", song.ccli ?? ""].some(
        (value) => normalizeSearchText(value).includes(query),
      ),
    );
  }, [allSongs, songSearch]);

  function selectAllSong(song: Song) {
    setSelectedSongId(song.id);
    setSelectedAllAsset("");
  }

  function openSongFromPicker(songId: string) {
    if (!songId) return;
    setSelectedSongId(songId);
    setViewMode("songs");
    window.setTimeout(
      () => viewerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
      0,
    );
  }

  function adjustItemTranspose(itemId: string, delta: number) {
    setItemTranspose((current) => ({
      ...current,
      [itemId]: Math.max(-24, Math.min(24, (current[itemId] ?? 0) + delta)),
    }));
  }

  function adjustSongTranspose(songId: string, delta: number) {
    setSongTranspose((current) => ({
      ...current,
      [songId]: Math.max(-24, Math.min(24, (current[songId] ?? 0) + delta)),
    }));
  }

  function selectItem(item: SetlistItem) {
    setSelectedItem(item.id);
    const list = item.songId ? assets[item.songId] ?? [] : [];
    setSelectedAsset(
      mediaType === "default"
        ? list[0]?.id ?? ""
        : assetForMedia(list, mediaType)?.id ?? "",
    );
  }

  async function downloadMedia(type: SetlistMediaType) {
    if (!selectedSetlist || downloadingMedia) return;
    setDownloadingMedia(type);
    try {
      const result = await api.downloadSetlistMediaPdf(selectedSetlist, type);
      downloadBlob(result.blob, result.filename);
      notify(`${MEDIA_LABELS[type]} PDF generated`);
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : `Could not generate the ${MEDIA_LABELS[type]} PDF`,
        "error",
      );
    } finally {
      setDownloadingMedia(null);
    }
  }

  if (loading) return <div className="panel">Loading services…</div>;

  return (
    <div className="musicians-page musicians-standalone-page">
      <div className="musicians-top-grid">
        <section className="panel musicians-toolbar">
          <div>
            <h2>Search by {viewMode === "setlist" ? "Setlist" : "Song"}</h2>
            <p className="muted">
              {viewMode === "setlist"
                ? "Open a service to view its songs, lyrics, scores and tabs."
                : "Browse the song library for lyrics, scores and tabs."}{" "}
              This view is read-only and never changes the live session.
            </p>
            <div className="segmented-buttons musicians-view-toggle" role="group" aria-label="Search by">
              <button
                type="button"
                className={`button ghost small ${viewMode === "setlist" ? "active" : ""}`}
                aria-pressed={viewMode === "setlist"}
                onClick={() => setViewMode("setlist")}
              >
                Setlist
              </button>
              <button
                type="button"
                className={`button ghost small ${viewMode === "songs" ? "active" : ""}`}
                aria-pressed={viewMode === "songs"}
                onClick={() => setViewMode("songs")}
              >
                Song
              </button>
            </div>
          </div>
          {viewMode === "setlist" && (
            <div className="musicians-service-controls">
              <label>
                Service
                <select value={selectedSetlist} onChange={(event) => setSelectedSetlist(event.target.value)}>
                  {setlists.map((setlist) => (
                    <option key={setlist.id} value={setlist.id}>
                      {setlist.name} — {serviceLabel(setlist)}
                    </option>
                  ))}
                </select>
              </label>
              <div className="musicians-media-types" role="group" aria-label="Set-list media type">
                {availableMediaTypes.map((type) => (
                  <div
                    key={type}
                    className={`musicians-media-type ${mediaType === type ? "active" : ""}`}
                  >
                    <button
                      type="button"
                      className="button small"
                      aria-pressed={mediaType === type}
                      onClick={() => setMediaType(type)}
                      title={`Show ${MEDIA_LABELS[type]} for every song, falling back to lyrics`}
                    >
                      {MEDIA_LABELS[type]}
                    </button>
                    <button
                      type="button"
                      className="button small musicians-media-download"
                      onClick={() => void downloadMedia(type)}
                      disabled={!selectedSetlist || downloadingMedia !== null}
                      title={`Download ${MEDIA_LABELS[type]} PDF for the whole set list, with lyrics fallback`}
                      aria-label={`Download ${MEDIA_LABELS[type]} PDF`}
                    >
                      {downloadingMedia === type ? "…" : "↓"}
                    </button>
                  </div>
                ))}
              </div>
              <p className="hint musicians-media-download-note">
                Click the ↓ arrow to download a full PDF for that media type for the whole set list.
              </p>
            </div>
          )}
        </section>

        <section className="panel musicians-live-views">
          <div className="panel-heading">
            <div>
              <h2>Live views</h2>
              <p className="muted">Open a live screen on another device or display.</p>
            </div>
          </div>
          {liveViews.length ? (
            <div className="musicians-live-view-buttons">
              {liveViews.map((view) => (
                <a
                  key={view.id}
                  className="button small"
                  href={view.url}
                  target="_blank"
                  rel="noreferrer"
                  title={`Open live view “${view.menuTitle || view.label}”`}
                >
                  {view.menuTitle || view.label}
                </a>
              ))}
            </div>
          ) : (
            <p className="muted">No live views are configured.</p>
          )}
        </section>
      </div>

      {viewMode === "setlist" ? (
        <section className={`panel musicians-viewer ${expandAll ? "musicians-expanded" : ""}`} ref={viewerRef}>
          {detail ? (
            <>
              <div className="panel-heading">
                <div>
                  <h2>{detail.name}</h2>
                  <p className="muted">
                    {serviceLabel(detail)} · {detail.items.length} item
                    {detail.items.length === 1 ? "" : "s"}
                  </p>
                </div>
                <div className="button-row">
                  <button
                    type="button"
                    className={`button small ${expandAll ? "primary" : "ghost"}`}
                    aria-pressed={expandAll}
                    onClick={() => setExpandAll((current) => !current)}
                    title={
                      expandAll
                        ? "Collapse all item panels and restore inner scrolling"
                        : "Expand every item panel and remove inner scrollbars"
                    }
                  >
                    {expandAll ? "Collapse all" : "Expand all"}
                  </button>
                  <FullscreenButton targetRef={viewerRef} />
                </div>
              </div>

              {detail.externalLinks?.length > 0 && (
                <div className="musician-setlist-links">
                  <div className="musician-media-heading">
                    <strong>Set-list media</strong>
                  </div>
                  <ExternalLinkButtons links={detail.externalLinks} />
                </div>
              )}

              <div className="musician-items">
                {detail.items.map((item) => {
                  const songAssets = item.songId ? assets[item.songId] ?? [] : [];
                  const song = item.songId ? songs[item.songId] : undefined;
                  const localTranspose = itemTranspose[item.id] ?? 0;
                  const semitones = (item.transpose ?? 0) + localTranspose;
                  const key = transposeKey(item.keyOverride ?? song?.key ?? null, semitones);
                  const mediaAsset =
                    mediaType === "default"
                      ? null
                      : assetForMedia(songAssets, mediaType);
                  const isSelected = item.id === selectedItem;
                  const externalLinks =
                    item.externalLinksOverride != null
                      ? item.externalLinksOverride
                      : song?.externalLinks ?? [];
                  const showTranspose = item.kind === "song" || item.kind === "text";
                  return (
                    <article key={item.id} className={`musician-item ${isSelected ? "selected" : ""}`}>
                      <div className="musician-item-header">
                        <button
                          className="musician-item-head"
                          onClick={() => selectItem(item)}
                          title={`Show lyrics, scores and tabs for “${item.title}”`}
                        >
                          <span className={`item-icon ${item.kind}`}>
                            {item.kind === "song"
                              ? "♫"
                              : item.kind === "bible"
                                ? "✝"
                                : item.kind === "image_list"
                                  ? "▦"
                                  : item.kind === "tarp"
                                    ? "✦"
                                    : "T"}
                          </span>
                          <span>
                            <strong>{item.title}</strong>
                            <span className="muted">
                              {item.kind === "song"
                                ? "Song"
                                : item.kind === "bible"
                                  ? "Bible"
                                  : item.kind === "image_list"
                                    ? "Image list"
                                    : item.kind === "tarp"
                                      ? "Tarp"
                                      : "Text"}
                              {key ? ` · key ${key}` : ""}
                              {semitones ? ` · transpose ${semitones > 0 ? "+" : ""}${semitones}` : ""}
                              {songAssets.length ? ` · ${songAssets.length} file${songAssets.length === 1 ? "" : "s"}` : ""}
                            </span>
                            {item.notes && <span className="musician-notes">{item.notes}</span>}
                          </span>
                        </button>
                        {showTranspose && (
                          <div className="musician-item-actions">
                            <TransposeControl
                              value={semitones}
                              onChange={(delta) => adjustItemTranspose(item.id, delta)}
                            />
                          </div>
                        )}
                      </div>

                      {item.kind === "song" && externalLinks.length > 0 && (
                        <div className="musician-item-media-links">
                          <div className="musician-media-heading">
                            <strong>External media</strong>
                            {item.externalLinksOverride != null && (
                              <span className="local-badge">Set-list override</span>
                            )}
                          </div>
                          <ExternalLinkButtons links={externalLinks} />
                        </div>
                      )}

                      {(expandAll || isSelected) && (
                        <div className="musician-item-body">
                          {item.kind === "song" ? (
                            mediaAsset ? (
                              <>
                                <div className="musician-media-heading">
                                  <strong>{MEDIA_LABELS[mediaType]}</strong>
                                  <span className="muted">
                                    {mediaAsset.title}
                                    {mediaAsset.key ? ` · ${mediaAsset.key}` : ""}
                                  </span>
                                </div>
                                <AssetViewer asset={mediaAsset} semitones={semitones} />
                              </>
                            ) : (
                              <>
                                {mediaType !== "default" && (
                                  <p className="hint">
                                    No {MEDIA_LABELS[mediaType]} file attached — showing lyrics.
                                  </p>
                                )}
                                {item.content != null && (
                                  <span className="local-badge">Set-list lyrics</span>
                                )}
                                <RenderedLyrics
                                  text={item.content ?? song?.lyrics ?? "Lyrics are not available for this song."}
                                  semitones={semitones}
                                />
                                {mediaType === "default" && (!expandAll || isSelected) && (
                                  <SongFiles
                                    assets={songAssets}
                                    selectedAsset={selectedAsset}
                                    onSelect={setSelectedAsset}
                                    semitones={semitones}
                                  />
                                )}
                              </>
                            )
                          ) : item.kind === "image_list" ? (
                            <p className="muted">
                              {parseImageListContent(item.content)?.images.length ?? 0} images in this
                              image list. View it on a display.
                            </p>
                          ) : item.kind === "tarp" ? (
                            <p className="muted">Tarp presentation. View it on a display.</p>
                          ) : item.content ? (
                            <FullscreenTextPanel
                              setlistId={detail.id}
                              itemId={item.id}
                              fallback={item.content}
                              transpose={semitones}
                            />
                          ) : null}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </>
          ) : (
            <p className="muted">Choose a service to open it.</p>
          )}
        </section>
      ) : (
        <div className="musicians-grid">
          <aside className="panel musicians-songs musicians-setlists" data-key-list>
            <div className="panel-heading">
              <h3>All songs</h3>
              <span className="muted">
                {songSearch ? `${filteredAllSongs.length} / ${allSongs.length}` : allSongs.length}
              </span>
            </div>
            <div className="musicians-song-picker">
              <label>
                Search songs
                <input
                  type="search"
                  value={songSearch}
                  onChange={(event) => setSongSearch(event.target.value)}
                  placeholder="Title, author, CCLI…"
                />
              </label>
              <label>
                Song
                <select
                  value={selectedSongId}
                  onChange={(event) => openSongFromPicker(event.target.value)}
                  disabled={allSongsLoading || !filteredAllSongs.length}
                >
                  <option value="">
                    {allSongsLoading
                      ? "Loading songs…"
                      : filteredAllSongs.length
                        ? "Choose a song…"
                        : "No songs match"}
                  </option>
                  {filteredAllSongs.map((song) => (
                    <option key={song.id} value={song.id}>
                      {song.title}
                      {song.author ? ` — ${song.author}` : ""}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {allSongsLoading || !allSongsLoaded ? (
              <p className="muted">Loading songs…</p>
            ) : (
              <>
                {filteredAllSongs.map((song) => (
                  <button
                    key={song.id}
                    data-key-list-item
                    className={`musician-song ${song.id === selectedSongId ? "current" : ""}`}
                    onClick={() => selectAllSong(song)}
                    title={`Open “${song.title}”`}
                  >
                    <strong>{song.title}</strong>
                    <span>
                      {[
                        song.author,
                        song.key ? `key ${song.key}` : "",
                        allSongAssets[song.id]?.length
                          ? `${allSongAssets[song.id].length} file${
                              allSongAssets[song.id].length === 1 ? "" : "s"
                            }`
                          : "",
                      ]
                        .filter(Boolean)
                        .join(" · ") || "Song"}
                      {song.externalLinks?.length > 0 && (
                        <span
                          className="song-row-links"
                          title={song.externalLinks
                            .map((link) => externalLinkDisplayLabel(link))
                            .join(", ")}
                        >
                          {song.externalLinks.map((link, index) => (
                            <ExternalLinkSiteIcon
                              key={`${link.url}:${index}`}
                              site={externalLinkSite(link.url, link.provider)}
                              size={13}
                            />
                          ))}
                        </span>
                      )}
                    </span>
                  </button>
                ))}
                {!filteredAllSongs.length && (
                  <p className="muted">
                    {songSearch ? `No songs match “${songSearch}”.` : "No songs in the library."}
                  </p>
                )}
              </>
            )}
          </aside>

          <section className="panel musicians-viewer" ref={viewerRef}>
            {selectedAllSong ? (
              <>
                <div className="panel-heading">
                  <div>
                    <h2>{selectedAllSong.title}</h2>
                    <p className="muted">
                      {[
                        selectedAllSong.author,
                        selectedAllSong.ccli ? `CCLI ${selectedAllSong.ccli}` : "",
                        allSongsKey ? `key ${allSongsKey}` : "",
                      ]
                        .filter(Boolean)
                        .join(" · ") || "Song"}
                    </p>
                  </div>
                  <div className="button-row">
                    {knownAlternatives.length > 0 && (
                      <div className="musicians-alt-menu">
                        <button
                          type="button"
                          className="button ghost small alt-button"
                          aria-haspopup="menu"
                          aria-expanded={altMenuOpen}
                          onClick={() => setAltMenuOpen((current) => !current)}
                          title={`Choose from ${knownAlternatives.length} known alternative${
                            knownAlternatives.length === 1 ? "" : "s"
                          }`}
                        >
                          ALT
                        </button>
                        {altMenuOpen && (
                          <div
                            className="musicians-alt-popover"
                            role="menu"
                            aria-label="Known alternatives"
                          >
                            <span className="musicians-alt-heading">Known alternatives</span>
                            {knownAlternatives.map((alternative) => (
                              <button
                                key={alternative.id}
                                type="button"
                                role="menuitem"
                                className={`musicians-alt-option ${
                                  alternative.id === selectedSongId ? "current" : ""
                                }`}
                                onClick={() => {
                                  setSelectedSongId(alternative.id);
                                  setSelectedAllAsset("");
                                  setAltMenuOpen(false);
                                }}
                                title={`Show “${alternative.title}”`}
                              >
                                <strong>{alternative.title}</strong>
                                <span className="muted">
                                  {alternative.author || "Unknown author"}
                                  {alternative.key ? ` · key ${alternative.key}` : ""}
                                  {alternative.source ? ` · source ${alternative.source}` : ""}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                    <TransposeControl
                      value={allSongsSemitones}
                      onChange={(delta) => adjustSongTranspose(selectedSongId, delta)}
                    />
                    <FullscreenButton targetRef={viewerRef} />
                  </div>
                </div>
                {selectedAllSong.externalLinks?.length > 0 && (
                  <div className="musician-external-links">
                    <div className="musician-media-heading">
                      <strong>External media</strong>
                    </div>
                    <ExternalLinkButtons links={selectedAllSong.externalLinks} />
                  </div>
                )}
                <RenderedLyrics
                  text={selectedAllSong.lyrics || "Lyrics are not available for this song."}
                  semitones={allSongsSemitones}
                />
                {loadingAllSongAssets[selectedSongId] ? (
                  <p className="muted">Loading scores and tabs…</p>
                ) : (
                  <SongFiles
                    assets={selectedAllSongAssets}
                    selectedAsset={selectedAllAsset}
                    onSelect={setSelectedAllAsset}
                    semitones={allSongsSemitones}
                  />
                )}
              </>
            ) : (
              <p className="muted">Choose a song to open it.</p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
