import { useEffect, useMemo, useRef, useState } from "react";
import {
  externalLinkDisplayLabel,
  externalLinkSite,
  formatVerseOrder,
  isAudioMediaPath,
  isRepeatCountInstruction,
  italicizeRepeatInstructions,
  normalizeSearchText,
  parseVerseOrder,
  removeSongInstructions,
  simplifySongPageIds,
  songInstructionAnalysis,
} from "@sm/shared";
import type {
  ChordProFilePreview,
  LiveState,
  SetlistSummary,
  SiteScraperProviderSummary,
  Song,
  SongAsset,
  SongExternalLink,
  OpenLpScan,
  SongHistory,
  SongImportDecision,
  SongImportReport,
  SongImportScan,
  SongAlternative,
  SongLowercaseChordChange,
  SongVersion,
  VideoAsset,
} from "@sm/shared";
import { useAdapters } from "../adapters";
import { api, ApiError } from "../api";
import { ArchiveDeleteDialog } from "../components/ArchiveDeleteDialog";
import { ChordProUpdateDialog } from "../components/ChordProUpdateDialog";
import { PageContentEditor } from "../components/PageContentEditor";
import { SaveButton } from "../components/SaveButton";
import { SearchableSelect } from "../components/SearchableSelect";
import { LowercaseChordFixDialog } from "../components/LowercaseChordFixDialog";
import { SiteSongDownloadPanel } from "../components/SiteSongDownloadPanel";
import { SongFullscreenPreview } from "../components/SongFullscreenPreview";
import {
  ExternalLinkSiteIcon,
  SongExternalLinksEditor,
} from "../components/SongExternalLinksEditor";
import { VerseOrderEditor } from "../components/VerseOrderEditor";
import { changeList } from "../form-changes";
import { ReadOnlyFieldset, usePageAccess } from "../page-access";
import { songApprovalPrompt } from "../song-approval";
import { compactDate, compactDateTime, pickCurrentSetlist } from "../service-date";
import { useSessionState } from "../session-state";
import { loadActiveSiteProvider, updateSongFromSite } from "../site-update";

const EMPTY = {
  title: "",
  alternateTitles: "",
  author: "",
  copyright: "",
  ccli: "",
  key: "",
  verseOrder: "",
  lyricsMarkdown: false,
  lyrics: "",
  songSelectInfo: "",
  externalLinks: [] as SongExternalLink[],
  backingTrackPath: "",
  backingTrackEnabled: false,
  backingTrackVideoMode: "boxed" as "fullscreen" | "boxed",
  backingTrackStartSeconds: "",
  backingTrackEndSeconds: "",
};

function songBackingTrackType(song: Song): "audio" | "video" | null {
  if (!song.backingTrackPath) return null;
  return isAudioMediaPath(song.backingTrackPath) ? "audio" : "video";
}

function backingSecondsDraft(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : "";
}

