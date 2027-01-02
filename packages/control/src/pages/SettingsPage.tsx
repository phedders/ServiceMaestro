import { useEffect, useState } from "react";
import * as QRCode from "qrcode";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  DEFAULT_CHURCHSUITE_EMPTY_TYPES,
  SONG_SHEET_FONTS,
  suggestSongPageId,
  type AdapterMode,
  type AppSettings,
  type IntegrationSettings,
  type BibleTranslationInfo,
  type ControlTlsStatus,
  type FontOption,
  type GitSettings,
  type GitStatus,
  type LayoutConfig,
  type LayoutState,
  type MusiciansListenerStatus,
  type MusiciansLoginToken,
  type PublicUser,
  type SharedFontOption,
  type SongLowercaseChordFixScan,
  type SongPageIdFixScan,
  type SongSelectWatchStatus,
} from "@sm/shared";
import { useAdapters } from "../adapters";
import { api, ApiError } from "../api";
import { SaveButton } from "../components/SaveButton";
import { changeList } from "../form-changes";
import { ReadOnlyFieldset } from "../page-access";
import { AccountPanel } from "../components/AccountPanel";
import { ObsSettingsPanel } from "../components/ObsSettingsPanel";
import { AvBridgeSettingsPanel } from "../components/AvBridgeSettingsPanel";
import { X32SettingsPanel } from "../components/X32SettingsPanel";
import { LayoutSettingsPanel } from "../components/LayoutSettingsPanel";
import { BrandingPanel } from "../components/BrandingPanel";
import {
  PREVIEW_SCREENS,
  loadPreviewScreenId,
  savePreviewScreenId,
  type PreviewScreenId,
} from "../preview-screen";
import { compactDateTime } from "../service-date";
import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_LABELS,
  loadKeyboardShortcuts,
  saveKeyboardShortcuts,
  shortcutFromEvent,
  type KeyboardShortcuts,
} from "../keyboard";

const SETTINGS_QUICK_LINKS = [
  { id: "settings-account", label: "My account" },
  { id: "settings-layout", label: "Interface layout" },
  { id: "settings-adapters", label: "Adapters" },
  { id: "settings-obs", label: "OBS" },
  { id: "settings-av-bridge", label: "AV Bridge" },
  { id: "settings-x32", label: "X32" },
  { id: "settings-openlp", label: "OpenLP" },
  { id: "settings-display", label: "Display & print" },
  { id: "settings-security", label: "Security" },
  { id: "settings-musicians-listener", label: "Musicians listener" },
  { id: "settings-live", label: "Live controls" },
  { id: "settings-song-matching", label: "Song matching" },
  { id: "settings-bible", label: "Bible" },
  { id: "settings-library", label: "Library tools" },
  { id: "settings-fonts", label: "Fonts" },
  { id: "settings-system", label: "System & Git" },
] as const;