function optionalBackingSeconds(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function formFromSong(song: Song) {
  return {
    title: song.title,
    alternateTitles: song.alternateTitles ?? "",
    author: song.author ?? "",
    copyright: song.copyright ?? "",
    ccli: song.ccli ?? "",
    key: song.key ?? "",
    verseOrder: song.verseOrder ?? "",
    lyricsMarkdown: song.lyricsMarkdown,
    lyrics: song.lyrics,
    songSelectInfo: song.songSelectInfo ?? "",
    externalLinks: song.externalLinks ?? [],
    backingTrackPath: song.backingTrackPath ?? "",
    backingTrackEnabled: Boolean(song.backingTrackEnabled),
    backingTrackVideoMode: song.backingTrackVideoMode ?? "boxed",
    backingTrackStartSeconds: backingSecondsDraft(song.backingTrackStartSeconds),
    backingTrackEndSeconds: backingSecondsDraft(song.backingTrackEndSeconds),
  };
}

type SongSearchFieldMode =
  | "title"
  | "title-alt"
  | "title-alt-author"
  | "title-alt-ccli"
  | "all";

function songSearchValues(
  song: Song,
  mode: SongSearchFieldMode,
  includeBody: boolean,
): string[] {
  const values = [song.title];
  if (mode !== "title") values.push(song.alternateTitles ?? "");
  if (mode === "title-alt-author") values.push(song.author ?? "");
  if (mode === "title-alt-ccli") values.push(song.ccli ?? "");
  if (mode === "all") {
    values.push(
      song.author ?? "",
      song.ccli ?? "",
      song.key ?? "",
      song.copyright ?? "",
      song.songSelectInfo ?? "",
    );
  }
  if (includeBody) values.push(song.lyrics);
  return values.filter(Boolean);
}

export default function SongsPage({
  live,
  onQuickSong,
  onAppendSong,
  notify,
}: {
  live: LiveState;
  onQuickSong: (songId: string) => Promise<void>;
  onAppendSong: (songId: string) => Promise<void>;
  notify: (text: string, kind?: "info" | "error") => void;
}) {
  const { canWrite, canApproveSongs } = usePageAccess();
  const { songSelectEnabled } = useAdapters();
  const [songs, setSongs] = useState<Song[]>([]);
  const [search, setSearch] = useState("");
  const [searchFieldMode, setSearchFieldMode] =
    useState<SongSearchFieldMode>("title-alt");
  const [searchBody, setSearchBody] = useState(false);
  const [selectedId, setSelectedId] = useSessionState<string | null>("songs:selected", null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedSongIds, setSelectedSongIds] = useState<Set<string>>(() => new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [bulkArchiving, setBulkArchiving] = useState(false);
  const [simplifyPageIds, setSimplifyPageIds] = useState(false);
  const [simplifyImportPageIds, setSimplifyImportPageIds] = useState(false);
  const [pageIdShortcuts, setPageIdShortcuts] = useState<Record<string, string>>({});
  const [form, setForm] = useState({ ...EMPTY });
  const [saving, setSaving] = useState(false);
  const [approvalSaving, setApprovalSaving] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState<SongHistory | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [siteProvider, setSiteProvider] = useState<SiteScraperProviderSummary | null>(null);
  const [siteUpdatingId, setSiteUpdatingId] = useState<string | null>(null);
  const [fixingPageNameId, setFixingPageNameId] = useState<string | null>(null);
  const [fixingLowercaseChordsId, setFixingLowercaseChordsId] = useState<string | null>(null);
  const [previewingFullscreen, setPreviewingFullscreen] = useState(false);
  const [fullscreenPreview, setFullscreenPreview] = useState<{
    url: string;
    title: string;
    pageCount: number;
  } | null>(null);
  const [instructionPanelDismissed, setInstructionPanelDismissed] = useState(false);
  const [lowercasePrompt, setLowercasePrompt] = useState<{
    songId: string;
    title: string;
    changes: SongLowercaseChordChange[];
  } | null>(null);
  const [chordProOpen, setChordProOpen] = useState(false);
  const [lyricsRevision, setLyricsRevision] = useState(0);
  const lyricsRef = useRef<HTMLDivElement | null>(null);
  const restoredSelection = useRef(false);
  const [scan, setScan] = useState<SongImportScan | null>(null);
  const [scanning, setScanning] = useState(false);
  const [importing, setImporting] = useState(false);
  const [openlpFile, setOpenlpFile] = useState<File | null>(null);
  const [openlpScan, setOpenlpScan] = useState<OpenLpScan | null>(null);
  const [openlpSelected, setOpenlpSelected] = useState<Set<string>>(new Set());
  const [openlpScanning, setOpenlpScanning] = useState(false);
  const [openlpApplying, setOpenlpApplying] = useState(false);
  const [showOpenlpUnchanged, setShowOpenlpUnchanged] = useState(false);
  const [openlpApprovedBy, setOpenlpApprovedBy] = useState("");
  const [openlpRemoteUrl, setOpenlpRemoteUrl] = useState<string | null>(null);
  const [openlpIgnoreChurchCcli, setOpenlpIgnoreChurchCcli] = useState("");
  const [importReport, setImportReport] = useState<SongImportReport | null>(null);
  const [importDecisions, setImportDecisions] = useState<
    Record<
      string,
      { action: "skip" | "replace" | "duplicate"; title: string; alternateTitles: string }
    >
  >({});
  const [assets, setAssets] = useState<SongAsset[]>([]);
  const [assetFile, setAssetFile] = useState<File | null>(null);
  const [assetKind, setAssetKind] = useState("score_pdf");
  const [assetTitle, setAssetTitle] = useState("");
  const [assetKey, setAssetKey] = useState("");
  const [uploadingAsset, setUploadingAsset] = useState(false);
  const [newOrderName, setNewOrderName] = useState("");
  const [newOrderText, setNewOrderText] = useState("");
  const [versions, setVersions] = useState<SongVersion[]>([]);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [restoringVersionId, setRestoringVersionId] = useState<string | null>(null);
  const [alternatives, setAlternatives] = useState<SongAlternative[]>([]);
  const [alternativesLoading, setAlternativesLoading] = useState(false);
  const [setlists, setSetlists] = useState<SetlistSummary[]>([]);
  const [targetSetlist, setTargetSetlist] = useState("");
  const [addingToSetlist, setAddingToSetlist] = useState(false);
  const [showingLive, setShowingLive] = useState(false);
  const [appendingLive, setAppendingLive] = useState(false);
  const [videos, setVideos] = useState<VideoAsset[]>([]);
  const [ytDlpAvailable, setYtDlpAvailable] = useState(false);
  const [extractBackingAudio, setExtractBackingAudio] = useState(false);
  const [uploadingBackingMedia, setUploadingBackingMedia] = useState(false);
  const [backingYoutubeUrl, setBackingYoutubeUrl] = useState("");
  const [backingYoutubeBusy, setBackingYoutubeBusy] = useState(false);

  async function load(): Promise<Song[]> {
    const result = await api.songs();
    setSongs(result.songs);
    return result.songs;
  }

  useEffect(() => {
    load().catch(() => notify("Could not load songs", "error"));
  }, []);

  useEffect(() => {
    api
      .videos()
      .then((result) => {
        setVideos(result.videos);
        setYtDlpAvailable(Boolean(result.ytDlp?.available));
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!songSelectEnabled) {
      setSiteProvider(null);
      return;
    }
    void loadActiveSiteProvider().then(setSiteProvider);
  }, [songSelectEnabled]);

  useEffect(() => {
    if (restoredSelection.current || !songs.length) return;
    restoredSelection.current = true;
    const restored = selectedId
      ? songs.find((song) => song.id === selectedId)
      : undefined;
    if (restored) select(restored);
    else if (selectedId) setSelectedId(null);
  }, [songs]);

  async function updateFromSite(song: Song) {
    if (!siteProvider) return;
    setSiteUpdatingId(song.id);
    try {
      const result = await updateSongFromSite(siteProvider, song.id, song.title, notify);
      if (result) {
        const nextSongs = await load();
        const updated = nextSongs.find((entry) => entry.id === result.song.id);
        if (updated) {
          select(updated);
          await refreshAssets(updated.id);
          const instructionTotal = songInstructionAnalysis(updated.lyrics).instructions.length;
          if (instructionTotal > 0) {
            notify(
              `Found ${instructionTotal} song instruction${instructionTotal === 1 ? "" : "s"} — review the suggested options in the editor`,
            );
          }
        }
        if (result.lowercaseChords.count > 0) {
          setLowercasePrompt({
            songId: result.song.id,
            title: result.song.title,
            changes: result.lowercaseChords.changes,
          });
        }
      }
    } finally {
      setSiteUpdatingId(null);
    }
  }

  async function handleImportedSong(song: { id: string; title: string }) {
    const nextSongs = await load();
    const updated = nextSongs.find((entry) => entry.id === song.id);
    if (!updated) return;
    if (!selectedId || selectedId === updated.id) {
      select(updated);
      await refreshAssets(updated.id);
    }
    const instructionTotal = songInstructionAnalysis(updated.lyrics).instructions.length;
    if (instructionTotal > 0) {
      notify(
        `Found ${instructionTotal} song instruction${instructionTotal === 1 ? "" : "s"} — review the suggested options in the editor`,
      );
    }
  }

  function applyChordPro(preview: ChordProFilePreview) {
    setForm((current) => ({
      ...current,
      title: preview.title || current.title,
      alternateTitles: preview.alternateTitles ?? current.alternateTitles,
      author: preview.author ?? current.author,
      copyright: preview.copyright ?? current.copyright,
      ccli: preview.ccli ?? current.ccli,
      key: preview.key ?? current.key,
      verseOrder: "",
      lyrics: preview.lyrics,
      songSelectInfo: preview.songSelectInfo ?? current.songSelectInfo,
    }));
    setLyricsRevision((current) => current + 1);
    notify("ChordPro lyrics loaded into the editor — review and save the song");
  }

  useEffect(() => {
    if (!lyricsRevision) return;
    lyricsRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [lyricsRevision]);

  function removeInstructionsFromLyrics() {
    const result = removeSongInstructions(form.lyrics);
    if (!result.removed.length) return;
    setForm({ ...form, lyrics: result.lyrics });
    notify(
      `Removed ${result.removed.length} song instruction${result.removed.length === 1 ? "" : "s"} — review and save the song`,
    );
  }

  function keepRepeatInstructionsItalic() {
    const result = italicizeRepeatInstructions(form.lyrics);
    if (!result.italicized.length) return;
    const changed = result.lyrics !== form.lyrics;
    setForm({ ...form, lyrics: result.lyrics, lyricsMarkdown: true });
    notify(
      changed
        ? `Kept ${result.italicized.length} repeat instruction${result.italicized.length === 1 ? "" : "s"} in italics and enabled Markdown styling — review and save the song`
        : "Repeat instructions are already italic; Markdown styling enabled",
    );
  }

  function applyInstructionVerseOrder() {
    if (!instructionSuggestion) return;
    setForm({ ...form, verseOrder: instructionSuggestion });
    notify("Verse order updated from the song instructions — review and save the song");
  }

  async function previewFullscreen() {
    setPreviewingFullscreen(true);
    try {
      const result = await api.songFullscreenPreview({
        title: form.title || "Song preview",
        lyrics: form.lyrics,
        lyricsMarkdown: form.lyricsMarkdown,
        verseOrder: form.verseOrder || null,
        key: form.key || null,
      });
      setFullscreenPreview({
        url: result.url,
        title: form.title || "Song preview",
        pageCount: result.pageCount,
      });
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not build the fullscreen preview",
        "error",
      );
    } finally {
      setPreviewingFullscreen(false);
    }
  }

  async function fixPageNames(song: Song) {
    setFixingPageNameId(song.id);
    try {
      const result = await api.applySongPageIdFixes([song.id]);
      const nextSongs = await load();
      if (selectedId === song.id) {
        const updated = nextSongs.find((entry) => entry.id === song.id);
        if (updated) select(updated);
      }
      notify(
        result.updated
          ? `Fixed page names in “${song.title}”`
          : `No page name changes needed for “${song.title}”`,
      );
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not fix page names", "error");
    } finally {
      setFixingPageNameId(null);
    }
  }

  async function fixLowercaseChords(song: Pick<Song, "id" | "title">): Promise<boolean> {
    setFixingLowercaseChordsId(song.id);
    try {
      const result = await api.applySongLowercaseChordFixes([song.id]);
      const nextSongs = await load();
      if (selectedId === song.id) {
        const updated = nextSongs.find((entry) => entry.id === song.id);
        if (updated) select(updated);
      }
      notify(
        result.updated
          ? `Fixed lowercase chords in “${song.title}”`
          : `No lowercase chord changes needed for “${song.title}”`,
      );
      return true;
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not fix lowercase chords",
        "error",
      );
      return false;
    } finally {
      setFixingLowercaseChordsId(null);
    }
  }

  useEffect(() => {
    api
      .setlists()
      .then((result) => {
        setSetlists(result.setlists);
        const preferred =
          (live.setlistId && result.setlists.find((setlist) => setlist.id === live.setlistId)?.id) ||
          pickCurrentSetlist(result.setlists)?.id ||
          "";
        setTargetSetlist(preferred);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    api
      .settings()
      .then((result) => setPageIdShortcuts(result.settings.pageIdShortcuts))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!selectedId) {
      setAssets([]);
      return;
    }
    void refreshAssets(selectedId);
  }, [selectedId]);

  async function refreshAssets(songId: string) {
    try {
      const result = await api.songAssets(songId);
      setAssets(result.assets);
    } catch {
      setAssets([]);
    }
  }

  const filtered = useMemo(() => {
    const q = normalizeSearchText(search);
    if (!q) return songs;
    return songs.filter((song) =>
      songSearchValues(song, searchFieldMode, searchBody).some((value) =>
        normalizeSearchText(value).includes(q),
      ),
    );
  }, [songs, search, searchFieldMode, searchBody]);

  const selectedSong = songs.find((song) => song.id === selectedId) ?? null;

  useEffect(() => {
    if (!selectedId) {
      setVersions([]);
      return;
    }
    let active = true;
    setVersionsLoading(true);
    api
      .songVersions(selectedId)
      .then((result) => {
        if (active) setVersions(result.versions);
      })
      .catch(() => {
        if (active) setVersions([]);
      })
      .finally(() => {
        if (active) setVersionsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedId, selectedSong?.headVersionId]);

  async function refreshSongAlternatives(songId: string) {
    setAlternativesLoading(true);
    try {
      const result = await api.songAlternatives(songId);
      setAlternatives(result.alternatives);
    } catch {
      setAlternatives([]);
    } finally {
      setAlternativesLoading(false);
    }
  }

  useEffect(() => {
    if (!selectedId) {
      setAlternatives([]);
      return;
    }
    void refreshSongAlternatives(selectedId);
  }, [selectedId, selectedSong?.updatedAt]);

  async function markSongAlternative(alternative: SongAlternative) {
    if (!selectedId) return;
    if (
      !confirm(
        `Mark “${alternative.title}” as a known valid alternative of this song? ` +
          "It will be listed first in the ALT chooser and stop appearing as a duplicate.",
      )
    ) {
      return;
    }
    try {
      await api.markSongsAlternative(selectedId, alternative.id);
      await refreshSongAlternatives(selectedId);
      notify(`Marked “${alternative.title}” as a known alternative`);
    } catch (error) {
      notify(
        error instanceof ApiError
          ? error.message
          : "Could not mark the song as a known alternative",
        "error",
      );
    }
  }

  async function unmarkSongAlternative(alternative: SongAlternative) {
    if (!selectedId) return;
    if (
      !confirm(
        `Remove the known-alternative link to “${alternative.title}”?`,
      )
    ) {
      return;
    }
    try {
      await api.unmarkSongsAlternative(selectedId, alternative.id);
      await refreshSongAlternatives(selectedId);
      notify(`Removed the known-alternative link to “${alternative.title}”`);
    } catch (error) {
      notify(
        error instanceof ApiError
          ? error.message
          : "Could not remove the known-alternative link",
        "error",
      );
    }
  }

  const knownAlternatives = alternatives.filter((alternative) => alternative.known);
  const possibleAlternatives = alternatives.filter((alternative) => !alternative.known);
  const instructionAnalysis = useMemo(() => songInstructionAnalysis(form.lyrics), [form.lyrics]);
  const savedInstructionAnalysis = useMemo(
    () => (selectedSong ? songInstructionAnalysis(selectedSong.lyrics) : null),
    [selectedSong],
  );
  const instructionSuggestion =
    instructionAnalysis.suggestedVerseOrder ??
    (instructionAnalysis.instructions.length === 0
      ? (savedInstructionAnalysis?.suggestedVerseOrder ?? null)
      : null);
  const instructionReason =
    instructionAnalysis.suggestedOrderReason ??
    (instructionAnalysis.instructions.length === 0
      ? (savedInstructionAnalysis?.suggestedOrderReason ?? null)
      : null);
  const instructionCount = instructionAnalysis.instructions.length;
  const repeatInstructionCount = instructionAnalysis.instructions.filter(
    isRepeatCountInstruction,
  ).length;
  const showInstructionPanel =
    !instructionPanelDismissed && (instructionCount > 0 || Boolean(instructionSuggestion));

  useEffect(() => {
    setInstructionPanelDismissed(false);
  }, [selectedId, instructionCount, instructionSuggestion]);
  const baselineForm = selectedSong ? formFromSong(selectedSong) : EMPTY;
  const songChanges = changeList([
    { label: "Title", before: baselineForm.title, after: form.title },
    {
      label: "Alternative titles",
      before: baselineForm.alternateTitles,
      after: form.alternateTitles,
    },
    { label: "Author", before: baselineForm.author, after: form.author },
    { label: "Copyright", before: baselineForm.copyright, after: form.copyright },
    { label: "CCLI", before: baselineForm.ccli, after: form.ccli },
    { label: "Key", before: baselineForm.key, after: form.key },
    { label: "Verse order", before: baselineForm.verseOrder, after: form.verseOrder },
    { label: "Lyrics", before: baselineForm.lyrics, after: form.lyrics },
    {
      label: "Lyrics format",
      before: baselineForm.lyricsMarkdown ? "Markdown" : "Plain text",
      after: form.lyricsMarkdown ? "Markdown" : "Plain text",
    },
    {
      label: "SongSelect info",
      before: baselineForm.songSelectInfo,
      after: form.songSelectInfo,
    },
    {
      label: "External links",
      before: baselineForm.externalLinks.map((link) => link.url).join(", "),
      after: form.externalLinks.map((link) => link.url).join(", "),
    },
    {
      label: "Backing track",
      before: `${baselineForm.backingTrackEnabled ? "On" : "Off"} · ${
        baselineForm.backingTrackPath || "none"
      }`,
      after: `${form.backingTrackEnabled ? "On" : "Off"} · ${
        form.backingTrackPath || "none"
      }`,
    },
    {
      label: "Backing track clip",
      before: `${baselineForm.backingTrackStartSeconds || "0"}–${
        baselineForm.backingTrackEndSeconds || "end"
      }`,
      after: `${form.backingTrackStartSeconds || "0"}–${
        form.backingTrackEndSeconds || "end"
      }`,
    },
    {
      label: "Backing video display",
      before: baselineForm.backingTrackVideoMode,
      after: form.backingTrackVideoMode,
    },
    { label: "Simplify page IDs", before: false, after: simplifyPageIds },
  ]);
  const duplicateFiles = (scan?.files ?? []).filter((file) => file.duplicate);
  const openlpVisible = useMemo(
    () =>
      (openlpScan?.songs ?? []).filter(
        (song) => showOpenlpUnchanged || song.status !== "unchanged",
      ),
    [openlpScan, showOpenlpUnchanged],
  );
  const visibleSongIds = filtered.map((song) => song.id);
  const allVisibleSelected =
    visibleSongIds.length > 0 && visibleSongIds.every((id) => selectedSongIds.has(id));

  function toggleSongSelection(id: string) {
    setSelectedSongIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAllVisible() {
    setSelectedSongIds((current) => {
      const next = new Set(current);
      if (allVisibleSelected) {
        for (const id of visibleSongIds) next.delete(id);
      } else {
        for (const id of visibleSongIds) next.add(id);
      }
      return next;
    });
  }

  function cancelSelection() {
    setSelectMode(false);
    setSelectedSongIds(new Set());
  }

  async function archiveSelectedSongs() {
    if (!selectedSongIds.size) return;
    const ids = [...selectedSongIds];
    if (
      !confirm(
        `Archive ${ids.length} song${ids.length === 1 ? "" : "s"}? They can be restored from Archives.`,
      )
    ) {
      return;
    }
    setBulkArchiving(true);
    try {
      const result = await api.archiveSongs(ids);
      if (selectedId && selectedSongIds.has(selectedId)) newSong();
      setSelectMode(false);
      setSelectedSongIds(new Set());
      await load();
      notify(
        `${result.archived} song${result.archived === 1 ? "" : "s"} archived`,
      );
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not archive songs", "error");
    } finally {
      setBulkArchiving(false);
    }
  }

  async function deleteSelectedSongs() {
    if (!selectedSongIds.size) return;
    const ids = [...selectedSongIds];
    if (
      !confirm(
        `Delete ${ids.length} song${ids.length === 1 ? "" : "s"} from the shared song library? Set-list links to these songs will be cleared.`,
      )
    ) {
      return;
    }
    setBulkDeleting(true);
    try {
      const result = await api.deleteSongs(ids);
      if (selectedId && selectedSongIds.has(selectedId)) newSong();
      setSelectMode(false);
      setSelectedSongIds(new Set());
      await load();
      notify(
        `${result.deleted} song${result.deleted === 1 ? "" : "s"} deleted`,
      );
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not delete songs", "error");
    } finally {
      setBulkDeleting(false);
    }
  }

  function updateImportDecision(
    path: string,
    patch: Partial<{ action: "skip" | "replace" | "duplicate"; title: string; alternateTitles: string }>,
  ) {
    setImportDecisions((current) => ({
      ...current,
      [path]: {
        action: current[path]?.action ?? "skip",
        title: current[path]?.title ?? "",
        alternateTitles: current[path]?.alternateTitles ?? "",
        ...patch,
      },
    }));
  }

  function skipAllDuplicates() {
    setImportDecisions(
      Object.fromEntries(
        duplicateFiles.map((file) => [
          file.path,
          {
            action: "skip" as const,
            title: file.title,
            alternateTitles: file.alternateTitles ?? "",
          },
        ]),
      ),
    );
    notify("All duplicate files set to skip");
  }

  async function addToSetlist(confirmUnapproved = false) {
    if (!selectedId || !targetSetlist) return;
    setAddingToSetlist(true);
    try {
      await api.addItem(targetSetlist, {
        kind: "song",
        songId: selectedId,
        ...(confirmUnapproved ? { confirmUnapprovedSong: true } : {}),
      });
      const target = setlists.find((setlist) => setlist.id === targetSetlist);
      notify(
        target
          ? `Added “${selectedSong?.title ?? form.title}” to “${target.name}”`
          : "Song added to the current set list",
      );
      setSetlists((current) =>
        current.map((setlist) =>
          setlist.id === targetSetlist
            ? { ...setlist, itemCount: setlist.itemCount + 1 }
            : setlist,
        ),
      );
    } catch (error) {
      const action = songApprovalPrompt(error);
      if (action === "retry") {
        setAddingToSetlist(false);
        return addToSetlist(true);
      }
      if (action === "cancelled") return;
      notify(error instanceof ApiError ? error.message : "Could not add song to set list", "error");
    } finally {
      setAddingToSetlist(false);
    }
  }

  async function showInLive() {
    if (!selectedId) return;
    setShowingLive(true);
    try {
      await onQuickSong(selectedId);
    } finally {
      setShowingLive(false);
    }
  }

  async function appendInLive() {
    if (!selectedId) return;
    setAppendingLive(true);
    try {
      await onAppendSong(selectedId);
    } finally {
      setAppendingLive(false);
    }
  }

  async function addVerseOrder() {
    if (!selectedId || !newOrderName.trim() || !newOrderText.trim()) return;
    try {
      await api.createVerseOrder(selectedId, {
        name: newOrderName.trim(),
        order: formatVerseOrder(parseVerseOrder(newOrderText)) ?? "",
      });
      setNewOrderName("");
      setNewOrderText("");
      await load();
      notify("Verse order saved");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not save verse order", "error");
    }
  }

  async function removeVerseOrder(id: string) {
    if (!selectedId || !confirm("Delete this saved verse order?")) return;
    try {
      await api.deleteVerseOrder(selectedId, id);
      await load();
      notify("Verse order removed");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not remove verse order", "error");
    }
  }

  function select(song: Song) {
    setSelectedId(song.id);
    setChordProOpen(false);
    setNewOrderName("");
    setNewOrderText("");
    setSimplifyPageIds(false);
    setForm(formFromSong(song));
  }

  function newSong() {
    setSelectedId(null);
    setChordProOpen(false);
    setNewOrderName("");
    setNewOrderText("");
    setSimplifyPageIds(false);
    setForm({ ...EMPTY });
  }

  async function restoreVersion(versionId: string) {
    if (!selectedId) return;
    const version = versions.find((entry) => entry.id === versionId);
    if (
      !version ||
      !confirm(
        `Restore version ${version.versionNo} (${new Date(version.createdAt).toLocaleString()})? ` +
          "This creates a new version with the restored content.",
      )
    ) {
      return;
    }
    setRestoringVersionId(versionId);
    try {
      const result = await api.restoreSongVersion(selectedId, versionId);
      await load();
      setForm(formFromSong(result.song));
      notify(`Restored version ${version.versionNo}`);
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not restore song version",
        "error",
      );
    } finally {
      setRestoringVersionId(null);
    }
  }

  async function save() {
    if (!form.title.trim()) return;
    setSaving(true);
    try {
      const pageIds = simplifyPageIds
        ? simplifySongPageIds(form.lyrics, form.verseOrder, pageIdShortcuts)
        : {
            lyrics: form.lyrics,
            verseOrder: formatVerseOrder(parseVerseOrder(form.verseOrder)),
          };
      const payload = {
        title: form.title.trim(),
        alternateTitles: form.alternateTitles.trim() || null,
        author: form.author.trim() || null,
        copyright: form.copyright.trim() || null,
        ccli: form.ccli.trim() || null,
        key: form.key.trim() || null,
        verseOrder: pageIds.verseOrder,
        lyricsMarkdown: form.lyricsMarkdown,
        lyrics: pageIds.lyrics,
        songSelectInfo: form.songSelectInfo.trim() || null,
        externalLinks: form.externalLinks
          .map((link) => ({
            url: link.url.trim(),
            label: link.label?.trim() || null,
            provider: link.provider?.trim() || null,
          }))
          .filter((link) => link.url),
        backingTrackPath: form.backingTrackPath.trim() || null,
        backingTrackEnabled: form.backingTrackEnabled,
        backingTrackVideoMode: form.backingTrackVideoMode,
        backingTrackStartSeconds: optionalBackingSeconds(form.backingTrackStartSeconds),
        backingTrackEndSeconds: optionalBackingSeconds(form.backingTrackEndSeconds),
      };
      const result = selectedId
        ? await api.updateSong(selectedId, payload)
        : await api.createSong(payload);
      await load();
      setSelectedId(result.song.id);
      setForm(formFromSong(result.song));
      setSimplifyPageIds(false);
      notify(selectedId ? "Song saved" : "Song created");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not save song", "error");
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    setHistoryOpen(false);
    setHistory(null);
  }, [selectedId]);

  useEffect(() => {
    api
      .openLpRemote()
      .then((result) => {
        setOpenlpRemoteUrl(result.url);
        setOpenlpIgnoreChurchCcli(result.ignoreChurchCcli);
      })
      .catch(() => undefined);
  }, []);

  async function toggleSetlistHistory() {
    if (!selectedId) return;
    if (historyOpen) {
      setHistoryOpen(false);
      return;
    }
    setHistoryOpen(true);
    if (history) return;
    setHistoryLoading(true);
    try {
      const result = await api.songHistory(selectedId);
      setHistory(result.history);
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not load set-list history",
        "error",
      );
    } finally {
      setHistoryLoading(false);
    }
  }

  async function toggleApproval(approved: boolean) {
    if (!selectedSong || !canApproveSongs) return;
    setApprovalSaving(true);
    try {
      const result = await api.setSongApproval(selectedSong.id, approved);
      const nextSongs = await load();
      const updated = nextSongs.find((song) => song.id === result.song.id);
      if (updated) {
        setSelectedId(updated.id);
        setForm(formFromSong(updated));
      }
      notify(
        result.song.approvedBy
          ? `Song approved by ${result.song.approvedBy}`
          : "Song approval cleared",
      );
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not update approval", "error");
    } finally {
      setApprovalSaving(false);
    }
  }

  async function remove() {
    if (!selectedId) return;
    setSaving(true);
    try {
      await api.deleteSong(selectedId);
      setDeleteDialogOpen(false);
      newSong();
      await load();
      notify("Song deleted");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not delete song", "error");
    } finally {
      setSaving(false);
    }
  }

  async function archiveSong() {
    if (!selectedId || !selectedSong) return;
    setSaving(true);
    try {
      await api.archiveSong(selectedId);
      setDeleteDialogOpen(false);
      newSong();
      await load();
      notify("Song archived");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not archive song", "error");
    } finally {
      setSaving(false);
    }
  }

  async function uploadAsset() {
    if (!selectedId || !assetFile) return;
    setUploadingAsset(true);
    try {
      const result = await api.uploadAsset(selectedId, assetFile, {
        kind: assetKind,
        title: assetTitle.trim() || undefined,
        key: assetKey.trim() || form.key || undefined,
      });
      setAssets((current) => [...current, result.asset]);
      setAssetFile(null);
      setAssetTitle("");
      notify("Asset uploaded");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not upload asset", "error");
    } finally {
      setUploadingAsset(false);
    }
  }

  async function removeAsset(asset: SongAsset) {
    if (!confirm(`Remove “${asset.title}”?`)) return;
    try {
      await api.deleteAsset(asset.id);
      setAssets((current) => current.filter((candidate) => candidate.id !== asset.id));
      notify("Asset removed");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not remove asset", "error");
    }
  }

  async function scanFolder() {
    setScanning(true);
    setImportReport(null);
    try {
      const result = await api.scanImports();
      setScan(result);
      setImportDecisions(
        Object.fromEntries(
          result.files
            .filter((file) => file.duplicate)
            .map((file) => [
              file.path,
              {
                action: "skip" as const,
                title: file.title,
                alternateTitles: file.alternateTitles ?? "",
              },
            ]),
        ),
      );
      const duplicates = result.files.filter((file) => file.duplicate).length;
      notify(
        `Found ${result.files.length} importable files${duplicates ? ` · ${duplicates} duplicate${duplicates === 1 ? "" : "s"} to review` : ""}`,
      );
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not scan songs folder", "error");
    } finally {
      setScanning(false);
    }
  }

  async function persistOpenLpIgnoreSetting() {
    await api.saveOpenLpRemote({
      url: openlpRemoteUrl,
      ignoreChurchCcli: openlpIgnoreChurchCcli.trim() || null,
    });
  }

  async function downloadOpenLpDatabase() {
    setOpenlpScanning(true);
    setOpenlpScan(null);
    setOpenlpSelected(new Set());
    try {
      await persistOpenLpIgnoreSetting();
      const result = await api.downloadOpenLpDatabase();
      setOpenlpScan(result);
      setOpenlpSelected(
        new Set(
          result.songs
            .filter((song) => song.status !== "unchanged")
            .map((song) => song.sourceRef),
        ),
      );
      notify(
        `Downloaded OpenLP database: ${result.newCount} new, ${result.changedCount} changed, ${result.unchangedCount} unchanged`,
      );
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not download OpenLP database",
        "error",
      );
    } finally {
      setOpenlpScanning(false);
    }
  }

  async function scanOpenLpDatabase() {
    if (!openlpFile) return;
    setOpenlpScanning(true);
    setOpenlpScan(null);
    setOpenlpSelected(new Set());
    try {
      await persistOpenLpIgnoreSetting();
      const result = await api.previewOpenLpDatabase(openlpFile);
      setOpenlpScan(result);
      setOpenlpSelected(
        new Set(
          result.songs
            .filter((song) => song.status !== "unchanged")
            .map((song) => song.sourceRef),
        ),
      );
      notify(
        `OpenLP database: ${result.newCount} new, ${result.changedCount} changed, ${result.unchangedCount} unchanged`,
      );
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not scan OpenLP database", "error");
    } finally {
      setOpenlpScanning(false);
    }
  }

  function selectOpenLpSongs(status: "new" | "changed" | "all") {
    if (!openlpScan) return;
    setOpenlpSelected(
      new Set(
        openlpScan.songs
          .filter(
            (song) =>
              song.status !== "unchanged" &&
              (status === "all" || song.status === status),
          )
          .map((song) => song.sourceRef),
      ),
    );
  }

  async function applyOpenLpImport() {
    if (!openlpScan || !openlpSelected.size) return;
    setOpenlpApplying(true);
    try {
      await persistOpenLpIgnoreSetting();
      const result = await api.applyOpenLpDatabase(
        openlpScan.scanId,
        [...openlpSelected],
        openlpApprovedBy,
      );
      await load();
      setOpenlpScan(null);
      setOpenlpFile(null);
      setOpenlpSelected(new Set());
      const conflicts = result.conflicts?.length ?? 0;
      notify(
        `OpenLP import: ${result.imported} new, ${result.updated} updated, ${result.skipped} skipped${conflicts ? `, ${conflicts} merge conflicts kept local` : ""}`,
      );
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "OpenLP import failed", "error");
    } finally {
      setOpenlpApplying(false);
    }
  }

  async function importAll() {
    setImporting(true);
    try {
      const decisions: SongImportDecision[] = (scan?.files ?? [])
        .filter((file) => file.duplicate)
        .map((file) => {
          const decision = importDecisions[file.path] ?? {
            action: "skip" as const,
            title: file.title,
            alternateTitles: file.alternateTitles ?? "",
          };
          return decision.action === "duplicate"
            ? {
                path: file.path,
                action: decision.action,
                title: decision.title.trim() || file.title,
                alternateTitles: decision.alternateTitles.trim() || null,
              }
            : { path: file.path, action: decision.action };
        });
      const result = await api.applyImports(decisions, simplifyImportPageIds);
      setImportReport(result);
      await load();
      notify(
        `Imported ${result.imported}, replaced ${result.replaced}, duplicated ${result.duplicated}, skipped ${result.skipped.length}`,
      );
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Import failed", "error");
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="songs-page">
      <div className="two-column songs-layout">
        <aside className="panel list-panel">
        <div className="panel-heading">
          <h2>Songs</h2>
          <button
            className="button primary small"
            onClick={newSong}
            disabled={!canWrite}
            title={
              canWrite
                ? "Start a new song in the editor"
                : "Read-only access to songs"
            }
          >
            New
          </button>
        </div>
        <input
          className="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search songs…"
        />
        <div className="song-search-controls">
          <label>
            Search in
            <select
              value={searchFieldMode}
              onChange={(event) =>
                setSearchFieldMode(event.target.value as SongSearchFieldMode)
              }
              title="Choose which song metadata fields to search"
            >
              <option value="title">Titles only</option>
              <option value="title-alt">Titles and alternative titles</option>
              <option value="title-alt-author">Titles, alt titles and author</option>
              <option value="title-alt-ccli">Titles, alt titles and CCLI</option>
              <option value="all">All metadata</option>
            </select>
          </label>
          <button
            type="button"
            className={`button small ${searchBody ? "primary" : "ghost"}`}
            aria-pressed={searchBody}
            onClick={() => setSearchBody((current) => !current)}
            title="Include lyrics in the search"
          >
            {searchBody ? "− Lyrics" : "+ Lyrics"}
          </button>
        </div>
        {canWrite && <div className="song-list-actions">
          {!selectMode ? (
            <button
              className="button ghost small"
              onClick={() => setSelectMode(true)}
              disabled={!songs.length}
              title="Select multiple songs to archive or delete"
            >
              Select
            </button>
          ) : (
            <>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  disabled={!visibleSongIds.length}
                  onChange={toggleSelectAllVisible}
                />
                Select all shown
              </label>
              <span className="muted">
                {selectedSongIds.size} selected
              </span>
              <button
                className="button small"
                onClick={() => void archiveSelectedSongs()}
                disabled={!selectedSongIds.size || bulkDeleting || bulkArchiving}
                title="Archive all selected songs; restore them later from Archives"
              >
                {bulkArchiving ? "Archiving…" : "Archive selected"}
              </button>
              <button
                className="button small danger"
                onClick={deleteSelectedSongs}
                disabled={!selectedSongIds.size || bulkDeleting || bulkArchiving}
                title="Delete all selected songs from the shared library"
              >
                {bulkDeleting ? "Deleting…" : "Delete selected"}
              </button>
              <button className="button ghost small" onClick={cancelSelection}>
                Cancel
              </button>
            </>
          )}
        </div>}
        <div className="song-list" data-key-list>
          {filtered.map((song) => {
            const backingTrackType = songBackingTrackType(song);
            const backingTrackTitle = backingTrackType
              ? `${backingTrackType === "audio" ? "Audio" : "Video"} backing track${
                  song.backingTrackEnabled ? " enabled" : " configured (disabled)"
                }`
              : "";
            const backingBadge = backingTrackType ? (
              <span
                className={`backing-badge ${backingTrackType} ${
                  song.backingTrackEnabled ? "" : "disabled"
                }`.trim()}
                title={backingTrackTitle}
              >
                {backingTrackType}
              </span>
            ) : null;
            return selectMode ? (
              <label
                key={song.id}
                data-key-list-item
                className={`song-row song-select-row ${
                  selectedSongIds.has(song.id) ? "selected" : ""
                } ${song.id === selectedId ? "current" : ""}`}
                title={`Select “${song.title}” for mass deletion`}
              >
                <input
                  type="checkbox"
                  checked={selectedSongIds.has(song.id)}
                  onChange={() => toggleSongSelection(song.id)}
                  aria-label={`Select ${song.title}`}
                />
                <span className="song-row-content">
                  <strong>{song.title}</strong>
                  <span>
                    {song.author || "Unknown author"}
                    {song.key ? ` · ${song.key}` : ""}
                    {backingBadge}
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
                </span>
              </label>
            ) : (
              <button
                key={song.id}
                data-key-list-item
                className={`song-row ${song.id === selectedId ? "current" : ""}`}
                onClick={() => select(song)}
                title={`Edit “${song.title}”`}
              >
                <strong>{song.title}</strong>
                <span>
                  {song.author || "Unknown author"}
                  {song.key ? ` · ${song.key}` : ""}
                  {backingBadge}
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
            );
          })}
          {!filtered.length && <p className="muted">No songs found.</p>}
        </div>
      </aside>

      <div className="songs-editor-column">
        {selectedSong && (
          <section className="panel song-approval-bar">
            <div>
              <strong>Song approval</strong>
              <span className="muted">
                {selectedSong.approvedBy
                  ? `Approved by ${selectedSong.approvedBy}${
                      selectedSong.approvedAt
                        ? ` · ${compactDateTime(selectedSong.approvedAt)}`
                        : ""
                    }`
                  : "Not approved"}
              </span>
            </div>
            <label
              className="checkbox"
              title={
                canApproveSongs
                  ? "Tick to record your username as the song approver"
                  : "You do not have permission to approve songs"
              }
            >
              <input
                type="checkbox"
                checked={Boolean(selectedSong.approvedBy)}
                disabled={!canApproveSongs || approvalSaving}
                onChange={(event) => void toggleApproval(event.target.checked)}
              />
              Approved
            </label>
          </section>
        )}

      <ReadOnlyFieldset className="panel editor-panel">
        <div className="panel-heading">
          <h2>{selectedId ? "Edit song" : "New song"}</h2>
          <div className="button-row">
            <button
              className="button ghost"
              onClick={() => void previewFullscreen()}
              disabled={previewingFullscreen || !form.lyrics.trim()}
              title="Preview the current lyrics as they will appear on the fullscreen output"
            >
              {previewingFullscreen ? "Rendering…" : "Preview as fullscreen output"}
            </button>
            {selectedId && songSelectEnabled && siteProvider && selectedSong && (
              <button
                className="button ghost"
                onClick={() => void updateFromSite(selectedSong)}
                disabled={siteUpdatingId !== null}
                title={`Update from ${siteProvider.label} — check for missing files or changes`}
              >
                {siteUpdatingId === selectedSong.id ? "Checking…" : "Update from SongSelect"}
              </button>
            )}


            <SaveButton
              label="Save song"
              savingLabel="Saving…"
              onClick={save}
              changes={songChanges}
              disabled={!form.title.trim()}
              disabledTitle="Enter a song title first"
              saving={saving}
              title="Save this song to the shared song library"
            />
          </div>
        </div>

        <div className="meta-grid song-meta-grid">
          <label className="meta-title">
            Title
            <input value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} />
          </label>
          <label className="meta-alt">
            Alternative titles
            <input
              value={form.alternateTitles}
              onChange={(event) => setForm({ ...form, alternateTitles: event.target.value })}
              placeholder="Other names, separated by commas or new lines"
            />
          </label>
          <label className="meta-ccli">
            CCLI
            <input value={form.ccli} onChange={(event) => setForm({ ...form, ccli: event.target.value })} />
          </label>
          <label className="meta-author">
            Author
            <input value={form.author} onChange={(event) => setForm({ ...form, author: event.target.value })} />
          </label>
          <label className="meta-copyright">
            Copyright
            <input
              value={form.copyright}
              onChange={(event) => setForm({ ...form, copyright: event.target.value })}
            />
          </label>
          <label className="meta-key">
            Key
            <input
              value={form.key}
              onChange={(event) => setForm({ ...form, key: event.target.value })}
              placeholder="G"
            />
          </label>
          <label className="meta-source">
            Source
            <input
              value={selectedSong?.source ?? "manual"}
              readOnly
              title={selectedSong?.sourceRef ?? undefined}
            />
          </label>
          <label className="meta-date">
            Last modified
            <input
              value={selectedSong ? compactDate(selectedSong.updatedAt) : "Not saved yet"}
              readOnly
              title={selectedSong ? `Last saved ${compactDateTime(selectedSong.updatedAt)}` : "Not saved yet"}
            />
          </label>
          <label className="meta-date">
            First created
            <input
              value={selectedSong ? compactDate(selectedSong.createdAt) : "Not saved yet"}
              readOnly
              title={selectedSong ? `Created ${compactDateTime(selectedSong.createdAt)}` : "Not saved yet"}
            />
          </label>
          <label className="meta-approved-by">
            Approved by
            <input
              value={selectedSong?.approvedBy ?? "Not approved"}
              readOnly
              title={
                selectedSong?.approvedAt
                  ? `Approved ${compactDateTime(selectedSong.approvedAt)}`
                  : "This song has not been approved"
              }
            />
          </label>

        </div>

        <div className="lyrics-field" ref={lyricsRef}>
          <span className="field-label">Lyrics and chords</span>
          {selectedSong && (
            <div className="song-editor-tools">
              <button
                type="button"
                className="button ghost small"
                onClick={() => void fixPageNames(selectedSong)}
                disabled={fixingPageNameId !== null}
                title="Fix page names using the current page-ID shortcuts"
              >
                {fixingPageNameId === selectedSong.id ? "Fixing…" : "Fix page names"}
              </button>
              <button
                type="button"
                className="button ghost small"
                onClick={() => void fixLowercaseChords(selectedSong)}
                disabled={fixingLowercaseChordsId !== null}
                title="Fix lowercase chord roots such as [c] or [am] in this song"
              >
                {fixingLowercaseChordsId === selectedSong.id ? "Fixing…" : "Fix lowercase chords"}
              </button>
              <button
                type="button"
                className="button ghost small"
                onClick={() => setChordProOpen(true)}
                title="Compare a downloaded ChordPro file with this song before applying it"
              >
                Update from ChordPro
              </button>
            </div>
          )}
          <PageContentEditor
            key={`lyrics-${selectedId ?? "new"}-${lyricsRevision}`}
            value={form.lyrics}
            onChange={(lyrics) => setForm({ ...form, lyrics })}
            rows={12}
            placeholder={`[Verse 1]\nA[C]mazing grace, how [G]sweet the sound\nThat saved a [D]wretch like [A]me\n\n[Chorus]\n…`}
          />
        </div>
        <p className="hint">
          Put chords in square brackets before the syllable: <code>a[C]mazing</code>. Blank lines separate
          sections. A line like <code>[Verse 1]</code> becomes a section label. If Markdown styling is
          enabled, tags are applied on lower-third/centered two-thirds but ignored on stage/chords.
        </p>

        <label className="checkbox markdown-field">
          <input
            type="checkbox"
            checked={form.lyricsMarkdown}
            onChange={(event) => setForm({ ...form, lyricsMarkdown: event.target.checked })}
          />
          <span>
            Enable inline Markdown styling in song lyrics
            <small>
              Supports <code>**bold**</code>, <code>*italic*</code>, <code>~~strike~~</code> and{" "}
              <code>==highlight==</code> on lower-third/centered two-thirds. Stage and chords ignore the styling.
            </small>
          </span>
        </label>

        <label className="checkbox markdown-field">
          <input
            type="checkbox"
            checked={simplifyPageIds}
            onChange={(event) => setSimplifyPageIds(event.target.checked)}
          />
          <span>
            Simplify page IDs when saving
            <small>
              Uses the mappings in Settings → Song page IDs; section labels become compact,
              space-free IDs and collisions are made unique within this song.
            </small>
          </span>
        </label>

        {showInstructionPanel && (
          <section className="song-instructions-panel">
            <div className="panel-heading">
              <div>
                <h3>{instructionCount > 0 ? "Song instructions found" : "Suggested verse order"}</h3>
                <p className="muted">
                  {instructionCount > 0
                    ? repeatInstructionCount > 0
                      ? "These parenthetical directions came from the imported lyrics. Simple repeats such as (repeat) or (x2) can be kept as italic notes instead of removed."
                      : "These parenthetical directions came from the imported lyrics and control the song order."
                    : "Instructions have been removed from the editor. This order was suggested by the saved lyrics."}
                </p>
              </div>
              <button
                type="button"
                className="button ghost small"
                onClick={() => setInstructionPanelDismissed(true)}
                title="Hide these suggestions until the lyrics change"
              >
                Dismiss
              </button>
            </div>
            {instructionCount > 0 && (
              <ul className="song-instruction-list">
                {instructionAnalysis.instructions.map((instruction, index) => (
                  <li key={`${instruction.line}:${instruction.text}:${index}`}>
                    <code>{instruction.text}</code>
                    <span>
                      Line {instruction.line}
                      {instruction.section ? ` · section [${instruction.section}]` : ""}
                      {instruction.target ? ` → [${instruction.target}]` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {instructionSuggestion && (
              <div className="song-instruction-order">
                <div>
                  <strong>Suggested verse order</strong>
                  <code>{instructionSuggestion}</code>
                </div>
                {instructionReason && <p className="hint">{instructionReason}</p>}
              </div>
            )}
            <div className="button-row">
              {repeatInstructionCount > 0 && (
                <button
                  type="button"
                  className="button small"
                  onClick={keepRepeatInstructionsItalic}
                  title="Enable Markdown styling and show (repeat) or (x2) as italic notes instead of removing them"
                >
                  {form.lyricsMarkdown
                    ? "Italicize repeats"
                    : "Enable Markdown + italicize repeats"}
                </button>
              )}
              {instructionCount > 0 && (
                <button
                  type="button"
                  className="button ghost small"
                  onClick={removeInstructionsFromLyrics}
                  title="Remove these parenthetical directions from the lyrics"
                >
                  Remove instructions
                </button>
              )}
              {instructionSuggestion && (
                <button
                  type="button"
                  className="button primary small"
                  onClick={applyInstructionVerseOrder}
                  disabled={form.verseOrder.trim() === instructionSuggestion}
                  title="Put the suggested section order into the Verse order field"
                >
                  {form.verseOrder.trim() === instructionSuggestion
                    ? "Suggested order applied"
                    : "Use suggested verse order"}
                </button>
              )}
            </div>
            <p className="hint">Changes apply to the editor; choose Save song to keep them.</p>
          </section>
        )}

        <div className="verse-orders-panel verse-order-panel">
          <div className="panel-heading">
            <div>
              <h3>Verse order</h3>
              <p className="muted">
                Drag page names from the lyrics into the order, or choose a saved arrangement below.
              </p>
            </div>
          </div>
          <VerseOrderEditor
            value={form.verseOrder || null}
            lyrics={form.lyrics}
            onChange={(value) => setForm({ ...form, verseOrder: value ?? "" })}
            hint="Drag page names from the lyrics into the order. Use the bin to remove one and drag chips to reorder."
          />
          <div className="verse-orders-subpanel">
            <div className="panel-heading">
              <div>
                <h3>Saved verse orders</h3>
                <p className="muted">
                  Name alternative arrangements (for example “Short” or “Full”) and choose one when the
                  song is added to a set list.
                </p>
              </div>
            </div>
            {selectedId ? (
              <>
                <div className="verse-order-list">
                  {selectedSong?.verseOrders.map((entry) => (
                    <div key={entry.id} className="verse-order-row">
                      <strong>{entry.name}</strong>
                      <code>{entry.order}</code>
                      <button
                        className="button ghost small danger-text"
                        onClick={() => removeVerseOrder(entry.id)}
                        title={`Delete saved verse order “${entry.name}”`}
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                  {!selectedSong?.verseOrders.length && (
                    <p className="muted">No saved verse orders yet; the default above is used.</p>
                  )}
                </div>
                <div className="verse-order-add">
                  <input
                    value={newOrderName}
                    onChange={(event) => setNewOrderName(event.target.value)}
                    placeholder="Name, e.g. Short"
                  />
                  <button
                    className="button"
                    onClick={addVerseOrder}
                    disabled={!newOrderName.trim() || !newOrderText.trim()}
                    title="Save this named verse order on the song"
                  >
                    Add verse order
                  </button>
                </div>
                <VerseOrderEditor
                  compact
                  showTextInput={false}
                  label="New saved order"
                  value={newOrderText || null}
                  lyrics={form.lyrics}
                  onChange={(value) => setNewOrderText(value ?? "")}
                />
              </>
            ) : (
              <p className="muted">Save the song first, then add named verse orders.</p>
            )}
          </div>
        </div>

        {selectedId && (
          <div className="song-alternatives-panel">
            <div className="panel-heading">
              <div>
                <h3>Known alternatives</h3>
                <p className="muted">
                  Alternative versions may use different wording or a different tune while
                  sharing the same title or CCLI number. Known links appear first in the set-list
                  ALT chooser; lookalikes are only suggestions.
                </p>
              </div>
            </div>
            {alternativesLoading ? (
              <p className="muted">Checking alternatives…</p>
            ) : (
              <>
                <div className="song-alternative-group">
                  <h4>Designated alternatives</h4>
                  {knownAlternatives.length ? (
                    <div className="song-alternative-list">
                      {knownAlternatives.map((alternative) => (
                        <div key={alternative.id} className="song-alternative-row">
                          <div>
                            <strong>{alternative.title}</strong>
                            <span className="muted">
                              {alternative.author || "Unknown author"}
                              {alternative.ccli ? ` · CCLI ${alternative.ccli}` : ""}
                              {alternative.key ? ` · key ${alternative.key}` : ""}
                            </span>
                          </div>
                          <button
                            type="button"
                            className="button ghost small danger-text"
                            onClick={() => void unmarkSongAlternative(alternative)}
                            disabled={!canWrite}
                            title="Remove this known-alternative link"
                          >
                            Remove link
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="muted">No designated alternatives yet.</p>
                  )}
                </div>
                <div className="song-alternative-group">
                  <h4>Possible lookalikes</h4>
                  {possibleAlternatives.length ? (
                    <div className="song-alternative-list">
                      {possibleAlternatives.slice(0, 8).map((alternative) => (
                        <div key={alternative.id} className="song-alternative-row">
                          <div>
                            <strong>{alternative.title}</strong>
                            <span className="muted">
                              {alternative.author || "Unknown author"}
                              {alternative.ccli ? ` · CCLI ${alternative.ccli}` : ""}
                              {alternative.reasons.length
                                ? ` · ${alternative.reasons.join(" · ")}`
                                : ""}
                            </span>
                          </div>
                          <button
                            type="button"
                            className="button ghost small"
                            onClick={() => void markSongAlternative(alternative)}
                            disabled={!canWrite}
                            title="Mark this song as a known valid alternative"
                          >
                            Mark as known
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="muted">No other similar songs were found.</p>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {selectedId && (
          <div className="song-versions-panel">
            <div className="panel-heading">
              <div>
                <h3>Version history</h3>
                <p className="muted">
                  Every saved content change is kept as an immutable version. Restoring a version
                  creates a new head version; nothing is overwritten.
                </p>
              </div>
            </div>
            {versionsLoading ? (
              <p className="muted">Loading versions…</p>
            ) : versions.length ? (
              <div className="song-version-list">
                {[...versions]
                  .sort((a, b) => b.versionNo - a.versionNo)
                  .map((version) => {
                    const head = version.id === selectedSong?.headVersionId;
                    return (
                      <div key={version.id} className="song-version-row">
                        <div>
                          <strong>
                            v{version.versionNo} · {version.title}
                          </strong>
                          <span className="muted">
                            {new Date(version.createdAt).toLocaleString()}
                            {version.createdBy ? ` · ${version.createdBy}` : ""}
                            {head ? " · current" : ""}
                          </span>
                        </div>
                        {!head && (
                          <button
                            type="button"
                            className="button ghost small"
                            onClick={() => void restoreVersion(version.id)}
                            disabled={restoringVersionId !== null || !canWrite}
                            title={`Restore version ${version.versionNo}`}
                          >
                            {restoringVersionId === version.id ? "Restoring…" : "Restore"}
                          </button>
                        )}
                      </div>
                    );
                  })}
              </div>
            ) : (
              <p className="muted">No versions yet.</p>
            )}
          </div>
        )}

        <div className="assets-panel">
          <div className="panel-heading">
            <h3>Files for musicians</h3>
            <span className="muted">{assets.length} attached</span>
          </div>
          {selectedId ? (
            <>
              <div className="asset-upload">
                <input
                  type="file"
                  accept=".pdf,.txt,.png,.jpg,.jpeg,.webp,.cho,.crd,.chordpro"
                  onChange={(event) => setAssetFile(event.target.files?.[0] ?? null)}
                  title="Choose a file for musicians"
                />
                <select
                  value={assetKind}
                  onChange={(event) => setAssetKind(event.target.value)}
                  title="Musician file type"
                >
                  <option value="score_pdf">Score PDF</option>
                  <option value="guitar_tab">Guitar tab</option>
                  <option value="chordpro">ChordPro file</option>
                  <option value="lyrics">Lyrics file</option>
                  <option value="image">Image</option>
                </select>
                <input
                  value={assetKey}
                  onChange={(event) => setAssetKey(event.target.value)}
                  placeholder={form.key || "Key"}
                />
                <input
                  value={assetTitle}
                  onChange={(event) => setAssetTitle(event.target.value)}
                  placeholder="Title (optional)"
                />
                <button
                  className="button primary"
                  onClick={uploadAsset}
                  disabled={!assetFile || uploadingAsset}
                  title={
                    assetFile
                      ? "Upload this score, tab or lyrics file to the song"
                      : "Choose a file before uploading"
                  }
                >
                  {uploadingAsset ? "Uploading…" : "Upload"}
                </button>
              </div>
              <div className="asset-list">
                {assets.map((asset) => (
                  <div key={asset.id} className="asset-row">
                    <span className={`badge ${asset.kind}`}>{asset.kind.replace("_", " ")}</span>
                    <div>
                      <strong>{asset.title}</strong>
                      <span className="muted">
                        {asset.key ? `${asset.key} · ` : ""}
                        {(asset.bytes / 1024).toFixed(0)} KB
                      </span>
                    </div>
                    <div className="button-row">
                      <a
                        className="button ghost small"
                        href={`/api/assets/${asset.id}/file`}
                        target="_blank"
                        rel="noreferrer"
                        title={`Open “${asset.title}” in a new tab`}
                      >
                        Open
                      </a>
                      <button
                        className="button ghost small danger-text"
                        onClick={() => removeAsset(asset)}
                        title={`Remove “${asset.title}” from this song`}
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                ))}
                {!assets.length && <p className="muted">No score or tab files yet.</p>}
              </div>
            </>
          ) : (
            <p className="muted">Save the song first, then attach PDF scores or tabs.</p>
          )}
        </div>

        <SongExternalLinksEditor
          value={form.externalLinks}
          onChange={(externalLinks) => setForm({ ...form, externalLinks })}
          songTitle={form.title}
          songAuthor={form.author}
        />

        <div className="song-backing-track">
          <div className="setlist-item-external-heading">
            <div>
              <strong>Backing track</strong>
              <p className="hint">
                Saved permanently with this song and inherited by song items in set lists unless
                overridden for a service.
              </p>
            </div>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={form.backingTrackEnabled}
                onChange={(event) =>
                  setForm({ ...form, backingTrackEnabled: event.target.checked })
                }
              />
              Default to use the backing track in setlists
            </label>
          </div>
          <div className="backing-track-fields">
            <label className="grow">
              Media file
              <SearchableSelect
                value={form.backingTrackPath}
                onChange={(backingTrackPath) => setForm({ ...form, backingTrackPath })}
                options={videos
                  .filter((video) => video.playable !== false)
                  .map((video) => ({
                    value: video.path,
                    label: `${video.path}${isAudioMediaPath(video.path) ? " · audio" : ""}`,
                    searchText: video.path,
                  }))}
                placeholder="Choose audio or video…"
                searchPlaceholder="Search audio & video…"
                title="Backing track media"
              />
            </label>
            <label>
              Import media
              <input
                type="file"
                accept="audio/*,video/mp4,video/webm,video/ogg,video/quicktime"
                aria-busy={uploadingBackingMedia}
                onChange={async (event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (!file) return;
                  setUploadingBackingMedia(true);
                  try {
                    const uploaded = await api.uploadVideo(file, "songs", {
                      extractAudio: extractBackingAudio,
                    });
                    setVideos((current) =>
                      [...current, uploaded.video].sort((a, b) =>
                        a.path.localeCompare(b.path),
                      ),
                    );
                    setForm((current) => ({
                      ...current,
                      backingTrackPath: uploaded.video.path,
                      backingTrackEnabled: true,
                    }));
                    notify(
                      extractBackingAudio && !isAudioMediaPath(file.name)
                        ? `Extracted backing audio “${uploaded.video.name}”`
                        : `Imported backing media “${uploaded.video.name}”`,
                    );
                  } catch (error) {
                    notify(
                      error instanceof ApiError
                        ? error.message
                        : "Could not import backing media",
                      "error",
                    );
                  } finally {
                    setUploadingBackingMedia(false);
                  }
                }}
              />
            </label>
            <label
              className="checkbox backing-track-extract"
              title="Keep only an M4A audio track extracted from the uploaded video; the original video is discarded"
            >
              <input
                type="checkbox"
                checked={extractBackingAudio}
                onChange={(event) => setExtractBackingAudio(event.target.checked)}
              />
              Extract audio only (M4A)
            </label>
            {ytDlpAvailable && (
              <div className="backing-track-youtube">
                <label className="grow">
                  Pull from YouTube
                  <input
                    value={backingYoutubeUrl}
                    onChange={(event) => setBackingYoutubeUrl(event.target.value)}
                    placeholder="https://www.youtube.com/watch?v=…"
                    disabled={backingYoutubeBusy}
                  />
                </label>
                <button
                  type="button"
                  className="button small"
                  disabled={!backingYoutubeUrl.trim() || backingYoutubeBusy}
                  title="Download media from YouTube into the song's backing track"
                  onClick={async () => {
                    const url = backingYoutubeUrl.trim();
                    if (!url) return;
                    setBackingYoutubeBusy(true);
                    try {
                      const result = await api.youtubeVideo(url, "songs", {
                        extractAudio: extractBackingAudio,
                      });
                      setVideos((current) =>
                        [...current, result.video].sort((a, b) =>
                          a.path.localeCompare(b.path),
                        ),
                      );
                      setForm((current) => ({
                        ...current,
                        backingTrackPath: result.video.path,
                        backingTrackEnabled: true,
                      }));
                      setBackingYoutubeUrl("");
                      notify(
                        extractBackingAudio && !isAudioMediaPath(result.video.name)
                          ? `Extracted backing audio from YouTube “${result.video.name}”`
                          : `Imported YouTube media “${result.video.name}”`,
                      );
                    } catch (error) {
                      notify(
                        error instanceof ApiError
                          ? error.message
                          : "Could not pull from YouTube",
                        "error",
                      );
                    } finally {
                      setBackingYoutubeBusy(false);
                    }
                  }}
                >
                  {backingYoutubeBusy ? "Pulling…" : "Pull"}
                </button>
              </div>
            )}
            <label>
              Clip start (seconds)
              <input
                type="number"
                min={0}
                step={0.1}
                value={form.backingTrackStartSeconds}
                onChange={(event) =>
                  setForm({ ...form, backingTrackStartSeconds: event.target.value })
                }
                placeholder="Beginning"
                title="Leave blank to start at the beginning of the media"
              />
            </label>
            <label>
              Clip end (seconds)
              <input
                type="number"
                min={0}
                step={0.1}
                value={form.backingTrackEndSeconds}
                onChange={(event) =>
                  setForm({ ...form, backingTrackEndSeconds: event.target.value })
                }
                placeholder="End of media"
                title="Leave blank to play to the end of the media"
              />
            </label>
            {form.backingTrackPath && !isAudioMediaPath(form.backingTrackPath) && (
              <label>
                Video display
                <select
                  value={form.backingTrackVideoMode}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      backingTrackVideoMode:
                        event.target.value === "fullscreen" ? "fullscreen" : "boxed",
                    })
                  }
                >
                  <option value="boxed">Boxed above text</option>
                  <option value="fullscreen">Fullscreen video</option>
                </select>
              </label>
            )}
          </div>
        </div>

        <label className="songselect-info-field">
          SongSelect info
          <textarea
            value={form.songSelectInfo}
            onChange={(event) => setForm({ ...form, songSelectInfo: event.target.value })}
            rows={3}
            placeholder="Copyright, CCLI and licence text captured from the bottom of a SongSelect sheet"
          />
        </label>
        <p className="hint">
          This text is kept separate from the lyrics. SongSelect imports fill it automatically.
        </p>

        <div className="song-use-panel">
          <div className="panel-heading">
            <div>
              <h3>Use this song</h3>
              <p className="muted">
                Add the saved song to a set list, or show it immediately without changing the set list.
              </p>
            </div>
          </div>
          <div className="song-use-actions">
            <label>
              Current set list
              <select
                value={targetSetlist}
                onChange={(event) => setTargetSetlist(event.target.value)}
              >
                {!setlists.length && <option value="">No set lists yet</option>}
                {setlists.map((setlist) => (
                  <option key={setlist.id} value={setlist.id}>
                    {setlist.name} — {compactDate(setlist.serviceDate)}
                    {setlist.serviceTime ? ` ${setlist.serviceTime}` : ""}
                  </option>
                ))}
              </select>
            </label>
            <div className="button-row">
              <button
                className="button"
                onClick={() => void addToSetlist()}
                disabled={!selectedId || !targetSetlist || addingToSetlist}
                title={!selectedId ? "Save the song first" : "Add this song to the selected set list"}
              >
                {addingToSetlist ? "Adding…" : "Add to current setlist"}
              </button>
              <button
                className="button primary"
                onClick={showInLive}
                disabled={!selectedId || live.status === "idle" || showingLive}
                title={
                  live.status === "idle"
                    ? "Start a live session first"
                    : "Show this song immediately without changing the set list"
                }
              >
                {showingLive ? "Showing…" : "LIVE"}
              </button>
              <button
                className="button"
                onClick={appendInLive}
                disabled={!selectedId || live.status === "idle" || appendingLive}
                title={
                  live.status === "idle"
                    ? "Start a live session first"
                    : "Append this song's pages to the live page queue"
                }
              >
                {appendingLive ? "Appending…" : "+LIVE"}
              </button>
            </div>
          </div>
          <p className="hint">
            {!selectedId
              ? "Save the song first to add or display it."
              : live.status === "idle"
                ? "Start a live session to display the song immediately."
                : "“LIVE” displays this song now. “+LIVE” appends its pages to the live queue. Neither changes the set list."}
          </p>
        </div>
      </ReadOnlyFieldset>
        {selectedSong && (
          <section className="panel song-history-panel">
            <div className="panel-heading">
              <div>
                <strong>Set list history</strong>
                <span className="muted">
                  Dates where this song was used, including archived set lists.
                </span>
              </div>
              <button
                className="button ghost small"
                onClick={() => void toggleSetlistHistory()}
                disabled={historyLoading}
                title="Show or hide the set lists that contain this song"
              >
                {historyLoading
                  ? "Loading…"
                  : historyOpen
                    ? "Hide setlist history"
                    : "Show setlist history"}
              </button>
            </div>
            {historyOpen &&
              (historyLoading ? (
                <p className="muted">Loading set-list history…</p>
              ) : history?.entries.length ? (
                <div className="song-history-table-wrap">
                  <table className="song-history-table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Set list</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {history.entries.map((entry) => (
                        <tr key={entry.setlistId}>
                          <td>{entry.serviceDate}</td>
                          <td>{entry.setlistName}</td>
                          <td>
                            {entry.archived ? (
                              <span className="badge archived">Archived</span>
                            ) : (
                              <span className="badge">Current</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="muted">This song has not been used in any set list yet.</p>
              ))}
          </section>
        )}
        {selectedSong && (
          <section className="panel song-danger-panel">
            <div className="panel-heading">
              <div>
                <h3>Archive and delete</h3>
                <p className="muted">
                  Archiving keeps this song in existing set-list history. Permanent deletion cannot
                  be undone.
                </p>
              </div>
            </div>
            <div className="button-row">
              <button
                className="button primary"
                onClick={() => void archiveSong()}
                disabled={saving}
                title="Archive this song and remove it from the library; restore it later from Archives"
              >
                Archive song
              </button>
              <button
                className="button danger"
                onClick={() => setDeleteDialogOpen(true)}
                title="Delete or archive this song"
              >
                Delete permanently
              </button>
            </div>
          </section>
        )}

      </div>
      </div>

      <section className="panel import-panel openlp-import-panel">
        <div className="panel-heading">
          <div>
            <h2>Import from OpenLP database</h2>
            <p className="muted">
              Upload an OpenLP <code>songs.sqlite</code> file. Existing songs are matched by the
              stored OpenLP source, CCLI or title. Re-syncing applies changes made in OpenLP since
              the previous sync, keeps local edits and reports fields that both sides changed
              without creating duplicates.
            </p>
          </div>
          {openlpScanning && <span className="muted">Scanning…</span>}
        </div>

        <div className="openlp-import-controls">
          <label className="grow">
            OpenLP database
            <input
              type="file"
              accept=".sqlite,.sqlite3,.db"
              onChange={(event) => {
                setOpenlpFile(event.target.files?.[0] ?? null);
                setOpenlpScan(null);
                setOpenlpSelected(new Set());
              }}
              disabled={!canWrite || openlpScanning || openlpApplying}
            />
          </label>
          <button
            className="button"
            onClick={() => void scanOpenLpDatabase()}
            disabled={!canWrite || !openlpFile || openlpScanning || openlpApplying}
            title="Scan the selected OpenLP database and compare it with the local song library"
          >
            {openlpScanning ? "Scanning…" : "Scan database"}
          </button>
          {openlpRemoteUrl && (
            <button
              className="button"
              onClick={() => void downloadOpenLpDatabase()}
              disabled={!canWrite || openlpScanning || openlpApplying}
              title={`Download ${openlpRemoteUrl} and compare it with the local song library`}
            >
              Download from URL
            </button>
          )}
          <label className="openlp-ccli-filter" title="If this number appears in an OpenLP song's CCLI field, ignore that CCLI value">
            Ignore church CCLI
            <input
              value={openlpIgnoreChurchCcli}
              onChange={(event) =>
                setOpenlpIgnoreChurchCcli(event.target.value.replace(/\D+/g, ""))
              }
              onBlur={() => {
                void persistOpenLpIgnoreSetting().catch(() => undefined);
              }}
              placeholder="e.g. 12345"
              inputMode="numeric"
              pattern="[0-9]*"
              disabled={!canWrite || openlpApplying}
            />
          </label>
          <label className="openlp-approved-by">
            Set approved by (optional)
            <input
              value={openlpApprovedBy}
              onChange={(event) => setOpenlpApprovedBy(event.target.value)}
              placeholder="e.g. OpenLP import"
              maxLength={120}
              disabled={!canApproveSongs || openlpApplying}
              title={
                canApproveSongs
                  ? "Mark every applied song as approved by this text"
                  : "You do not have permission to approve songs"
              }
            />
          </label>
          <button
            className="button primary"
            onClick={() => void applyOpenLpImport()}
            disabled={!canWrite || !openlpSelected.size || openlpApplying}
            title="Import or update the selected OpenLP songs"
          >
            {openlpApplying ? "Applying…" : `Apply selected (${openlpSelected.size})`}
          </button>
        </div>
        {!openlpRemoteUrl && (
          <p className="hint">
            Set a remote <code>songs.sqlite</code> URL in Settings → OpenLP database sync to
            download it here without uploading a file.
          </p>
        )}
        {openlpApprovedBy.trim() && (
          <p className="hint">
            Applied OpenLP songs will be marked <strong>Approved by {openlpApprovedBy.trim()}</strong>{" "}
            with the current time.
          </p>
        )}

        {openlpScan && (
          <>
            <div className="openlp-summary">
              <span className="openlp-count new">{openlpScan.newCount} new</span>
              <span className="openlp-count changed">{openlpScan.changedCount} changed</span>
              <span className="openlp-count unchanged">
                {openlpScan.unchangedCount} unchanged
              </span>
              <div className="button-row">
                <button
                  className="button ghost small"
                  onClick={() => selectOpenLpSongs("new")}
                  disabled={!openlpScan.newCount}
                >
                  Select new
                </button>
                <button
                  className="button ghost small"
                  onClick={() => selectOpenLpSongs("changed")}
                  disabled={!openlpScan.changedCount}
                >
                  Select changed
                </button>
                <button className="button ghost small" onClick={() => selectOpenLpSongs("all")}>
                  Select all
                </button>
                <button
                  className="button ghost small"
                  onClick={() => setOpenlpSelected(new Set())}
                  disabled={!openlpSelected.size}
                >
                  Clear
                </button>
              </div>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={showOpenlpUnchanged}
                  onChange={(event) => setShowOpenlpUnchanged(event.target.checked)}
                />
                Show unchanged
              </label>
            </div>
            {openlpScan.errors.length > 0 && (
              <details className="import-errors">
                <summary>{openlpScan.errors.length} songs skipped or warned</summary>
                <ul>
                  {openlpScan.errors.map((error) => (
                    <li key={error}>{error}</li>
                  ))}
                </ul>
              </details>
            )}
            <div className="openlp-list">
              {openlpVisible.map((song) => (
                <label
                  key={song.sourceRef}
                  className={`openlp-row ${song.status}`}
                  title={song.warnings.join("\n") || undefined}
                >
                  <input
                    type="checkbox"
                    checked={openlpSelected.has(song.sourceRef)}
                    disabled={song.status === "unchanged"}
                    onChange={(event) =>
                      setOpenlpSelected((current) => {
                        const next = new Set(current);
                        if (event.target.checked) next.add(song.sourceRef);
                        else next.delete(song.sourceRef);
                        return next;
                      })
                    }
                  />
                  <span className={`openlp-status ${song.status}`}>{song.status}</span>
                  <span className="openlp-row-main">
                    <strong>{song.title}</strong>
                    <span className="muted">
                      {song.author || "Unknown author"}
                      {song.ccli ? ` · CCLI ${song.ccli}` : ""}
                      {song.previousTitle && song.previousTitle !== song.title
                        ? ` · was “${song.previousTitle}”`
                        : ""}
                    </span>
                    {song.changes.length > 0 && (
                      <span className="openlp-changes">{song.changes.join(" · ")}</span>
                    )}
                    {song.localChanges && song.localChanges.length > 0 && (
                      <span className="hint">
                        Local edits kept: {song.localChanges.join(" · ")}
                      </span>
                    )}
                  </span>
                </label>
              ))}
              {!openlpVisible.length && (
                <p className="muted">No new or changed songs to review.</p>
              )}
            </div>
          </>
        )}
      </section>

      <section className="panel import-panel">
        <div className="panel-heading">
          <div>
            <h2>Import from folder</h2>
            <p className="muted">
              Scans OpenLP XML, ChordPro and plain-text files. Duplicate CCLI/title matches are shown
              for review; choose skip, replace or import as a separate song.
            </p>
          </div>
          <div className="button-row">
            <button
              className="button"
              onClick={scanFolder}
              disabled={scanning}
              title="Scan the configured folder for importable song files"
            >
              {scanning ? "Scanning…" : "Scan folder"}
            </button>
            <button
              className="button primary"
              onClick={importAll}
              disabled={!canWrite || importing || !scan?.files.length}
              title={
                canWrite
                  ? "Import all scanned songs using the duplicate decisions"
                  : "Read-only access to songs"
              }
            >
              {importing ? "Importing…" : "Import all"}
            </button>
          </div>
        </div>

        <label className="checkbox markdown-field">
          <input
            type="checkbox"
            checked={simplifyImportPageIds}
            onChange={(event) => setSimplifyImportPageIds(event.target.checked)}
          />
          <span>
            Simplify page IDs
            <small>
              Convert section labels such as <code>[Verse 1]</code> to compact IDs from Settings →
              Song page IDs. IDs are checked for uniqueness within each imported song.
            </small>
          </span>
        </label>

        {scan && (
          <p className="hint">
            {scan.files.length} files in <code>{scan.root}</code>
            {scan.errors.length ? ` · ${scan.errors.length} errors` : ""}
            {scan.skipped ? ` · ${scan.skipped} empty` : ""}
            {duplicateFiles.length ? ` · ${duplicateFiles.length} duplicates to review` : ""}
          </p>
        )}

        {duplicateFiles.length > 0 && (
          <div className="import-duplicates">
            <div className="panel-heading">
              <div>
                <h3>Duplicate review</h3>
                <p className="muted">
                  The imported file matches an existing song by CCLI or title. Choose what to do
                  before importing.
                </p>
              </div>
              <div className="button-row">
                <span className="muted">{duplicateFiles.length}</span>
                <button
                  className="button ghost small"
                  onClick={skipAllDuplicates}
                  title="Skip every duplicate in this import"
                >
                  Skip all
                </button>
              </div>
            </div>
            {duplicateFiles.map((file) => {
              const decision = importDecisions[file.path] ?? {
                action: "skip" as const,
                title: file.title,
                alternateTitles: file.alternateTitles ?? "",
              };
              return (
                <div key={file.path} className="import-duplicate">
                  <div className="import-duplicate-head">
                    <div>
                      <strong>{file.title}</strong>
                      <span className="muted">
                        matches “{file.duplicate?.title}” by{" "}
                        {file.duplicate?.reason === "ccli" ? "CCLI" : "title"} · {file.path}
                      </span>
                    </div>
                    <select
                      value={decision.action}
                      onChange={(event) =>
                        updateImportDecision(file.path, {
                          action: event.target.value as "skip" | "replace" | "duplicate",
                        })
                      }
                      title="Import action for this duplicate"
                    >
                      <option value="skip">Skip</option>
                      <option value="replace">Replace existing song</option>
                      <option value="duplicate">Import as duplicate</option>
                    </select>
                  </div>
                  {decision.action === "duplicate" && (
                    <div className="import-duplicate-fields">
                      <label>
                        New title
                        <input
                          value={decision.title}
                          onChange={(event) =>
                            updateImportDecision(file.path, { title: event.target.value })
                          }
                        />
                      </label>
                      <label>
                        Alternative titles
                        <input
                          value={decision.alternateTitles}
                          onChange={(event) =>
                            updateImportDecision(file.path, {
                              alternateTitles: event.target.value,
                            })
                          }
                          placeholder="Optional, comma or newline separated"
                        />
                      </label>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {scan && scan.files.length > 0 && (
          <div className="import-list">
            {scan.files.map((file) => (
              <div key={file.path} className="import-row">
                <span className={`badge ${file.format}`}>{file.format}</span>
                <div>
                  <strong>{file.title}</strong>
                  <span className="muted">
                    {file.author ? `${file.author} · ` : ""}
                    {file.path}
                  </span>
                </div>
                {file.duplicate && (
                  <span className="import-duplicate-badge" title={`Matches “${file.duplicate.title}”`}>
                    duplicate
                  </span>
                )}
                {file.warnings.length > 0 && (
                  <span className="import-warning" title={file.warnings.join("\n")}>
                    {file.warnings.length} warning{file.warnings.length === 1 ? "" : "s"}
                  </span>
                )}
              </div>
            ))}
          </div>
        )}

        {scan && !scan.files.length && <p className="muted">No importable files found.</p>}

        {scan && scan.errors.length > 0 && (
          <details className="import-errors">
            <summary>{scan.errors.length} parse errors</summary>
            <ul>
              {scan.errors.map((error) => (
                <li key={error.path}>
                  <code>{error.path}</code> — {error.error}
                </li>
              ))}
            </ul>
          </details>
        )}

        {importReport && (
          <div className="import-report">
            <strong>
              Imported {importReport.imported}, updated {importReport.updated}, replaced{" "}
              {importReport.replaced}, duplicated {importReport.duplicated}
            </strong>
            {importReport.skipped.length > 0 && (
              <details>
                <summary>{importReport.skipped.length} skipped</summary>
                <ul>
                  {importReport.skipped.map((item) => (
                    <li key={item.path}>
                      <code>{item.path}</code> — {item.reason}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}
      </section>


      {chordProOpen && selectedSong && (
        <ChordProUpdateDialog
          songId={selectedSong.id}
          current={{
            title: form.title,
            alternateTitles: form.alternateTitles,
            author: form.author,
            copyright: form.copyright,
            ccli: form.ccli,
            key: form.key,
            lyrics: form.lyrics,
            songSelectInfo: form.songSelectInfo,
          }}
          provider={songSelectEnabled ? siteProvider : null}
          notify={notify}
          onApply={applyChordPro}
          onClose={() => setChordProOpen(false)}
        />
      )}

      {songSelectEnabled && (
        <SiteSongDownloadPanel notify={notify} onImported={(song) => void handleImportedSong(song)} />
      )}

      <ArchiveDeleteDialog
        open={deleteDialogOpen}
        name={selectedSong?.title ?? form.title}
        kind="song"
        busy={saving}
        onArchive={archiveSong}
        onDelete={remove}
        onClose={() => setDeleteDialogOpen(false)}
      />

      {fullscreenPreview && (
        <SongFullscreenPreview
          src={fullscreenPreview.url}
          title={fullscreenPreview.title}
          pageCount={fullscreenPreview.pageCount}
          onClose={() => setFullscreenPreview(null)}
        />
      )}

      {lowercasePrompt && (
        <LowercaseChordFixDialog
          changes={lowercasePrompt.changes}
          busy={fixingLowercaseChordsId !== null}
          onKeep={() => setLowercasePrompt(null)}
          onFix={() => {
            void fixLowercaseChords({
              id: lowercasePrompt.songId,
              title: lowercasePrompt.title,
            }).then((fixed) => {
              if (fixed) setLowercasePrompt(null);
            });
          }}
        />
      )}
    </div>
  );
}