export default function SettingsPage({
  user,
  notify,
  layoutEditor,
}: {
  user: PublicUser;
  notify: (text: string, kind?: "info" | "error") => void;
  layoutEditor?: {
    layout: LayoutState;
    draft: LayoutConfig | null;
    onSaved: (state: LayoutState) => void;
    onDiscard: () => void;
  };
}) {
  const {
    songSelectEnabled,
    churchSuiteEnabled,
    mqttEnabled,
    obsEnabled,
    avBridgeEnabled,
    x32Enabled,
    modes,
    refresh: refreshAdapters,
  } = useAdapters();
  const [fonts, setFonts] = useState<FontOption[]>([]);
  const [sharedFonts, setSharedFonts] = useState<SharedFontOption[]>([]);
  const [missingFonts, setMissingFonts] = useState<SharedFontOption[]>([]);
  const [family, setFamily] = useState("");
  const [cssUrl, setCssUrl] = useState("");
  const [importing, setImporting] = useState(false);
  const [downloadingFontId, setDownloadingFontId] = useState("");
  const [downloadingMissing, setDownloadingMissing] = useState(false);
  const [loadingFonts, setLoadingFonts] = useState(true);
  const [churchsuite, setChurchsuite] = useState<{
    configured: boolean;
    tokenUrl: string;
    apiUrl: string;
    scopes: string;
    hasCachedToken: boolean;
  } | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [shortcuts, setShortcuts] = useState<KeyboardShortcuts>(loadKeyboardShortcuts);
  const [previewScreenId, setPreviewScreenId] = useState<PreviewScreenId>(loadPreviewScreenId);
  const [settings, setSettings] = useState<AppSettings>({
    pageNavigation: "stop",
    autoShowOnPageChange: false,
    churchsuiteEmptyTypes: [...DEFAULT_CHURCHSUITE_EMPTY_TYPES],
    defaultBibleTranslation: null,
    bibleShortNames: {},
    pageIdShortcuts: {},
    songSheetFontFamily: "Helvetica",
    songSheetFontSize: 15,
    songSheetColumns: 1,
    songApproval: "not-required",
    songTitleFilter: "",
    songTitleFilterMode: "text",
    openLpRemoteUrl: null,
    musiciansListenerEnabled: true,
    musiciansListenerPort: 8082,
    musiciansListenerProtocol: "https",
  });
  const [savedSettings, setSavedSettings] = useState<AppSettings>(settings);
  const [savedShortcuts, setSavedShortcuts] =
    useState<KeyboardShortcuts>(shortcuts);
  const [bibleTranslations, setBibleTranslations] = useState<BibleTranslationInfo[]>([]);
  const [songselectWatch, setSongselectWatch] = useState<SongSelectWatchStatus | null>(null);
  const [scanningSongselect, setScanningSongselect] = useState(false);
  const [sslEnabled, setSslEnabled] = useState<boolean | null>(null);
  const [sslStatus, setSslStatus] = useState<ControlTlsStatus | null>(null);
  const [musiciansListener, setMusiciansListener] =
    useState<MusiciansListenerStatus | null>(null);
  const [musiciansTokens, setMusiciansTokens] = useState<MusiciansLoginToken[]>([]);
  const [musiciansTokenLabel, setMusiciansTokenLabel] = useState("");
  const [musiciansTokenBaseUrl, setMusiciansTokenBaseUrl] = useState("");
  const [musiciansTokenDays, setMusiciansTokenDays] = useState("30");
  const [musiciansTokenBusy, setMusiciansTokenBusy] = useState(false);
  const [selectedMusiciansTokenId, setSelectedMusiciansTokenId] = useState("");
  const [musiciansQrDataUrl, setMusiciansQrDataUrl] = useState("");
  const [pageNames, setPageNames] = useState<string[]>([]);
  const [pageIdDraft, setPageIdDraft] = useState<Record<string, string>>({});
  const [newPageName, setNewPageName] = useState("");
  const [newPageId, setNewPageId] = useState("");
  const [scanningPageIds, setScanningPageIds] = useState(false);
  const [pageIdFixes, setPageIdFixes] = useState<SongPageIdFixScan | null>(null);
  const [fixingPageIds, setFixingPageIds] = useState(false);
  const [applyingPageIdFixes, setApplyingPageIdFixes] = useState(false);
  const [lowercaseChordFixes, setLowercaseChordFixes] =
    useState<SongLowercaseChordFixScan | null>(null);
  const [scanningLowercaseChords, setScanningLowercaseChords] = useState(false);
  const [applyingLowercaseChordFixes, setApplyingLowercaseChordFixes] = useState(false);
  const [emptyType, setEmptyType] = useState("");
  const [savingSettings, setSavingSettings] = useState(false);
  const [savingAdapters, setSavingAdapters] = useState(false);
  const [git, setGit] = useState<GitStatus | null>(null);
  const [gitForm, setGitForm] = useState<GitSettings | null>(null);
  const [savedGitForm, setSavedGitForm] = useState<GitSettings | null>(null);
  const [gitSaving, setGitSaving] = useState(false);
  const [gitSyncing, setGitSyncing] = useState(false);
  const [gitExporting, setGitExporting] = useState(false);
  const [gitRepoBusy, setGitRepoBusy] = useState<string | null>(null);
  const [openLpUrlDraft, setOpenLpUrlDraft] = useState("");
  const [openLpUsernameDraft, setOpenLpUsernameDraft] = useState("");
  const [openLpPasswordDraft, setOpenLpPasswordDraft] = useState("");
  const [openLpHasPassword, setOpenLpHasPassword] = useState(false);
  const [openLpClearPassword, setOpenLpClearPassword] = useState(false);
  const [openLpIgnoreCcliDraft, setOpenLpIgnoreCcliDraft] = useState("");
  const [openLpSyncing, setOpenLpSyncing] = useState(false);
  const [openLpSyncResult, setOpenLpSyncResult] = useState("");

  const selectedMusiciansToken =
    musiciansTokens.find((token) => token.id === selectedMusiciansTokenId) ??
    musiciansTokens[0] ??
    null;
  const musiciansTokenBase =
    selectedMusiciansToken?.baseUrl ||
    (typeof window !== "undefined" ? window.location.origin : "");
  const musiciansTokenUrl = selectedMusiciansToken
    ? `${musiciansTokenBase.replace(/\/+$/, "")}${selectedMusiciansToken.path}`
    : "";

  async function loadFonts() {
    setLoadingFonts(true);
    try {
      const result = await api.fonts();
      setFonts(result.fonts);
      setSharedFonts(result.sharedFonts);
      setMissingFonts(result.missingFonts);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not load fonts", "error");
    } finally {
      setLoadingFonts(false);
    }
  }

  useEffect(() => {
    loadFonts();
    api
      .settings()
      .then((result) => {
        setSettings(result.settings);
        setSavedSettings(result.settings);
        setMusiciansListener(result.musiciansListener);
        setOpenLpUrlDraft(result.settings.openLpRemoteUrl ?? "");
      })
      .catch(() => undefined);
    api
      .openLpRemote()
      .then((result) => {
        setOpenLpUrlDraft(result.url ?? "");
        setOpenLpUsernameDraft(result.username);
        setOpenLpHasPassword(result.hasPassword);
        setOpenLpIgnoreCcliDraft(result.ignoreChurchCcli);
      })
      .catch(() => undefined);
    api
      .sslStatus()
      .then((result) => {
        setSslEnabled(result.enabled);
        setSslStatus(result.status);
      })
      .catch(() => undefined);
    api
      .bibleTranslations()
      .then((result) => setBibleTranslations(result.translations))
      .catch(() => undefined);
    api
      .songPageNames()
      .then((result) => setPageNames(result.names))
      .catch(() => undefined);
    api
      .gitStatus()
      .then((result) => {
        setGit(result);
        const nextGitForm = {
          autoSave: result.autoSave,
          autoPush: result.autoPush,
          pullIntervalSeconds: result.pullIntervalSeconds,
          mergeMode: result.mergeMode,
        };
        setGitForm(nextGitForm);
        setSavedGitForm(nextGitForm);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (user.role !== "admin") return;
    api
      .musiciansLoginTokens()
      .then((result) => {
        setMusiciansTokens(result.tokens);
        setSelectedMusiciansTokenId((current) =>
          result.tokens.some((token) => token.id === current)
            ? current
            : result.tokens[0]?.id ?? "",
        );
      })
      .catch(() => undefined);
  }, [user.role]);

  useEffect(() => {
    let cancelled = false;
    if (!musiciansTokenUrl) {
      setMusiciansQrDataUrl("");
      return;
    }
    QRCode.toDataURL(musiciansTokenUrl, {
      width: 240,
      margin: 1,
      errorCorrectionLevel: "M",
    })
      .then((url) => {
        if (!cancelled) setMusiciansQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setMusiciansQrDataUrl("");
      });
    return () => {
      cancelled = true;
    };
  }, [musiciansTokenUrl]);

  useEffect(() => {
    if (!churchSuiteEnabled) {
      setChurchsuite(null);
      setTestResult(null);
      return;
    }
    api
      .churchsuiteStatus()
      .then((result) => setChurchsuite(result.status))
      .catch(() => undefined);
  }, [churchSuiteEnabled]);

  useEffect(() => {
    if (!songSelectEnabled) {
      setSongselectWatch(null);
      return;
    }
    api
      .songselectWatch()
      .then((result) => setSongselectWatch(result.status))
      .catch(() => undefined);
  }, [songSelectEnabled]);

  async function importFont() {
    if (!family.trim() && !cssUrl.trim()) return;
    setImporting(true);
    setTestResult(null);
    try {
      const result = await api.importFont(
        cssUrl.trim() ? { url: cssUrl.trim() } : { family: family.trim() },
      );
      setFamily("");
      setCssUrl("");
      await loadFonts();
      notify(`Imported ${result.font.label}`);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not import font", "error");
    } finally {
      setImporting(false);
    }
  }

  async function downloadSharedFont(font: SharedFontOption) {
    setDownloadingFontId(font.id);
    try {
      await api.importFont(font.cssUrl ? { url: font.cssUrl } : { family: font.label });
      await loadFonts();
      notify(`Downloaded ${font.label}`);
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : `Could not download ${font.label}`,
        "error",
      );
    } finally {
      setDownloadingFontId("");
    }
  }

  async function downloadMissingFonts() {
    if (!missingFonts.length || downloadingMissing) return;
    setDownloadingMissing(true);
    try {
      const result = await api.importMissingFonts();
      await loadFonts();
      const count = result.downloaded.length;
      if (!result.failed.length) {
        notify(`Downloaded ${count} missing font${count === 1 ? "" : "s"}`);
      } else {
        notify(
          `Downloaded ${count} font${count === 1 ? "" : "s"}; ${result.failed.length} failed`,
          "error",
        );
      }
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not download missing fonts",
        "error",
      );
    } finally {
      setDownloadingMissing(false);
    }
  }

  async function removeFont(font: FontOption) {
    if (!confirm(`Remove the cached font “${font.label}”?`)) return;
    try {
      await api.deleteFont(font.id);
      await loadFonts();
      notify("Font removed");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not remove font", "error");
    }
  }

  async function scanSongselectWatch(force = false) {
    setScanningSongselect(true);
    try {
      const result = await api.scanSongselectWatch(force);
      setSongselectWatch(result.status);
      notify(
        result.report
          ? `SongSelect folder: ${result.report.imported} imported, ${result.report.updated} updated, ${result.report.skipped} skipped`
          : "SongSelect folder scan started",
      );
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not scan the SongSelect folder",
        "error",
      );
    } finally {
      setScanningSongselect(false);
    }
  }

  function shortcutForPage(name: string): string {
    const key = Object.keys(settings.pageIdShortcuts).find(
      (candidate) => candidate.toLowerCase() === name.toLowerCase(),
    );
    return key ? settings.pageIdShortcuts[key] : "";
  }

  function pageIdValue(name: string): string {
    if (Object.prototype.hasOwnProperty.call(pageIdDraft, name)) return pageIdDraft[name];
    return shortcutForPage(name) || suggestSongPageId(name) || "";
  }

  function cleanPageId(value: string): string {
    return value
      .trim()
      .replace(/\s+/g, "")
      .replace(/[^a-zA-Z0-9_-]/g, "");
  }

  function allPageIdNames(): string[] {
    const names = [...pageNames];
    for (const name of Object.keys(settings.pageIdShortcuts)) {
      if (!names.some((existing) => existing.toLowerCase() === name.toLowerCase())) {
        names.push(name);
      }
    }
    return names;
  }

  async function addPageIdEntry() {
    const name = newPageName.trim();
    const id = cleanPageId(newPageId);
    if (!name) {
      notify("Enter a page name to add", "error");
      return;
    }
    if (!id) {
      notify("Enter a short page ID", "error");
      return;
    }
    const existingKey =
      Object.keys(settings.pageIdShortcuts).find(
        (candidate) => candidate.toLowerCase() === name.toLowerCase(),
      ) ?? name;
    const pageIdShortcuts = { ...pageIdShortcutMap() };
    for (const key of Object.keys(pageIdShortcuts)) {
      if (key.toLowerCase() === name.toLowerCase()) delete pageIdShortcuts[key];
    }
    pageIdShortcuts[existingKey] = id;
    const next = { ...settings, pageIdShortcuts };
    setSavingSettings(true);
    try {
      const result = await api.saveSettings(next);
      setSettings(result.settings);
      setSavedSettings(result.settings);
      setPageIdDraft({});
      setPageIdFixes(null);
      setNewPageName("");
      setNewPageId("");
      notify("Page ID entry added");
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not add the page ID entry",
        "error",
      );
    } finally {
      setSavingSettings(false);
    }
  }

  async function scanPageNames(showNotice = true): Promise<string[] | null> {
    setScanningPageIds(true);
    setPageIdFixes(null);
    try {
      const result = await api.songPageNames();
      setPageNames(result.names);
      if (showNotice) notify(`Found ${result.names.length} distinct song page names`);
      return result.names;
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not scan song page names",
        "error",
      );
      return null;
    } finally {
      setScanningPageIds(false);
    }
  }

  function pageIdShortcutMap(names = allPageIdNames()): Record<string, string> {
    const shortcuts = { ...settings.pageIdShortcuts };
    for (const name of names) {
      const cleaned = cleanPageId(pageIdValue(name));
      if (cleaned) shortcuts[name] = cleaned;
      else delete shortcuts[name];
    }
    return shortcuts;
  }

  async function savePageIdShortcuts(
    showNotice = true,
    names = allPageIdNames(),
  ): Promise<boolean> {
    setSavingSettings(true);
    try {
      const result = await api.saveSettings({
        ...settings,
        pageIdShortcuts: pageIdShortcutMap(names),
      });
      setSettings(result.settings);
      setSavedSettings(result.settings);
      setPageIdDraft({});
      if (showNotice) notify("Song page ID shortcuts saved");
      return true;
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not save page ID shortcuts",
        "error",
      );
      return false;
    } finally {
      setSavingSettings(false);
    }
  }

  async function scanPageIdFixes() {
    setFixingPageIds(true);
    setPageIdFixes(null);
    try {
      const names = await scanPageNames(false);
      if (!names) return;
      if (!(await savePageIdShortcuts(false, names))) return;
      const result = await api.songPageIdFixes();
      setPageIdFixes(result);
      notify(
        result.totalSongs
          ? `${result.totalSongs} song${result.totalSongs === 1 ? "" : "s"} can be fixed`
          : "No songs need page ID fixes",
      );
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not scan songs for page ID fixes",
        "error",
      );
    } finally {
      setFixingPageIds(false);
    }
  }

  async function applyPageIdFixes() {
    if (!pageIdFixes?.songs.length) return;
    setApplyingPageIdFixes(true);
    try {
      const result = await api.applySongPageIdFixes(
        pageIdFixes.songs.map((song) => song.songId),
      );
      setPageIdFixes(null);
      notify(`Updated page IDs in ${result.updated} songs`);
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not apply page ID fixes",
        "error",
      );
    } finally {
      setApplyingPageIdFixes(false);
    }
  }

  async function scanLowercaseChords() {
    setScanningLowercaseChords(true);
    try {
      const result = await api.songLowercaseChordFixes();
      setLowercaseChordFixes(result);
      notify(
        result.totalSongs
          ? `${result.totalChords} lowercase chord${result.totalChords === 1 ? "" : "s"} in ${result.totalSongs} song${result.totalSongs === 1 ? "" : "s"}`
          : "No lowercase chords found",
      );
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not scan for lowercase chords",
        "error",
      );
    } finally {
      setScanningLowercaseChords(false);
    }
  }

  async function applyLowercaseChordFixes() {
    if (!lowercaseChordFixes?.songs.length) return;
    if (
      !confirm(
        `Fix lowercase chords in ${lowercaseChordFixes.songs.length} song${
          lowercaseChordFixes.songs.length === 1 ? "" : "s"
        }?`,
      )
    ) {
      return;
    }
    setApplyingLowercaseChordFixes(true);
    try {
      const result = await api.applySongLowercaseChordFixes(
        lowercaseChordFixes.songs.map((song) => song.songId),
      );
      setLowercaseChordFixes(null);
      notify(`Updated chords in ${result.updated} song${result.updated === 1 ? "" : "s"}`);
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not apply lowercase chord fixes",
        "error",
      );
    } finally {
      setApplyingLowercaseChordFixes(false);
    }
  }

  async function testChurchsuite() {
    setTesting(true);
    setTestResult(null);
    try {
      const result = await api.testChurchsuite();
      setTestResult(`Connected. Sample plan response: ${JSON.stringify(result.plans).slice(0, 500)}`);
      notify("ChurchSuite connection succeeded");
    } catch (error) {
      const message = error instanceof ApiError ? error.message : "ChurchSuite test failed";
      setTestResult(message);
      notify(message, "error");
    } finally {
      setTesting(false);
    }
  }

  function captureShortcut(action: keyof KeyboardShortcuts, event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === "Tab") return;
    event.preventDefault();
    if (event.key === "Escape") {
      event.currentTarget.blur();
      return;
    }
    if (event.key === "Backspace" || event.key === "Delete") {
      setShortcuts((current) => ({ ...current, [action]: "" }));
      return;
    }
    const value = shortcutFromEvent(event.nativeEvent);
    if (value) setShortcuts((current) => ({ ...current, [action]: value }));
  }

  function saveShortcuts() {
    const values = Object.values(shortcuts).filter(Boolean);
    if (new Set(values).size !== values.length) {
      notify("Each keyboard shortcut must be unique", "error");
      return;
    }
    saveKeyboardShortcuts(shortcuts);
    setSavedShortcuts(shortcuts);
    notify("Keyboard shortcuts saved");
  }

  function resetShortcuts() {
    const defaults = { ...DEFAULT_SHORTCUTS };
    setShortcuts(defaults);
    saveKeyboardShortcuts(defaults);
    setSavedShortcuts(defaults);
    notify("Keyboard shortcuts reset to defaults");
  }

  function applyOpenLpRemoteInfo(result: {
    url: string | null;
    username: string;
    hasPassword: boolean;
    ignoreChurchCcli: string;
  }) {
    setOpenLpUrlDraft(result.url ?? "");
    setOpenLpUsernameDraft(result.username);
    setOpenLpHasPassword(result.hasPassword);
    setOpenLpPasswordDraft("");
    setOpenLpClearPassword(false);
    setOpenLpIgnoreCcliDraft(result.ignoreChurchCcli);
    const next = { ...settings, openLpRemoteUrl: result.url };
    setSettings(next);
    setSavedSettings(next);
  }

  async function saveOpenLpRemote() {
    const url = openLpUrlDraft.trim() || null;
    setSavingSettings(true);
    try {
      const result = await api.saveOpenLpRemote({
        url,
        username: openLpUsernameDraft.trim() || null,
        password: openLpPasswordDraft || undefined,
        clearPassword: openLpClearPassword,
        ignoreChurchCcli: openLpIgnoreCcliDraft.trim() || null,
      });
      applyOpenLpRemoteInfo(result);
      notify("OpenLP remote connection saved");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not save OpenLP connection", "error");
    } finally {
      setSavingSettings(false);
    }
  }

  async function syncOpenLpNow() {
    const url = openLpUrlDraft.trim() || null;
    if (!url) {
      notify("Enter an OpenLP database URL first", "error");
      return;
    }
    setOpenLpSyncing(true);
    setOpenLpSyncResult("");
    try {
      const saved = await api.saveOpenLpRemote({
        url,
        username: openLpUsernameDraft.trim() || null,
        password: openLpPasswordDraft || undefined,
        clearPassword: openLpClearPassword,
        ignoreChurchCcli: openLpIgnoreCcliDraft.trim() || null,
      });
      applyOpenLpRemoteInfo(saved);
      const result = await api.syncOpenLpDatabase();
      const conflicts = result.report.conflicts?.length ?? 0;
      setOpenLpSyncResult(
        `${result.preview.newCount} new, ${result.preview.changedCount} changed, ${result.preview.unchangedCount} unchanged · imported ${result.report.imported}, updated ${result.report.updated}, skipped ${result.report.skipped}${conflicts ? `, ${conflicts} merge conflicts kept local` : ""}`,
      );
      notify(
        `OpenLP sync complete: ${result.report.imported} imported, ${result.report.updated} updated${conflicts ? `, ${conflicts} conflicts kept local` : ""}`,
      );
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not sync OpenLP database", "error");
    } finally {
      setOpenLpSyncing(false);
    }
  }

  async function saveSongTitleFilter() {
    setSavingSettings(true);
    try {
      const result = await api.saveSettings(settings);
      setSettings(result.settings);
      setSavedSettings(result.settings);
      notify("Song title filter saved");
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not save the song title filter",
        "error",
      );
    } finally {
      setSavingSettings(false);
    }
  }

  async function createMusiciansLoginLink() {
    setMusiciansTokenBusy(true);
    try {
      const result = await api.createMusiciansLoginToken({
        label: musiciansTokenLabel.trim() || null,
        baseUrl: musiciansTokenBaseUrl.trim() || null,
        expiresInDays:
          musiciansTokenDays === "never" ? null : Number(musiciansTokenDays),
      });
      setMusiciansTokens((current) => [result.token, ...current]);
      setSelectedMusiciansTokenId(result.token.id);
      setMusiciansTokenLabel("");
      setMusiciansTokenBaseUrl("");
      notify("Musicians quick-login link created");
    } catch (error) {
      notify(
        error instanceof ApiError
          ? error.message
          : "Could not create musicians login link",
        "error",
      );
    } finally {
      setMusiciansTokenBusy(false);
    }
  }

  async function revokeMusiciansLoginLink(token: MusiciansLoginToken) {
    if (
      !confirm(
        `Revoke the musicians link${token.label ? ` “${token.label}”` : ""}? Existing sessions using it will be signed out.`,
      )
    ) {
      return;
    }
    try {
      await api.revokeMusiciansLoginToken(token.id);
      setMusiciansTokens((current) => current.filter((entry) => entry.id !== token.id));
      setSelectedMusiciansTokenId((current) => (current === token.id ? "" : current));
      notify("Musicians link revoked");
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not revoke musicians link",
        "error",
      );
    }
  }

  async function copyMusiciansLoginLink() {
    if (!musiciansTokenUrl) return;
    try {
      await navigator.clipboard.writeText(musiciansTokenUrl);
      notify("Musicians link copied");
    } catch {
      notify("Could not copy the link", "error");
    }
  }

  async function saveMusiciansListenerSettings() {
    setSavingSettings(true);
    try {
      const result = await api.saveSettings(settings);
      setSettings(result.settings);
      setSavedSettings(result.settings);
      setMusiciansListener(result.musiciansListener);
      if (result.musiciansListener?.error) {
        notify(`Saved, but the musicians listener failed: ${result.musiciansListener.error}`, "error");
      } else {
        notify("Musicians listener settings saved");
      }
    } catch (error) {
      notify(
        error instanceof ApiError
          ? error.message
          : "Could not save musicians listener settings",
        "error",
      );
    } finally {
      setSavingSettings(false);
    }
  }

  async function updateSongApproval(value: AppSettings["songApproval"]) {
    const next = { ...settings, songApproval: value };
    setSettings(next);
    setSavingSettings(true);
    try {
      const result = await api.saveSettings(next);
      setSettings(result.settings);
      setSavedSettings(result.settings);
      notify("Song approval policy saved");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not save song approval policy", "error");
    } finally {
      setSavingSettings(false);
    }
  }

  async function updatePageNavigation(value: AppSettings["pageNavigation"]) {
    const next = { ...settings, pageNavigation: value };
    setSettings(next);
    setSavingSettings(true);
    try {
      const result = await api.saveSettings(next);
      setSettings(result.settings);
      setSavedSettings(result.settings);
      notify("Live navigation setting saved");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not save live navigation", "error");
    } finally {
      setSavingSettings(false);
    }
  }

  async function updateAutoShowOnPageChange(value: boolean) {
    const next = { ...settings, autoShowOnPageChange: value };
    setSettings(next);
    setSavingSettings(true);
    try {
      const result = await api.saveSettings(next);
      setSettings(result.settings);
      setSavedSettings(result.settings);
      notify("Auto show setting saved");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not save auto show setting", "error");
    } finally {
      setSavingSettings(false);
    }
  }

  async function updateDefaultBibleTranslation(code: string) {
    const next = { ...settings, defaultBibleTranslation: code || null };
    setSettings(next);
    setSavingSettings(true);
    try {
      const result = await api.saveSettings(next);
      setSettings(result.settings);
      setSavedSettings(result.settings);
      notify("Default Bible version saved");
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not save the default Bible version",
        "error",
      );
    } finally {
      setSavingSettings(false);
    }
  }

  function setBibleShortName(code: string, value: string) {
    setSettings((current) => ({
      ...current,
      bibleShortNames: { ...current.bibleShortNames, [code]: value },
    }));
  }

  async function saveBibleShortNames() {
    const bibleShortNames = Object.fromEntries(
      Object.entries(settings.bibleShortNames)
        .map(([code, name]) => [code.trim().toUpperCase(), name.trim().slice(0, 60)])
        .filter(([code, name]) => code && name),
    );
    const next = { ...settings, bibleShortNames };
    setSettings(next);
    setSavingSettings(true);
    try {
      const result = await api.saveSettings(next);
      setSettings(result.settings);
      setSavedSettings(result.settings);
      setBibleTranslations((current) =>
        current.map((translation) => ({
          ...translation,
          shortName: result.settings.bibleShortNames[translation.code] ?? translation.name,
        })),
      );
      notify("Bible short names saved");
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not save Bible short names",
        "error",
      );
    } finally {
      setSavingSettings(false);
    }
  }

  async function saveSongSheetSettings() {
    setSavingSettings(true);
    try {
      const result = await api.saveSettings(settings);
      setSettings(result.settings);
      setSavedSettings(result.settings);
      notify("Big Print PDF defaults saved");
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not save Big Print PDF settings",
        "error",
      );
    } finally {
      setSavingSettings(false);
    }
  }

  async function updateEmptyTypes(nextTypes: string[]) {
    const next = { ...settings, churchsuiteEmptyTypes: nextTypes };
    setSettings(next);
    setSavingSettings(true);
    try {
      const result = await api.saveSettings(next);
      setSettings(result.settings);
      setSavedSettings(result.settings);
      notify("ChurchSuite empty item types saved");
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not save ChurchSuite item types",
        "error",
      );
    } finally {
      setSavingSettings(false);
    }
  }

  function addEmptyType() {
    const value = emptyType.trim();
    if (!value) return;
    const exists = settings.churchsuiteEmptyTypes.some(
      (entry) => entry.toLowerCase() === value.toLowerCase(),
    );
    if (exists) {
      notify("That ChurchSuite item type is already in the list", "error");
      return;
    }
    setEmptyType("");
    void updateEmptyTypes([...settings.churchsuiteEmptyTypes, value]);
  }

  function removeEmptyType(value: string) {
    void updateEmptyTypes(
      settings.churchsuiteEmptyTypes.filter((entry) => entry !== value),
    );
  }

  async function updateAdapter(key: keyof IntegrationSettings, mode: AdapterMode) {
    setSavingAdapters(true);
    try {
      const result = await api.saveIntegrationSettings({ ...modes, [key]: mode });
      await refreshAdapters();
      const label =
        key === "songSelect"
          ? "SongSelect"
          : key === "churchSuite"
            ? "ChurchSuite"
            : key === "obs"
              ? "OBS"
              : key === "avBridge"
                ? "AV Bridge"
                : key === "x32"
                  ? "X32"
                  : key === "midi"
                    ? "MIDI controller"
                    : "MQTT";
      notify(`${label} adapter set to ${result.settings[key]}`);
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not save adapter settings",
        "error",
      );
    } finally {
      setSavingAdapters(false);
    }
  }

  async function saveGit() {
    if (!gitForm) return;
    setGitSaving(true);
    try {
      const result = await api.saveGitSettings(gitForm);
      setGit((current) =>
        current
          ? { ...current, ...result.settings, repositories: result.repositories }
          : current,
      );
      setGitForm(result.settings);
      setSavedGitForm(result.settings);
      notify("Git settings saved");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not save Git settings", "error");
    } finally {
      setGitSaving(false);
    }
  }

  async function syncGitNow() {
    setGitSyncing(true);
    try {
      const result = await api.syncGit();
      setGit((current) => (current ? { ...current, repositories: result.repositories } : current));
      notify("Git pull/sync complete");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Git sync failed", "error");
    } finally {
      setGitSyncing(false);
    }
  }

  async function exportGitNow() {
    setGitExporting(true);
    try {
      const result = await api.exportGit();
      setGit((current) => (current ? { ...current, repositories: result.repositories } : current));
      notify("Git export and push complete");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Git export failed", "error");
    } finally {
      setGitExporting(false);
    }
  }

  async function pullGitRepoNow(name: string) {
    setGitRepoBusy(name);
    try {
      const result = await api.pullGitRepo(name);
      setGit((current) => (current ? { ...current, repositories: result.repositories } : current));
      notify(`Pulled ${name}`);
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : `Could not pull ${name}`,
        "error",
      );
    } finally {
      setGitRepoBusy(null);
    }
  }

  async function pushGitRepoNow(name: string) {
    setGitRepoBusy(name);
    try {
      const result = await api.pushGitRepo(name);
      setGit((current) => (current ? { ...current, repositories: result.repositories } : current));
      notify(`Pushed ${name}`);
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : `Could not push ${name}`,
        "error",
      );
    } finally {
      setGitRepoBusy(null);
    }
  }

  async function createConflictCopies(name: string) {
    const label = name === "songs" ? "songs" : "set lists";
    if (
      !confirm(
        `Create copies of the local ${label} and take the remote versions for the originals? ` +
          "The copies remain available in the library.",
      )
    ) {
      return;
    }
    setGitRepoBusy(name);
    try {
      const result = await api.resolveGitConflict(name, "conflict-copy");
      setGit((current) => (current ? { ...current, repositories: result.repositories } : current));
      notify(`${label} conflict copies created; pull/merge and retry if the conflict remains`);
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : `Could not create ${label} conflict copies`,
        "error",
      );
    } finally {
      setGitRepoBusy(null);
    }
  }

  async function takeRemoteSharedFiles(name: string) {
    const label = name === "songs" ? "song asset files" : "shared settings/Tarp files";
    if (
      !confirm(
        `Take the remote versions of the conflicting ${label}? ` +
          "Local changes to those files will be discarded.",
      )
    ) {
      return;
    }
    setGitRepoBusy(name);
    try {
      const result = await api.resolveGitConflict(name, "take-remote");
      setGit((current) => (current ? { ...current, repositories: result.repositories } : current));
      notify(`Remote ${label} applied`);
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not take remote shared files",
        "error",
      );
    } finally {
      setGitRepoBusy(null);
    }
  }

  async function discardGitLocal(name: string) {
    if (
      !confirm(
        `Discard local commits in the ${name} repository and reset to the remote branch? This cannot be undone.`,
      )
    ) {
      return;
    }
    setGitRepoBusy(name);
    try {
      const result = await api.resolveGitConflict(name, "discard-local");
      setGit((current) => (current ? { ...current, repositories: result.repositories } : current));
      notify(`Reset ${name} to the remote branch`);
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : `Could not reset ${name}`,
        "error",
      );
    } finally {
      setGitRepoBusy(null);
    }
  }

  const pageIdNames = allPageIdNames();

  const pdfChanges = changeList([
    {
      label: "PDF font",
      before: savedSettings.songSheetFontFamily,
      after: settings.songSheetFontFamily,
    },
    {
      label: "PDF text size",
      before: savedSettings.songSheetFontSize,
      after: settings.songSheetFontSize,
    },
    {
      label: "PDF columns",
      before: savedSettings.songSheetColumns,
      after: settings.songSheetColumns,
    },
  ]);

  const shortcutChanges = changeList(
    SHORTCUT_LABELS.map(({ action, label }) => ({
      label,
      before: savedShortcuts[action],
      after: shortcuts[action],
    })),
  );

  const bibleNameCodes = [
    ...new Set([
      ...Object.keys(savedSettings.bibleShortNames),
      ...Object.keys(settings.bibleShortNames),
    ]),
  ];
  const bibleNameChanges = changeList(
    bibleNameCodes.map((code) => ({
      label:
        bibleTranslations.find((translation) => translation.code === code)?.name ??
        `Translation ${code}`,
      before: savedSettings.bibleShortNames[code] ?? "",
      after: settings.bibleShortNames[code] ?? "",
    })),
  );

  const pageIdChanges = changeList(
    Object.entries(pageIdDraft).map(([name, value]) => ({
      label: `Page ID: ${name}`,
      before:
        Object.entries(savedSettings.pageIdShortcuts).find(
          ([key]) => key.toLowerCase() === name.toLowerCase(),
        )?.[1] ?? "",
      after: cleanPageId(value),
    })),
  );

  const gitChanges =
    savedGitForm && gitForm
      ? changeList([
          {
            label: "Auto-save",
            before: savedGitForm.autoSave,
            after: gitForm.autoSave,
          },
          {
            label: "Auto-push",
            before: savedGitForm.autoPush,
            after: gitForm.autoPush,
          },
          {
            label: "Pull interval",
            before: savedGitForm.pullIntervalSeconds,
            after: gitForm.pullIntervalSeconds,
          },
          {
            label: "Merge mode",
            before: savedGitForm.mergeMode,
            after: gitForm.mergeMode,
          },
        ])
      : [];

  return (
    <div className="config-page">
      <p className="hint">
        Team-wide settings — live navigation, default Bible, page IDs, display styling and
        background colours — sync through <code>settings/shared.json</code> in the set lists
        repository. Keyboard shortcuts, credentials, per-adapter mode choices and Git settings
        stay local to this server.
      </p>

      <nav className="help-links settings-quick-links" aria-label="Settings sections">
        {SETTINGS_QUICK_LINKS.filter(
          (link) =>
            (link.id !== "settings-obs" || obsEnabled) &&
            (link.id !== "settings-av-bridge" || avBridgeEnabled) &&
            (link.id !== "settings-x32" || x32Enabled) &&
            (link.id !== "settings-security" || sslEnabled !== null) &&
            (link.id !== "settings-layout" || Boolean(layoutEditor?.draft)),
        ).map((link) => (
          <a
            key={link.id}
            className="button ghost small"
            href={`#${link.id}`}
            title={`Jump to ${link.label.toLowerCase()}`}
          >
            {link.label}
          </a>
        ))}
      </nav>

      <div id="settings-account">
        <AccountPanel user={user} notify={notify} />
      </div>

      {user.role === "admin" && layoutEditor?.draft && (
        <LayoutSettingsPanel
          layout={layoutEditor.layout}
          draft={layoutEditor.draft}
          notify={notify}
          onSaved={layoutEditor.onSaved}
          onDiscard={layoutEditor.onDiscard}
        />
      )}

      <ReadOnlyFieldset>
        {user.role === "admin" && (
          <section className="panel" id="settings-adapters">
            <div className="panel-heading">
              <div>
                <h2>External adapters</h2>
                <p className="muted">
                  Choose whether each integration is off, uses this server&apos;s local
                  configuration, or follows shared team configuration. Only administrators can
                  change these modes.
                </p>
              </div>
              {savingAdapters && <span className="muted">Saving…</span>}
            </div>
            <div className="adapter-mode-list">
              {(
                [
                  {
                    key: "songSelect",
                    label: "SongSelect",
                    description:
                      "Local account credentials and drop-folder watcher. Shared mode shares availability only.",
                  },
                  {
                    key: "churchSuite",
                    label: "ChurchSuite",
                    description:
                      "Planning credentials stay local. Shared empty-item settings follow the team settings file.",
                  },
                  {
                    key: "mqtt",
                    label: "MQTT",
                    description:
                      "Local or shared broker, incoming mappings and controls. The broker password always stays local.",
                  },
                  {
                    key: "obs",
                    label: "OBS",
                    description:
                      "Local or shared obs-websocket host, page instructions and command buttons. The OBS password always stays local.",
                  },
                  {
                    key: "avBridge",
                    label: "AV Bridge",
                    description:
                      "Local or shared bridge URL for a remote vision mixer. The bridge token always stays local.",
                  },
                  {
                    key: "x32",
                    label: "X32",
                    description:
                      "Local or shared AV-WS-Bridge URL for a Behringer X32 audio desk. The bridge token always stays local.",
                  },
                  {
                    key: "midi",
                    label: "MIDI controller",
                    description:
                      "Discover generic MIDI controller events, including chords, and map them to Service Maestro API endpoints.",
                  },
                ] as const
              ).map((adapter) => (
                <div className="adapter-mode-row" key={adapter.key}>
                  <div>
                    <strong>{adapter.label}</strong>
                    <span className="muted">{adapter.description}</span>
                  </div>
                  <select
                    value={modes[adapter.key]}
                    onChange={(event) =>
                      void updateAdapter(
                        adapter.key,
                        event.target.value as AdapterMode,
                      )
                    }
                    disabled={savingAdapters}
                    title={`${adapter.label} adapter mode`}
                  >
                    <option value="off">Off</option>
                    <option value="local">Local</option>
                    <option value="shared">Shared</option>
                  </select>
                </div>
              ))}
            </div>
            <p className="hint">
              Off removes the adapter from navigation, action buttons, help and settings. Local
              uses this server&apos;s configuration. Shared reads/writes non-secret adapter
              configuration through <code>settings/shared.json</code>; credentials and permissions
              remain local. When MQTT is not off, its workspace is available under{" "}
              <strong>Menu → MQTT</strong>; when OBS is not off, its controls appear in the
              Transport and Live page.
            </p>
          </section>
        )}

        {user.role === "admin" && obsEnabled && <ObsSettingsPanel notify={notify} />}

        {user.role === "admin" && avBridgeEnabled && <AvBridgeSettingsPanel notify={notify} />}

        {user.role === "admin" && x32Enabled && <X32SettingsPanel notify={notify} />}

        {user.role === "admin" && <BrandingPanel notify={notify} />}

        <section className="panel" id="settings-openlp">
          <div className="panel-heading">
            <div>
              <h2>OpenLP database sync</h2>
              <p className="muted">
                Download an OpenLP <code>songs.sqlite</code> from a remote URL. “Download &amp; sync
                now” applies new and changed songs automatically and merges them with local edits;
                use Songs → Import from OpenLP database to review changes first.
              </p>
            </div>
            {(savingSettings || openLpSyncing) && (
              <span className="muted">{openLpSyncing ? "Syncing…" : "Saving…"}</span>
            )}
          </div>
          <label>
            Remote songs.sqlite URL
            <input
              value={openLpUrlDraft}
              onChange={(event) => setOpenLpUrlDraft(event.target.value)}
              placeholder="https://example.org/openlp/songs.sqlite"
              type="url"
            />
          </label>
          <div className="output-form-grid">
            <label>
              Username
              <input
                value={openLpUsernameDraft}
                onChange={(event) => setOpenLpUsernameDraft(event.target.value)}
                placeholder="Optional"
                autoComplete="username"
              />
            </label>
            <label>
              Password
              <input
                value={openLpPasswordDraft}
                onChange={(event) => setOpenLpPasswordDraft(event.target.value)}
                placeholder={openLpHasPassword ? "Saved — leave blank to keep" : "Optional"}
                type="password"
                autoComplete="new-password"
              />
            </label>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={openLpClearPassword}
                onChange={(event) => setOpenLpClearPassword(event.target.checked)}
                disabled={!openLpHasPassword}
              />
              Remove saved password
            </label>
          </div>
          <label>
            Ignore Church CCLI number
            <input
              value={openLpIgnoreCcliDraft}
              onChange={(event) =>
                setOpenLpIgnoreCcliDraft(event.target.value.replace(/\D+/g, ""))
              }
              placeholder="e.g. 12345"
              inputMode="numeric"
              pattern="[0-9]*"
              title="If this number appears in an OpenLP song's CCLI field, ignore that CCLI value"
            />
          </label>
          <p className="hint">
            Some OpenLP databases store the church-wide CCLI number in the song CCLI field. Enter
            that number here and it will be treated as empty for new and updated songs. You can
            paste a URL containing <code>user:password@</code>; the credentials are moved out of the
            shared URL and stored locally. Use HTTPS for authenticated downloads.
          </p>
          <div className="button-row">
            <button
              className="button"
              onClick={() => void saveOpenLpRemote()}
              disabled={savingSettings || openLpSyncing}
              title="Save this URL and the local credentials"
            >
              Save connection
            </button>
            <button
              className="button primary"
              onClick={() => void syncOpenLpNow()}
              disabled={!openLpUrlDraft.trim() || savingSettings || openLpSyncing}
              title="Download the OpenLP database and apply new and changed songs now"
            >
              {openLpSyncing ? "Syncing…" : "Download & sync now"}
            </button>
          </div>
          {openLpSyncResult && <p className="hint">{openLpSyncResult}</p>}
        </section>

        <section className="panel" id="settings-display">
          <div className="panel-heading">
            <div>
              <h2>Big Print PDF</h2>
            <p className="muted">
              Defaults for the printable song sheet. The set-list page can override text size and
              columns for a single download.
            </p>
          </div>
          <SaveButton
            label="Save PDF defaults"
            savingLabel="Saving…"
            onClick={saveSongSheetSettings}
            changes={pdfChanges}
            saving={savingSettings}
            title="Save the default font, text size and columns for song-sheet PDFs"
          />
        </div>
        <div className="song-sheet-settings-grid">
          <label>
            Font
            <select
              value={settings.songSheetFontFamily}
              onChange={(event) =>
                setSettings({
                  ...settings,
                  songSheetFontFamily: event.target.value as AppSettings["songSheetFontFamily"],
                })
              }
            >
              {SONG_SHEET_FONTS.map((font) => (
                <option key={font.id} value={font.id}>
                  {font.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Text size
            <input
              type="number"
              min={8}
              max={28}
              value={settings.songSheetFontSize}
              onChange={(event) =>
                setSettings({
                  ...settings,
                  songSheetFontSize: Math.max(
                    8,
                    Math.min(28, Number(event.target.value) || 15),
                  ),
                })
              }
            />
          </label>
          <label>
            Columns
            <select
              value={settings.songSheetColumns}
              onChange={(event) =>
                setSettings({ ...settings, songSheetColumns: Number(event.target.value) })
              }
            >
              <option value={1}>1 column</option>
              <option value={2}>2 columns</option>
              <option value={3}>3 columns</option>
            </select>
          </label>
        </div>
      </section>

      {sslEnabled !== null && (
        <section
          id="settings-security"
          className={`panel ssl-status-panel ${
            !sslEnabled ? "disabled" : sslStatus?.warnings.length ? "warning" : ""
          }`}
        >
          <div className="panel-heading">
            <div>
              <h2>Control HTTPS</h2>
              <p className="muted">
                {sslEnabled
                  ? "The control interface is HTTPS-only. Display outputs remain plain HTTP on the display port."
                  : "Control HTTPS is disabled. The control interface is served over plain HTTP and must be protected by a TLS-terminating forward proxy."}
              </p>
            </div>
            <span
              className={`ssl-badge ${
                !sslEnabled ? "http-mode" : sslStatus?.selfSigned ? "self-signed" : "trusted"
              }`}
            >
              {!sslEnabled
                ? "HTTP · proxy TLS"
                : sslStatus?.source === "generated"
                  ? "Self-signed · generated"
                  : sslStatus?.selfSigned
                    ? "Self-signed · provided"
                    : "Provided certificate"}
            </span>
          </div>
          {!sslEnabled ? (
            <>
              <p className="ssl-warning">
                Never expose the control port directly while HTTPS is disabled. Put it behind a
                trusted reverse proxy that terminates HTTPS and forwards to this server.
              </p>
              <p className="hint">
                Set <code>SM_SSL_ENABLED=false</code> or <code>ssl.enabled: false</code> in the
                config file. Keep <code>SM_SECURE_COOKIES=true</code> when the browser reaches the
                proxy over HTTPS.
              </p>
            </>
          ) : sslStatus ? (
            <>
              {sslStatus.warnings.map((warning) => (
                <p key={warning} className="ssl-warning">
                  {warning}
                </p>
              ))}
              <div className="config-kv ssl-cert-details">
                <div>
                  <span className="muted">Certificate</span>
                  <code>{sslStatus.certFile}</code>
                </div>
                <div>
                  <span className="muted">Private key</span>
                  <code>{sslStatus.keyFile}</code>
                </div>
                <div>
                  <span className="muted">Valid until</span>
                  <span>{compactDateTime(sslStatus.validTo)}</span>
                </div>
                <div>
                  <span className="muted">Days remaining</span>
                  <span>{sslStatus.daysRemaining}</span>
                </div>
              </div>
              <p className="hint">
                Provide a trusted certificate as <code>cert.pem</code> and <code>key.pem</code> in{" "}
                <code>{sslStatus.sslDir}</code>, or set <code>SM_SSL_CERT_FILE</code> and{" "}
                <code>SM_SSL_KEY_FILE</code>. Restart the server after replacing certificates.
              </p>
              {sslStatus.hasLocalCa && (
                <p className="hint">
                  Devices must trust the local CA before passkeys can be registered.{" "}
                  <a className="button ghost small" href="/api/ssl/ca.crt" download>
                    Download local CA
                  </a>{" "}
                  and install it on each device. On the local network it can also be downloaded from{" "}
                  <code>/display/ca.crt</code> on the display port.
                </p>
              )}
            </>
          ) : (
            <p className="muted">Loading certificate status…</p>
          )}
        </section>
      )}

      <section className="panel" id="settings-musicians-listener">
        <div className="panel-heading">
          <div>
            <h2>Musicians listener</h2>
            <p className="muted">
              Optional dedicated port that serves only the musicians view. Requests to{" "}
              <code>/</code> redirect to <code>/musicians</code>; other control pages are not
              available.
            </p>
          </div>
          <SaveButton
            label="Save listener"
            savingLabel="Saving…"
            onClick={() => void saveMusiciansListenerSettings()}
            changes={changeList([
              {
                label: "Musicians listener enabled",
                before: savedSettings.musiciansListenerEnabled,
                after: settings.musiciansListenerEnabled,
              },
              {
                label: "Musicians listener port",
                before: savedSettings.musiciansListenerPort,
                after: settings.musiciansListenerPort,
              },
              {
                label: "Musicians listener protocol",
                before: savedSettings.musiciansListenerProtocol,
                after: settings.musiciansListenerProtocol,
              },
            ])}
            saving={savingSettings}
            title="Save the musicians listener options and apply them now"
          />
        </div>
        <div className="output-form-grid">
          <label className="checkbox output-checkbox">
            <input
              type="checkbox"
              checked={settings.musiciansListenerEnabled}
              onChange={(event) =>
                setSettings({ ...settings, musiciansListenerEnabled: event.target.checked })
              }
            />
            Enable musicians listener
          </label>
          <label>
            Port
            <input
              type="number"
              min={1}
              max={65535}
              value={settings.musiciansListenerPort}
              onChange={(event) =>
                setSettings({
                  ...settings,
                  musiciansListenerPort: Math.max(
                    1,
                    Math.min(65535, Number(event.target.value) || 1),
                  ),
                })
              }
            />
          </label>
          <label>
            Protocol
            <select
              value={settings.musiciansListenerProtocol}
              onChange={(event) =>
                setSettings({
                  ...settings,
                  musiciansListenerProtocol: event.target
                    .value as AppSettings["musiciansListenerProtocol"],
                })
              }
            >
              <option value="https">HTTPS (plain HTTP redirects to HTTPS)</option>
              <option value="http">HTTP</option>
            </select>
          </label>
        </div>
        <p className="hint">
          {musiciansListener?.running
            ? `Running on ${musiciansListener.protocol}://<host>:${musiciansListener.port}/musicians.`
            : musiciansListener?.error
              ? `Not running: ${musiciansListener.error}`
              : settings.musiciansListenerEnabled
                ? "Not running yet."
                : "Disabled."}{" "}
          {settings.musiciansListenerProtocol === "https"
            ? "On HTTPS, plain HTTP requests to the same port are permanently redirected to HTTPS. "
            : "HTTP serves the page directly without a TLS redirect. "}
          Changes apply immediately. With Docker Compose, publish the chosen port (the default maps
          host 6113 to container 8082).
        </p>

        {user.role === "admin" && (
          <div className="musicians-links-panel">
            <div className="panel-heading">
              <div>
                <h3>Musicians quick login</h3>
                <p className="muted">
                  Create a shareable link or QR code that signs in directly to the read-only
                  musicians view. Each link uses a restricted account with read access to songs and
                  set lists only.
                </p>
              </div>
            </div>
            <div className="musicians-link-create">
              <label>
                Label
                <input
                  value={musiciansTokenLabel}
                  onChange={(event) => setMusiciansTokenLabel(event.target.value)}
                  placeholder="e.g. Sunday band"
                />
              </label>
              <label className="musicians-link-base-input">
                External URL base (optional)
                <input
                  value={musiciansTokenBaseUrl}
                  onChange={(event) => setMusiciansTokenBaseUrl(event.target.value)}
                  placeholder="https://musicians.example.org:8082"
                />
              </label>
              <label>
                Expires
                <select
                  value={musiciansTokenDays}
                  onChange={(event) => setMusiciansTokenDays(event.target.value)}
                >
                  <option value="1">1 day</option>
                  <option value="7">7 days</option>
                  <option value="30">30 days</option>
                  <option value="90">90 days</option>
                  <option value="365">1 year</option>
                  <option value="never">Never</option>
                </select>
              </label>
              <button
                type="button"
                className="button primary"
                onClick={() => void createMusiciansLoginLink()}
                disabled={musiciansTokenBusy}
                title="Create a new quick-login link for musicians"
              >
                {musiciansTokenBusy ? "Creating…" : "Create link"}
              </button>
            </div>
            <p className="hint">
              Leave the external URL base blank to use this page&apos;s origin. When set, the
              generated link and QR code use that base followed by
              <code> /auth/musicians?token=…</code>.
            </p>
            {musiciansTokens.length > 0 && (
              <div className="musicians-link-layout">
                <div className="musicians-link-list">
                  {musiciansTokens.map((token) => (
                    <div
                      key={token.id}
                      className={`musicians-link-row ${
                        token.id === selectedMusiciansToken?.id ? "selected" : ""
                      }`}
                    >
                      <button
                        type="button"
                        className="musicians-link-select"
                        onClick={() => setSelectedMusiciansTokenId(token.id)}
                        title="Show this link and QR code"
                      >
                        <strong>{token.label || "Musicians link"}</strong>
                        <span className="muted">
                          Created {compactDateTime(token.createdAt)} ·{" "}
                          {token.expiresAt
                            ? `Expires ${compactDateTime(token.expiresAt)}`
                            : "No expiry"}
                          {token.baseUrl ? ` · Base ${token.baseUrl}` : ""}
                          {token.lastUsedAt
                            ? ` · Last used ${compactDateTime(token.lastUsedAt)}`
                            : ""}
                        </span>
                      </button>
                      <button
                        type="button"
                        className="button ghost small danger-text"
                        onClick={() => void revokeMusiciansLoginLink(token)}
                        title="Revoke this link and sign out its sessions"
                      >
                        Revoke
                      </button>
                    </div>
                  ))}
                </div>
                {selectedMusiciansToken && (
                  <div className="musicians-link-detail">
                    {musiciansQrDataUrl && (
                      <img
                        className="musicians-link-qr"
                        src={musiciansQrDataUrl}
                        alt="Musicians quick-login QR code"
                      />
                    )}
                    <div className="musicians-link-url-row">
                      <input
                        value={musiciansTokenUrl}
                        readOnly
                        onFocus={(event) => event.currentTarget.select()}
                        aria-label="Musicians quick-login URL"
                      />
                      <button
                        type="button"
                        className="button small"
                        onClick={() => void copyMusiciansLoginLink()}
                        title="Copy the musicians login URL"
                      >
                        Copy
                      </button>
                      <a
                        className="button ghost small"
                        href={musiciansTokenUrl}
                        target="_blank"
                        rel="noreferrer"
                        title="Open the musicians quick-login link"
                      >
                        Open
                      </a>
                    </div>
                    <p className="hint">
                      Anyone with this URL or QR code can sign in to the read-only musicians view
                      until it expires or is revoked.
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      <section className="panel" id="settings-live">
        <div className="panel-heading">
          <div>
            <h2>Keyboard shortcuts</h2>
            <p className="muted">
              Control live output without leaving the control window. Shortcuts are ignored while
              typing in an input, textarea or select.
            </p>
          </div>
          <div className="button-row">
            <button
              className="button ghost"
              onClick={resetShortcuts}
              title="Restore the default keyboard shortcuts"
            >
              Reset defaults
            </button>
            <SaveButton
              label="Save shortcuts"
              onClick={saveShortcuts}
              changes={shortcutChanges}
              title="Save these keyboard shortcuts in this browser"
            />
          </div>
        </div>
        <div className="shortcut-grid">
          {SHORTCUT_LABELS.map(({ action, label, hint }) => (
            <div key={action} className="shortcut-row">
              <div>
                <strong>{label}</strong>
                <span className="muted">{hint}</span>
              </div>
              <input
                className="shortcut-input"
                readOnly
                value={shortcuts[action]}
                placeholder="Press a shortcut…"
                onKeyDown={(event) => captureShortcut(action, event)}
                onFocus={(event) => event.currentTarget.select()}
                title="Focus and press the key combination; Backspace/Delete clears it"
              />
            </div>
          ))}
        </div>
        <p className="hint">
          Defaults: <code>B</code> hide/show, <code>←</code>/<code>→</code> pages,{" "}
          <code>↑</code>/<code>↓</code> set-list items, <code>C</code> jump to chorus, and{" "}
          <code>1</code>–<code>9</code> jump to Verse 1–9. Press a field and then the desired key
          combination; Backspace or Delete clears it.
        </p>
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Live navigation</h2>
            <p className="muted">
              Choose what happens when page navigation reaches the first or final page of the
              current set-list item, and whether changing pages reveals a blanked output.
            </p>
          </div>
          {savingSettings && <span className="muted">Saving…</span>}
        </div>
        <label>
          At the first/final page
          <select
            value={settings.pageNavigation}
            onChange={(event) =>
              updatePageNavigation(event.target.value as AppSettings["pageNavigation"])
            }
            disabled={savingSettings}
          >
            <option value="stop">Stop at the page boundary (default)</option>
            <option value="next-item">Continue to the previous/next set-list item</option>
          </select>
        </label>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={settings.autoShowOnPageChange}
            onChange={(event) => updateAutoShowOnPageChange(event.target.checked)}
            disabled={savingSettings}
          />
          Auto show on page change
        </label>
        <p className="hint">
          When enabled, navigating to a different page or item while the output is blank reveals the
          new page automatically. “Continue” applies to the previous/next page keyboard shortcuts,
          quick controls and transport buttons. The setting is global for all operators.
        </p>
      </section>

      <section className="panel" id="settings-song-matching">
        <div className="panel-heading">
          <div>
            <h2>Song matching</h2>
            <p className="muted">
              Normalize song titles before duplicate and alternative matching. This does not change
              the titles shown in the library.
            </p>
          </div>
          <SaveButton
            label="Save filter"
            savingLabel="Saving…"
            onClick={() => void saveSongTitleFilter()}
            changes={changeList([
              {
                label: "Song title filter",
                before: savedSettings.songTitleFilter,
                after: settings.songTitleFilter,
              },
              {
                label: "Song title filter mode",
                before: savedSettings.songTitleFilterMode,
                after: settings.songTitleFilterMode,
              },
            ])}
            saving={savingSettings}
            title="Save the shared song title filter used by duplicate and alternative matching"
            className="button ghost"
            small
          />
        </div>
        <div className="output-form-grid">
          <label>
            Filter type
            <select
              value={settings.songTitleFilterMode}
              onChange={(event) =>
                setSettings({
                  ...settings,
                  songTitleFilterMode: event.target.value as AppSettings["songTitleFilterMode"],
                })
              }
            >
              <option value="text">Text — remove a title suffix</option>
              <option value="regex">Regular expression</option>
            </select>
          </label>
          <label>
            Title filter
            <input
              value={settings.songTitleFilter}
              onChange={(event) =>
                setSettings({ ...settings, songTitleFilter: event.target.value })
              }
              placeholder={
                settings.songTitleFilterMode === "regex" ? "\\s+OH$" : "OH"
              }
            />
          </label>
        </div>
        <p className="hint">
          Text mode removes the matching suffix from song titles before matching, so <code>OH</code>{" "}
          turns “Amazing Grace OH” into “Amazing Grace”. Regular expressions are applied with the
          global and case-insensitive flags; a delimited expression such as <code>/\s+OH$/i</code>{" "}
          is also accepted. The filter applies to duplicate detection and the alternative-version
          chooser.
        </p>
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Song approval</h2>
            <p className="muted">
              Control what happens when an unapproved song is added to a set list by someone
              without song-approval permission.
            </p>
          </div>
          {savingSettings && <span className="muted">Saving…</span>}
        </div>
        <label>
          Approval policy
          <select
            value={settings.songApproval}
            onChange={(event) =>
              updateSongApproval(event.target.value as AppSettings["songApproval"])
            }
            disabled={savingSettings}
          >
            <option value="not-required">Not required</option>
            <option value="warning">Warning — allow after confirmation</option>
            <option value="required">Required — block unapproved songs</option>
          </select>
        </label>
        <p className="hint">
          Users with the separate <strong>Can approve songs</strong> permission can tick
          <strong> Approved</strong> in the song editor; their username and the approval time are
          recorded. Administrators can always approve. The policy applies to adding or replacing
          songs in set lists.
        </p>
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Live preview screen</h2>
            <p className="muted">
              Choose the screen size and aspect ratio emulated by the live preview on this control
              device.
            </p>
          </div>
        </div>
        <label>
          Emulated screen
          <select
            value={previewScreenId}
            onChange={(event) => {
              const next = event.target.value as PreviewScreenId;
              setPreviewScreenId(next);
              savePreviewScreenId(next);
            }}
          >
            {PREVIEW_SCREENS.map((screen) => (
              <option key={screen.id} value={screen.id}>
                {screen.label}
              </option>
            ))}
          </select>
        </label>
        <p className="hint">
          The preview renders at this virtual resolution and is scaled down to fit the control
          panel. This makes font sizes and 16:9/16:10 layout match the real output screen. It only
          affects this browser and does not change the displays or shared settings.
        </p>
      </section>

      <section className="panel" id="settings-bible">
        <div className="panel-heading">
          <div>
            <h2>Bible</h2>
            <p className="muted">
              Choose the translation opened by default in the Bible module and when adding a Bible
              passage from a set list.
            </p>
          </div>
          {savingSettings && <span className="muted">Saving…</span>}
        </div>
        <label>
          Default Bible version
          <select
            value={settings.defaultBibleTranslation ?? ""}
            onChange={(event) => updateDefaultBibleTranslation(event.target.value)}
            disabled={savingSettings}
          >
            <option value="">First available translation</option>
            {bibleTranslations.map((translation) => (
              <option key={translation.code} value={translation.code}>
                {translation.shortName === translation.code
                  ? translation.code
                  : `${translation.shortName} (${translation.code})`}
              </option>
            ))}
          </select>
        </label>
        <p className="hint">
          If the selected version is unavailable, the first translation found in the Bible folder is
          used instead.
        </p>
        <div className="panel-heading bible-name-heading">
          <div>
            <h3>Translation short names</h3>
            <p className="muted">
              Long translation names can be shortened for the Bible module, set-list pickers and
              passage references. Leave a field empty to use the full imported name.
            </p>
          </div>
          <SaveButton
            label="Save short names"
            savingLabel="Saving…"
            onClick={() => void saveBibleShortNames()}
            changes={bibleNameChanges}
            disabled={!bibleTranslations.length}
            disabledTitle="Import a Bible translation first"
            saving={savingSettings}
            title="Save the short name for each Bible translation"
            className="button ghost"
            small
          />
        </div>
        {bibleTranslations.length ? (
          <div className="bible-name-table-wrap">
            <table className="bible-name-table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Imported name</th>
                  <th>Short name</th>
                </tr>
              </thead>
              <tbody>
                {bibleTranslations.map((translation) => (
                  <tr key={translation.code}>
                    <td>
                      <strong>{translation.code}</strong>
                    </td>
                    <td title={translation.name}>{translation.name}</td>
                    <td>
                      <input
                        value={settings.bibleShortNames[translation.code] ?? ""}
                        onChange={(event) =>
                          setBibleShortName(translation.code, event.target.value)
                        }
                        placeholder={translation.code}
                        maxLength={60}
                        title={`Short name for ${translation.name}`}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">No Bible translations found in the Bible folder.</p>
        )}
      </section>

      <section className="panel" id="settings-library">
        <div className="panel-heading">
          <div>
            <h2>Song page IDs</h2>
            <p className="muted">
              Scan the song library for section names such as “Verse 1” or “Opening Prayer”, then
              choose the compact ID used by the <strong>Simplify page IDs</strong> option. IDs never
              contain spaces; duplicate IDs get a numeric suffix within each song.
            </p>
          </div>
          <div className="button-row">
            <button
              className="button"
              onClick={() => void scanPageNames()}
              disabled={scanningPageIds}
              title="Scan all songs for distinct section/page names"
            >
              {scanningPageIds ? "Scanning…" : "Scan song database"}
            </button>
            <button
              className="button primary"
              onClick={scanPageIdFixes}
              disabled={fixingPageIds || scanningPageIds || savingSettings}
              title="Scan the song database, save the conversion table, and offer fixes for long or spaced page names"
            >
              {fixingPageIds ? "Scanning songs…" : "Fix songs"}
            </button>
            <SaveButton
              label="Save page IDs"
              savingLabel="Saving…"
              onClick={() => void savePageIdShortcuts()}
              changes={pageIdChanges}
              disabled={!pageIdNames.length}
              disabledTitle="Scan the song database first"
              saving={savingSettings}
              title="Save the short ID for each page name without changing any songs"
              className="button ghost"
            />
          </div>
        </div>
        {user.role === "admin" && (
          <>
            <div className="page-id-add-row">
              <label>
                New page name
                <input
                  value={newPageName}
                  onChange={(event) => setNewPageName(event.target.value)}
                  placeholder="e.g. Opening Prayer"
                  maxLength={120}
                />
              </label>
              <label>
                Short page ID
                <input
                  value={newPageId}
                  onChange={(event) => setNewPageId(event.target.value)}
                  placeholder="e.g. op"
                  maxLength={40}
                />
              </label>
              <button
                className="button primary"
                onClick={() => void addPageIdEntry()}
                disabled={savingSettings || !newPageName.trim() || !newPageId.trim()}
                title="Add a page name and short ID that was not found by the scan"
              >
                Add page ID
              </button>
            </div>
            <p className="hint">
              Add names manually for labels that are not in the song database yet. The shared
              conversion table will use them when songs are imported or edited later.
            </p>
          </>
        )}
        {pageIdNames.length ? (
          <div className="page-id-table-wrap">
            <table className="page-id-table">
              <thead>
                <tr>
                  <th>Page name in songs</th>
                  <th>Short page ID</th>
                </tr>
              </thead>
              <tbody>
                {pageIdNames.map((name) => (
                  <tr key={name}>
                    <td>{name}</td>
                    <td>
                      <input
                        value={pageIdValue(name)}
                        onChange={(event) => {
                          setPageIdFixes(null);
                          setPageIdDraft((current) => ({
                            ...current,
                            [name]: event.target.value,
                          }));
                        }}
                        placeholder={suggestSongPageId(name) ?? "short-id"}
                        title={`Short ID for “${name}”`}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">
            Scan the song database or add a page name manually to build the conversion table.
          </p>
        )}

        {pageIdFixes && (
          <div className="page-id-fix-preview">
            <div className="panel-heading">
              <div>
                <h3>Songs needing page ID fixes</h3>
                <p className="muted">
                  {pageIdFixes.totalSongs} songs · {pageIdFixes.totalLabels} page names to change
                </p>
              </div>
              <div className="button-row">
                <button
                  className="button primary"
                  onClick={applyPageIdFixes}
                  disabled={!pageIdFixes.totalSongs || applyingPageIdFixes}
                  title="Apply these page ID changes to the selected songs"
                >
                  {applyingPageIdFixes
                    ? "Fixing…"
                    : `Apply fixes to ${pageIdFixes.totalSongs} song${
                        pageIdFixes.totalSongs === 1 ? "" : "s"
                      }`}
                </button>
                <button
                  className="button ghost"
                  onClick={() => setPageIdFixes(null)}
                  disabled={applyingPageIdFixes}
                >
                  Cancel
                </button>
              </div>
            </div>
            {pageIdFixes.songs.length ? (
              <div className="page-id-fix-list">
                {pageIdFixes.songs.map((song) => (
                  <div key={song.songId} className="page-id-fix-row">
                    <strong>{song.title}</strong>
                    <span>
                      {song.changes
                        .map((change) => `${change.from} → ${change.to}`)
                        .join(" · ")}
                      {song.verseOrderChanged ? " · verse order" : ""}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="muted">No song labels need changing with this conversion table.</p>
            )}
          </div>
        )}
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Lowercase chords</h2>
            <p className="muted">
              Find chord roots written in lowercase, such as [c] or [am], and convert them to
              standard chord case. Standalone section labels such as [c], [v1] and [c1] are left
              unchanged.
            </p>
          </div>
          <div className="button-row">
            <button
              className="button"
              onClick={() => void scanLowercaseChords()}
              disabled={scanningLowercaseChords || applyingLowercaseChordFixes}
              title="Scan the song library for lowercase chord roots"
            >
              {scanningLowercaseChords ? "Scanning…" : "Scan lowercase chords"}
            </button>
            <button
              className="button primary"
              onClick={() => void applyLowercaseChordFixes()}
              disabled={
                !lowercaseChordFixes?.songs.length ||
                scanningLowercaseChords ||
                applyingLowercaseChordFixes
              }
              title="Rewrite the lowercase chord roots in the listed songs"
            >
              {applyingLowercaseChordFixes
                ? "Fixing…"
                : `Apply fixes${
                    lowercaseChordFixes?.songs.length
                      ? ` to ${lowercaseChordFixes.songs.length} song${
                          lowercaseChordFixes.songs.length === 1 ? "" : "s"
                        }`
                      : ""
                  }`}
            </button>
          </div>
        </div>
        {lowercaseChordFixes ? (
          lowercaseChordFixes.songs.length ? (
            <div className="page-id-fix-list">
              {lowercaseChordFixes.songs.map((song) => (
                <div key={song.songId} className="page-id-fix-row">
                  <strong>{song.title}</strong>
                  <span>
                    {song.changes
                      .map((change) => `[${change.from}] → [${change.to}] ×${change.count}`)
                      .join(" · ")}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="muted">No lowercase chords found.</p>
          )
        ) : (
          <p className="muted">
            Scan to preview lowercase chord changes before applying them.
          </p>
        )}
      </section>

      {songSelectEnabled && (
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>SongSelect drop folder</h2>
            <p className="muted">
              Point the CCLI downloader’s output folder here. New text files are imported into the
              song library automatically and recorded in the list below.
            </p>
          </div>
          <div className="button-row">
            <button
              className="button primary"
              onClick={() => scanSongselectWatch(false)}
              disabled={scanningSongselect}
              title="Scan the SongSelect drop folder for new files"
            >
              {scanningSongselect ? "Scanning…" : "Scan now"}
            </button>
            <button
              className="button ghost"
              onClick={() => scanSongselectWatch(true)}
              disabled={scanningSongselect}
              title="Re-process every file, including previously skipped or errored files"
            >
              Force rescan
            </button>
          </div>
        </div>
        {songselectWatch ? (
          <>
            <div className="config-kv">
              <div className="span-2">
                <span>Drop directory</span>
                <code>{songselectWatch.directory}</code>
              </div>
              <div>
                <span>Watcher</span>
                <strong>
                  {songselectWatch.enabled
                    ? `On · every ${songselectWatch.intervalSeconds}s`
                    : "Disabled"}
                </strong>
              </div>
              <div>
                <span>Last scan</span>
                <strong>
                  {songselectWatch.lastScanAt
                    ? compactDateTime(songselectWatch.lastScanAt)
                    : "Not yet"}
                </strong>
              </div>
              <div>
                <span>Unseen files</span>
                <strong>{songselectWatch.pendingFiles}</strong>
              </div>
              <div>
                <span>Recently processed</span>
                <strong>{songselectWatch.recent.length}</strong>
              </div>
            </div>
            {songselectWatch.lastError && (
              <p className="banner error">{songselectWatch.lastError}</p>
            )}
            {songselectWatch.recent.length > 0 && (
              <div className="songselect-watch-list">
                {songselectWatch.recent.map((file) => (
                  <div key={`${file.path}-${file.processedAt}`} className="songselect-watch-row">
                    <span className={`badge ${file.status}`}>{file.status}</span>
                    <div>
                      <strong>{file.songTitle || file.path.split("/").pop()}</strong>
                      <span className="muted">
                        {file.path}
                        {file.message ? ` · ${file.message}` : ""}
                      </span>
                    </div>
                    <time>{compactDateTime(file.processedAt)}</time>
                  </div>
                ))}
              </div>
            )}
            {songselectWatch.recent.length === 0 && (
              <p className="muted">No files have been processed yet.</p>
            )}
          </>
        ) : (
          <p className="muted">Could not read the SongSelect watcher status.</p>
        )}
        <p className="hint">
          The folder is scanned automatically every few seconds. Files stay in place; re-downloading
          the same filename updates its song. A file that matches an existing song title or CCLI
          number is skipped until you use <strong>Force rescan</strong>.
        </p>
        </section>
      )}

      {churchSuiteEnabled && (
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>ChurchSuite empty items</h2>
            <p className="muted">
              Plan object types in this list become empty set-list items during import. They have no
              pages, so their text never reaches a display; any ChurchSuite text is kept in the
              item&apos;s notes.
            </p>
          </div>
          {savingSettings && <span className="muted">Saving…</span>}
        </div>
        <div className="churchsuite-empty-add">
          <input
            value={emptyType}
            onChange={(event) => setEmptyType(event.target.value)}
            placeholder="ChurchSuite object type, e.g. Welcome"
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                addEmptyType();
              }
            }}
          />
          <button
            className="button primary"
            onClick={addEmptyType}
            disabled={!emptyType.trim() || savingSettings}
            title="Add this ChurchSuite plan object type to the empty-item list"
          >
            Add type
          </button>
        </div>
        <div className="churchsuite-empty-list">
          {settings.churchsuiteEmptyTypes.map((type) => (
            <span key={type} className="churchsuite-empty-chip">
              {type}
              <button
                type="button"
                onClick={() => removeEmptyType(type)}
                title={`Remove “${type}” from the empty-item list`}
                aria-label={`Remove ${type} from the empty-item list`}
              >
                ×
              </button>
            </span>
          ))}
          {!settings.churchsuiteEmptyTypes.length && (
            <span className="muted">No empty-item types configured.</span>
          )}
        </div>
          <p className="hint">
            Defaults: {DEFAULT_CHURCHSUITE_EMPTY_TYPES.join(", ")}.
          </p>
        </section>
      )}

      <section className="panel" id="settings-fonts">
        <div className="panel-heading">
          <div>
            <h2>Fonts</h2>
            <p className="muted">
              Import Google Fonts by family name or CSS URL. Font files are cached in{" "}
              <code>/data/fonts</code> and become available in the Live display config.
            </p>
          </div>
          <div className="font-heading-actions">
            <span className="muted">
              {fonts.filter((font) => font.source === "google").length} downloaded ·{" "}
              {fonts.filter((font) => font.source === "local").length} local ·{" "}
              {sharedFonts.length} shared
              {missingFonts.length ? ` · ${missingFonts.length} missing` : ""}
            </span>
            <button
              className="button primary small"
              onClick={downloadMissingFonts}
              disabled={!missingFonts.length || downloadingMissing}
              title="Download every font listed in the shared settings file that is missing on this server"
            >
              {downloadingMissing
                ? "Downloading…"
                : `Download missing${missingFonts.length ? ` (${missingFonts.length})` : ""}`}
            </button>
          </div>
        </div>

        <div className="font-import">
          <label>
            Google Fonts family
            <input
              value={family}
              onChange={(event) => setFamily(event.target.value)}
              placeholder="e.g. Inter, Lora, Source Sans 3"
            />
          </label>
          <label>
            …or CSS URL
            <input
              value={cssUrl}
              onChange={(event) => setCssUrl(event.target.value)}
              placeholder="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&display=swap"
            />
          </label>
          <button
            className="button primary"
            onClick={importFont}
            disabled={importing || (!family.trim() && !cssUrl.trim())}
            title="Download and cache the specified Google font for offline displays"
          >
            {importing ? "Importing…" : "Import font"}
          </button>
        </div>
        <p className="hint">
          Only <code>fonts.googleapis.com</code> CSS URLs are accepted. The import downloads the
          actual font files, so displays keep working without internet access. Font files placed
          directly in <code>/data/fonts</code> are detected automatically and listed as local. Team
          settings and downloaded Google font names are shared through{" "}
          <code>settings/shared.json</code> in the set lists repository.
        </p>

        <div className="font-list">
          {missingFonts.map((font) => (
            <div key={`shared-${font.id}`} className="font-row missing">
              <div>
                <strong>{font.label}</strong>
                <span className="muted">Shared · not downloaded on this server</span>
              </div>
              <code>{font.family}</code>
              <button
                className="button primary small"
                onClick={() => downloadSharedFont(font)}
                disabled={downloadingMissing || Boolean(downloadingFontId)}
                title={`Download “${font.label}” on this server`}
              >
                {downloadingFontId === font.id ? "Downloading…" : "Download"}
              </button>
            </div>
          ))}
          {fonts.map((font) => (
            <div key={font.id} className="font-row">
              <div>
                <strong>{font.label}</strong>
                <span className="muted">
                  {font.source === "google"
                    ? "Google Fonts · cached"
                    : font.source === "local"
                      ? "Local file · detected"
                      : "Built in"}
                  {font.importedAt ? ` · ${compactDateTime(font.importedAt)}` : ""}
                </span>
              </div>
              <code>{font.family}</code>
              {font.source === "google" && (
                <button
                  className="button ghost small danger-text"
                  onClick={() => removeFont(font)}
                  title={`Remove the cached font “${font.label}”`}
                >
                  Remove
                </button>
              )}
            </div>
          ))}
          {!loadingFonts && !fonts.length && !missingFonts.length && (
            <p className="muted">No fonts available.</p>
          )}
        </div>
      </section>

      {churchSuiteEnabled && (
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>ChurchSuite</h2>
            <p className="muted">
              Planning credentials are read from the container environment. Secrets are never stored
              in the database or exposed to the browser.
            </p>
          </div>
          <button
            className="button"
            onClick={testChurchsuite}
            disabled={testing}
            title="Test the configured ChurchSuite credentials and API access"
          >
            {testing ? "Testing…" : "Test connection"}
          </button>
        </div>
        {churchsuite ? (
          <div className="config-kv">
            <div>
              <span>Configured</span>
              <strong>{churchsuite.configured ? "Yes" : "No"}</strong>
            </div>
            <div>
              <span>Token endpoint</span>
              <code>{churchsuite.tokenUrl}</code>
            </div>
            <div>
              <span>API base</span>
              <code>{churchsuite.apiUrl}</code>
            </div>
            <div>
              <span>Scopes</span>
              <code>{churchsuite.scopes}</code>
            </div>
          </div>
        ) : (
          <p className="muted">Could not read ChurchSuite status.</p>
        )}
        {testResult && <pre className="config-result">{testResult}</pre>}
          <p className="hint">
            Set <code>SM_CHURCHSUITE_CLIENT_ID</code> and{" "}
            <code>SM_CHURCHSUITE_CLIENT_SECRET</code> in the project&apos;s <code>.env</code> file
            next to <code>compose.yaml</code>, then restart the container.
          </p>
        </section>
      )}

      <section className="panel" id="settings-system">
        <div className="panel-heading">
          <div>
            <h2>Git repositories</h2>
            <p className="muted">
              Status of the local songs, set-list, Bible and template repositories.
            </p>
          </div>
          <div className="button-row">
            <button
              className="button ghost"
              onClick={syncGitNow}
              disabled={gitSyncing || !git?.enabled}
              title="Pull the configured Git repositories and reload their data"
            >
              {gitSyncing ? "Syncing…" : "Pull / sync now"}
            </button>
            <button
              className="button"
              onClick={exportGitNow}
              disabled={gitExporting || !git?.enabled}
              title="Write songs and set lists to Git and push to the remote"
            >
              {gitExporting ? "Exporting…" : "Export & push"}
            </button>
          </div>
        </div>

        {git?.repositories.some((repo) => repo.conflict) && (
          <div className="banner warning git-conflict-banner">
            <strong>Git conflicts detected.</strong> Resolve the listed files or pull/merge the
            remote changes before pushing again. Local commits are preserved.
          </div>
        )}

        {!git ? (
          <p className="muted">Could not read Git status.</p>
        ) : !git.enabled ? (
          <p className="muted">Git persistence is disabled for this deployment.</p>
        ) : (
          <>
            {gitForm && (
              <>
                <div className="git-settings-grid">
                  <label className="checkbox">
                    <input
                      type="checkbox"
                      checked={gitForm.autoSave}
                      onChange={(event) =>
                        setGitForm({ ...gitForm, autoSave: event.target.checked })
                      }
                    />
                    Auto-commit changes
                  </label>
                  <label className="checkbox">
                    <input
                      type="checkbox"
                      checked={gitForm.autoPush}
                      onChange={(event) =>
                        setGitForm({ ...gitForm, autoPush: event.target.checked })
                      }
                    />
                    Auto-push after commit
                  </label>
                  <label>
                    Pull interval (seconds)
                    <input
                      type="number"
                      min={0}
                      max={86400}
                      value={gitForm.pullIntervalSeconds}
                      onChange={(event) =>
                        setGitForm({
                          ...gitForm,
                          pullIntervalSeconds: Math.max(0, Number(event.target.value) || 0),
                        })
                      }
                    />
                  </label>
                  <label>
                    Remote divergence
                    <select
                      value={gitForm.mergeMode}
                      onChange={(event) =>
                        setGitForm({
                          ...gitForm,
                          mergeMode: event.target.value as GitSettings["mergeMode"],
                        })
                      }
                    >
                      <option value="ff-only">Fast-forward only (stop on divergence)</option>
                      <option value="merge">Pull and merge</option>
                    </select>
                  </label>
                  <SaveButton
                    label="Save Git settings"
                    savingLabel="Saving…"
                    onClick={saveGit}
                    changes={gitChanges}
                    saving={gitSaving}
                    title="Save runtime Git automation settings"
                  />
                </div>
                <p className="hint">
                  Pull interval <code>0</code> disables automatic pulls. “Pull and merge” attempts a
                  normal Git merge when the local and remote branches have diverged. Auto-commit
                  controls whether songs/set lists are written when edited.
                </p>
              </>
            )}

            <details className="git-config-vars">
              <summary>Repository configuration variables</summary>
              <p className="hint">
                Repository paths, remotes and branches are configured through the container
                environment or <code>SM_CONFIG_FILE</code>. Remote secrets can be mounted and read
                from <code>_FILE</code> variables; never commit tokens or SSH keys. The runtime
                auto-commit/auto-push/pull/merge options above are stored in SQLite and override the
                environment defaults.
              </p>
              <div className="git-config-grid">
                <div>
                  <strong>Songs</strong>
                  <code>SM_GIT_SONGS_PATH</code>
                  <code>SM_GIT_SONGS_REMOTE</code>
                  <code>SM_GIT_SONGS_REMOTE_FILE</code>
                  <code>SM_GIT_SONGS_BRANCH</code>
                </div>
                <div>
                  <strong>Set lists</strong>
                  <code>SM_GIT_SETLISTS_PATH</code>
                  <code>SM_GIT_SETLISTS_REMOTE</code>
                  <code>SM_GIT_SETLISTS_REMOTE_FILE</code>
                  <code>SM_GIT_SETLISTS_BRANCH</code>
                </div>
                <div>
                  <strong>Bibles</strong>
                  <code>SM_GIT_BIBLES_PATH</code>
                  <code>SM_GIT_BIBLES_REMOTE</code>
                  <code>SM_GIT_BIBLES_REMOTE_FILE</code>
                  <code>SM_GIT_BIBLES_BRANCH</code>
                  <code>SM_GIT_BIBLES_OPTIONAL</code>
                  <code>SM_GIT_BIBLES_LFS</code>
                </div>
                <div>
                  <strong>Templates</strong>
                  <code>SM_GIT_TEMPLATES_PATH</code>
                  <code>SM_GIT_TEMPLATES_REMOTE</code>
                  <code>SM_GIT_TEMPLATES_REMOTE_FILE</code>
                  <code>SM_GIT_TEMPLATES_BRANCH</code>
                </div>
              </div>
              <p className="hint">
                Global: <code>SM_GIT_ENABLED</code>, <code>SM_GIT_AUTO_SAVE</code>,{" "}
                <code>SM_GIT_AUTO_PUSH</code>, <code>SM_GIT_PULL_INTERVAL</code>,{" "}
                <code>SM_GIT_SSH_KEY_FILE</code>, <code>SM_GIT_KNOWN_HOSTS_FILE</code>. YAML
                equivalent: <code>git.repositories.&lt;name&gt;.path/remote/branch</code> and{" "}
                <code>git.repositories.&lt;name&gt;.optional/lfs</code>.
              </p>
            </details>

            <div className="git-repo-list">
              {git.repositories.map((repo) => (
                <div key={repo.name} className="git-repo-row">
                  <div>
                    <strong>{repo.name}</strong>
                    <span className="muted">
                      {repo.remote ? repo.remote : "Local only"} · branch {repo.branch}
                      {repo.optional ? " · optional" : ""}
                    </span>
                  </div>
                  <div className="git-repo-meta">
                    <span>Last pull: {repo.lastPullAt ? compactDateTime(repo.lastPullAt) : "never"}</span>
                    <span>Last push: {repo.lastPushAt ? compactDateTime(repo.lastPushAt) : "never"}</span>
                    {repo.nextPushRetryAt && (
                      <span>
                        Retry: {compactDateTime(repo.nextPushRetryAt)}
                        {repo.pushAttempts > 1 ? ` (attempt ${repo.pushAttempts})` : ""}
                      </span>
                    )}
                    {repo.localCommit && <span>Commit: {repo.localCommit.slice(0, 10)}</span>}
                  </div>
                  {repo.error ? (
                    <span className="git-repo-error">{repo.error}</span>
                  ) : (
                    <span className="git-repo-ok">OK</span>
                  )}
                  {repo.conflict && (
                    <details className="git-conflict">
                      <summary>
                        {repo.conflict.kind === "push" ? "Push conflict" : "Pull conflict"} ·{" "}
                        {repo.conflict.paths.length} changed path
                        {repo.conflict.paths.length === 1 ? "" : "s"}
                      </summary>
                      <p className="hint">{repo.conflict.message}</p>
                      {repo.conflict.paths.length > 0 && (
                        <ul className="git-conflict-paths">
                          {repo.conflict.paths.map((item) => (
                            <li key={item}>
                              <code>{item}</code>
                            </li>
                          ))}
                        </ul>
                      )}
                      <p className="hint">
                        Local {repo.conflict.localCommit?.slice(0, 10) ?? "?"} · remote{" "}
                        {repo.conflict.remoteCommit?.slice(0, 10) ?? "?"}. Pull/merge first, then
                        retry the push once the listed files are resolved.
                      </p>
                      <div className="button-row git-conflict-actions">
                        <button
                          type="button"
                          className="button ghost small"
                          onClick={() => void pullGitRepoNow(repo.name)}
                          disabled={gitRepoBusy === repo.name}
                          title={`Pull and merge the ${repo.name} repository`}
                        >
                          {gitRepoBusy === repo.name ? "Working…" : "Pull / merge"}
                        </button>
                        <button
                          type="button"
                          className="button ghost small"
                          onClick={() => void pushGitRepoNow(repo.name)}
                          disabled={gitRepoBusy === repo.name}
                          title={`Retry pushing the ${repo.name} repository`}
                        >
                          Retry push
                        </button>
                        {(repo.name === "setlists" || repo.name === "songs") &&
                          repo.conflict.kind === "push" && (
                            <button
                              type="button"
                              className="button ghost small"
                              onClick={() => void createConflictCopies(repo.name)}
                              disabled={gitRepoBusy === repo.name}
                              title="Copy local entries, take remote versions for the originals, merge and retry the push"
                            >
                              Create conflict copies
                            </button>
                          )}
                        {(repo.name === "setlists" || repo.name === "songs") &&
                          repo.conflict.kind === "push" &&
                          repo.conflict.paths.length > 0 &&
                          repo.conflict.paths.every((entry) =>
                            repo.name === "songs"
                              ? entry.startsWith("assets/")
                              : entry.startsWith("settings/") ||
                                entry.startsWith("tarp/"),
                          ) && (
                            <button
                              type="button"
                              className="button ghost small"
                              onClick={() => void takeRemoteSharedFiles(repo.name)}
                              disabled={gitRepoBusy === repo.name}
                              title="Take the remote versions of conflicting shared settings and Tarp files"
                            >
                              Take remote shared files
                            </button>
                          )}
                        {repo.remote && (
                          <button
                            type="button"
                            className="button danger small"
                            onClick={() => void discardGitLocal(repo.name)}
                            disabled={gitRepoBusy === repo.name}
                            title={`Discard local commits and reset ${repo.name} to the remote branch`}
                          >
                            Discard local &amp; pull remote
                          </button>
                        )}
                      </div>
                    </details>
                  )}
                </div>
              ))}
              {!git.repositories.length && <p className="muted">No Git repositories initialised.</p>}
            </div>
          </>
        )}
      </section>
      </ReadOnlyFieldset>
    </div>
  );
}
