import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/browser";
import type {
  ActivityPage,
  AdapterPlacements,
  AppSettings,
  ArchivesData,
  BackgroundAsset,
  BackgroundColors,
  BackgroundInput,
  BibleBook,
  StingerAsset,
  VideoAsset,
  VideoConversionJob,
  StingerInput,
  BiblePassage,
  BibleTranslationInfo,
  BrandingSettings,
  ChurchSuiteImportReport,
  ChurchSuitePlanPreview,
  ChurchSuitePlanSummary,
  ChurchSuiteSyncPreview,
  ChordProFilePreview,
  ControlTlsReport,
  DashboardLayout,
  DisplayConfig,
  DisplayOutput,
  DisplayOutputEntry,
  DisplayOutputScope,
  DisplayViewLink,
  ExternalLinkSearchProvider,
  ExternalLinkSearchSuggestion,
  FontDownloadReport,
  FontLibraryStatus,
  FontOption,
  GitConflict,
  GitSettings,
  GitStatus,
  ImageAsset,
  IntegrationSettings,
  LayoutConfig,
  LayoutState,
  LiveState,
  ModulePermissions,
  MixerMaestroGrants,
  MusiciansListenerStatus,
  MusiciansLoginToken,
  MqttPublicControl,
  ObsPublicControl,
  ObsSceneList,
  ObsSettings,
  ObsSettingsInput,
  ObsSourceOverride,
  ObsStatus,
  OpenLpApplyReport,
  OpenLpRemoteInfo,
  OpenLpScan,
  OpenLpSyncResult,
  MqttSettings,
  MqttSettingsInput,
  MqttStatus,
  MidiDeviceInfo,
  MidiSettings,
  MidiSettingsInput,
  MidiStatus,
  PasskeySummary,
  PublicUser,
  ReportExportFormat,
  Role,
  SetlistDetail,
  SetlistImportPreview,
  SetlistImportReport,
  SetlistRevisionDetail,
  SetlistRevisionInfo,
  SetlistRevisionRevertReport,
  SetlistSummary,
  SiteCredentialInput,
  SiteScraperImportResult,
  SiteScraperProviderSummary,
  SiteScraperSearchResult,
  SiteScraperSongUpdateCheck,
  Song,
  SongVersion,
  SongAlternative,
  SongDuplicateGroup,
  SongAsset,
  SongHistory,
  SongImportReport,
  SongImportScan,
  SongFullscreenPreviewInput,
  SongImportDecision,
  SongLowercaseChordFixScan,
  SongPageIdFixScan,
  SongSelectWatchReport,
  SongSelectWatchStatus,
  SongUsageReport,
  AvBridgeCommand,
  AvBridgeSettings,
  AvBridgeSettingsInput,
  AvBridgeStatus,
  X32Command,
  X32Settings,
  X32SettingsInput,
  X32Status,
  SongVerseOrder,
  SystemInfo,
  TarpPage,
  TarpPageInput,
  TarpPresentationDetail,
  TarpPresentationInput,
  TarpPresentationSummary,
  TarpTheme,
  TarpThemeInput,
  UserManagementEntry,
} from "@sm/shared";
import { sortSetlistsForSelection } from "./service-date";

export class ApiError extends Error {
  status: number;
  issues?: unknown;
  code?: string;
  details?: unknown;
  constructor(
    status: number,
    message: string,
    issues?: unknown,
    code?: string,
    details?: unknown,
  ) {
    super(message);
    this.status = status;
    this.issues = issues;
    this.code = code;
    this.details = details;
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const response = await fetch(path, {
    ...options,
    headers,
    credentials: "include",
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) {
    throw new ApiError(
      response.status,
      data?.error ?? response.statusText,
      data?.issues,
      data?.code,
      data,
    );
  }
  return data as T;
}

export type SetlistMediaType =
  | "default"
  | "vocal"
  | "chords"
  | "lead"
  | "score"
  | "tab";

export type SetlistSheetFormat = "pdf" | "docx" | "odf";

interface SetlistPdfOptions {
  fontSize?: number;
  columns?: number;
  orientation?: "portrait" | "landscape" | "booklet";
  chordsOnly?: boolean;
  mediaType?: "vocal" | "lead" | "score" | "tab";
  format?: SetlistSheetFormat;
  boldText?: boolean;
  chorusItalic?: boolean;
}

async function downloadSetlistPdf(
  id: string,
  file: "songs.pdf" | "chords.pdf" | "media.pdf",
  fallbackFilename: string,
  options: SetlistPdfOptions = {},
): Promise<{ blob: Blob; filename: string }> {
  const params = new URLSearchParams();
  if (options.fontSize !== undefined) params.set("fontSize", String(options.fontSize));
  if (options.columns !== undefined) params.set("columns", String(options.columns));
  if (options.orientation !== undefined) params.set("orientation", options.orientation);
  if (options.chordsOnly !== undefined) params.set("chordsOnly", String(options.chordsOnly));
  if (options.mediaType !== undefined) params.set("type", options.mediaType);
  if (options.boldText !== undefined) params.set("bold", String(options.boldText));
  if (options.chorusItalic !== undefined) params.set("chorusItalic", String(options.chorusItalic));
  const format = options.format ?? "pdf";
  const path =
    format === "pdf" || file === "media.pdf" ? file : file.replace(/\.pdf$/, `.${format}`);
  const response = await fetch(`/api/setlists/${id}/${path}${params.size ? `?${params}` : ""}`, {
    credentials: "include",
  });
  if (!response.ok) {
    let message = response.statusText;
    try {
      const data = (await response.json()) as { error?: string };
      if (data.error) message = data.error;
    } catch {
      // Keep the HTTP status text when the error body is not JSON.
    }
    throw new ApiError(response.status, message);
  }
  const disposition = response.headers.get("content-disposition") ?? "";
  const match = disposition.match(/filename="?([^";]+)"?/i);
  return {
    blob: await response.blob(),
    filename: match?.[1] ?? fallbackFilename,
  };
}

export const api = {
  login: (username: string, password: string) =>
    request<{ user: PublicUser }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),
  logout: () => request<{ ok: true }>("/api/auth/logout", { method: "POST" }),
  me: () => request<{ user: PublicUser | null }>("/api/auth/me"),
  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ ok: true }>("/api/auth/password", {
      method: "POST",
      body: JSON.stringify({ currentPassword, newPassword }),
    }),
  passkeyLoginOptions: (username: string) =>
    request<{ options: PublicKeyCredentialRequestOptionsJSON }>("/api/auth/passkey/login/options", {
      method: "POST",
      body: JSON.stringify({ username }),
    }),
  passkeyLoginVerify: (username: string, response: AuthenticationResponseJSON) =>
    request<{ user: PublicUser }>("/api/auth/passkey/login/verify", {
      method: "POST",
      body: JSON.stringify({ username, response }),
    }),
  passkeys: () => request<{ passkeys: PasskeySummary[] }>("/api/auth/passkeys"),
  passkeyRegistrationOptions: () =>
    request<{ options: PublicKeyCredentialCreationOptionsJSON }>("/api/auth/passkeys/options", {
      method: "POST",
    }),
  verifyPasskeyRegistration: (response: RegistrationResponseJSON, name?: string) =>
    request<{ passkey: PasskeySummary }>("/api/auth/passkeys/verify", {
      method: "POST",
      body: JSON.stringify({ response, name }),
    }),
  deletePasskey: (id: string) =>
    request<{ ok: true }>(`/api/auth/passkeys/${id}`, { method: "DELETE" }),
  musiciansLoginTokens: () =>
    request<{ tokens: MusiciansLoginToken[] }>("/api/auth/musicians-tokens"),
  createMusiciansLoginToken: (payload: {
    label?: string | null;
    baseUrl?: string | null;
    expiresInDays?: number | null;
  }) =>
    request<{ token: MusiciansLoginToken }>("/api/auth/musicians-tokens", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  revokeMusiciansLoginToken: (id: string) =>
    request<{ ok: true }>(`/api/auth/musicians-tokens/${id}`, { method: "DELETE" }),

  users: () => request<{ users: UserManagementEntry[] }>("/api/users"),
  createUser: (payload: {
    username: string;
    password: string;
    role: Role;
    permissions: ModulePermissions;
    readPermissions: ModulePermissions;
    songApproval?: boolean;
    mustChangePassword?: boolean;
    mixerMaestro?: MixerMaestroGrants | null;
  }) =>
    request<{ user: UserManagementEntry }>("/api/users", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateUser: (
    id: string,
    payload: {
      username?: string;
      role?: Role;
      permissions?: ModulePermissions;
      readPermissions?: ModulePermissions;
      songApproval?: boolean;
      mustChangePassword?: boolean;
      mixerMaestro?: MixerMaestroGrants | null;
    },
  ) =>
    request<{ user: UserManagementEntry }>(`/api/users/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  resetUserPassword: (id: string, password: string) =>
    request<{ ok: true }>(`/api/users/${id}/password`, {
      method: "POST",
      body: JSON.stringify({ password }),
    }),
  deleteUser: (id: string) =>
    request<{ ok: true }>(`/api/users/${id}`, { method: "DELETE" }),
  activity: (options: {
    limit?: number;
    offset?: number;
    module?: string;
    userId?: string;
    q?: string;
  } = {}) => {
    const params = new URLSearchParams();
    if (options.limit !== undefined) params.set("limit", String(options.limit));
    if (options.offset !== undefined) params.set("offset", String(options.offset));
    if (options.module) params.set("module", options.module);
    if (options.userId) params.set("userId", options.userId);
    if (options.q) params.set("q", options.q);
    return request<ActivityPage>(`/api/activity${params.size ? `?${params}` : ""}`);
  },
  activityExport: async (options: {
    module?: string;
    userId?: string;
    q?: string;
  } = {}): Promise<{ blob: Blob; filename: string }> => {
    const params = new URLSearchParams();
    if (options.module) params.set("module", options.module);
    if (options.userId) params.set("userId", options.userId);
    if (options.q) params.set("q", options.q);
    const response = await fetch(`/api/activity/export${params.size ? `?${params}` : ""}`, {
      credentials: "include",
    });
    if (!response.ok) {
      const text = await response.text();
      let data: { error?: string } | null = null;
      try {
        data = text ? (JSON.parse(text) as { error?: string }) : null;
      } catch {
        // Keep the status text when the body is not JSON.
      }
      throw new ApiError(response.status, data?.error ?? response.statusText);
    }
    const disposition = response.headers.get("content-disposition") ?? "";
    const match = disposition.match(/filename="?([^";]+)"?/i);
    return {
      blob: await response.blob(),
      filename: match?.[1] ?? "service-maestro-activity.csv",
    };
  },
  activityRetention: () => request<{ retentionDays: number }>("/api/activity/retention"),
  saveActivityRetention: (retentionDays: number) =>
    request<{ retentionDays: number; deleted: number }>("/api/activity/retention", {
      method: "PUT",
      body: JSON.stringify({ retentionDays }),
    }),

  songs: (
    q = "",
    options: { limit?: number; offset?: number; summary?: boolean } = {},
  ) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (options.limit !== undefined) params.set("limit", String(options.limit));
    if (options.offset !== undefined) params.set("offset", String(options.offset));
    if (options.summary) params.set("summary", "1");
    return request<{ songs: Song[] }>(`/api/songs${params.size ? `?${params}` : ""}`);
  },
  song: (id: string) => request<{ song: Song }>(`/api/songs/${id}`),
  searchSongExternalLinks: (provider: ExternalLinkSearchProvider, q: string) =>
    request<{ suggestions: ExternalLinkSearchSuggestion[] }>(
      `/api/songs/external-links/search?provider=${encodeURIComponent(provider)}&q=${encodeURIComponent(q)}`,
    ),
  songHistory: (id: string) =>
    request<{ history: SongHistory }>(`/api/songs/${id}/history`),
  songVersions: (id: string) =>
    request<{ versions: SongVersion[] }>(`/api/songs/${id}/versions`),
  restoreSongVersion: (id: string, versionId: string) =>
    request<{ song: Song; version: SongVersion }>(
      `/api/songs/${id}/versions/${versionId}/restore`,
      { method: "POST" },
    ),
  songAlternatives: (id: string, q = "") =>
    request<{ alternatives: SongAlternative[] }>(
      `/api/songs/${id}/alternatives${q ? `?q=${encodeURIComponent(q)}` : ""}`,
    ),
  songDuplicates: () => request<{ groups: SongDuplicateGroup[] }>("/api/songs/duplicates"),
  songAlternativeGroups: () =>
    request<{ groups: SongDuplicateGroup[] }>("/api/songs/alternative-groups"),
  setSongPriority: (id: string, priority: number) =>
    request<{ song: Song }>(`/api/songs/${id}/priority`, {
      method: "PATCH",
      body: JSON.stringify({ priority }),
    }),
  markSongsDifferent: (firstId: string, secondId: string) =>
    request<{ songs: Song[] }>("/api/songs/different", {
      method: "POST",
      body: JSON.stringify({ songIds: [firstId, secondId] }),
    }),
  markSongsAlternative: (firstId: string, secondId: string) =>
    request<{ songs: Song[] }>("/api/songs/alternative", {
      method: "POST",
      body: JSON.stringify({ songIds: [firstId, secondId] }),
    }),
  unmarkSongsAlternative: (firstId: string, secondId: string) =>
    request<{ songs: Song[] }>("/api/songs/alternative/remove", {
      method: "POST",
      body: JSON.stringify({ songIds: [firstId, secondId] }),
    }),
  createSong: (payload: Partial<Song> & { approved?: boolean }) =>
    request<{ song: Song }>("/api/songs", { method: "POST", body: JSON.stringify(payload) }),
  updateSong: (id: string, payload: Partial<Song> & { approved?: boolean }) =>
    request<{ song: Song }>(`/api/songs/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  setSongApproval: (id: string, approved: boolean) =>
    request<{ song: Song }>(`/api/songs/${id}/approval`, {
      method: "PATCH",
      body: JSON.stringify({ approved }),
    }),
  deleteSong: (id: string) => request<{ ok: true }>(`/api/songs/${id}`, { method: "DELETE" }),
  deleteSongs: (ids: string[]) =>
    request<{ ok: true; deleted: number; ids: string[] }>("/api/songs/bulk-delete", {
      method: "POST",
      body: JSON.stringify({ ids }),
    }),
  archiveSong: (id: string) =>
    request<{ ok: true }>(`/api/songs/${id}/archive`, { method: "POST" }),
  archiveSongs: (ids: string[]) =>
    request<{ ok: true; archived: number; ids: string[] }>("/api/songs/bulk-archive", {
      method: "POST",
      body: JSON.stringify({ ids }),
    }),
  songPageNames: () => request<{ names: string[] }>("/api/songs/page-names"),
  songPageIdFixes: () => request<SongPageIdFixScan>("/api/songs/page-id-fixes"),
  applySongPageIdFixes: (songIds?: string[]) =>
    request<{ ok: true; updated: number; ids: string[] }>("/api/songs/page-id-fixes/apply", {
      method: "POST",
      body: JSON.stringify(songIds ? { songIds } : {}),
    }),
  songLowercaseChordFixes: () =>
    request<SongLowercaseChordFixScan>("/api/songs/lowercase-chord-fixes"),
  applySongLowercaseChordFixes: (songIds?: string[]) =>
    request<{ ok: true; updated: number; ids: string[] }>(
      "/api/songs/lowercase-chord-fixes/apply",
      {
        method: "POST",
        body: JSON.stringify(songIds ? { songIds } : {}),
      },
    ),

  images: (q = "") =>
    request<{ root: string; images: ImageAsset[] }>(
      `/api/images${q ? `?q=${encodeURIComponent(q)}` : ""}`,
    ),
  uploadImage: async (file: File, folder: string): Promise<{ image: ImageAsset }> => {
    const form = new FormData();
    form.append("file", file);
    form.append("folder", folder);
    const response = await fetch("/api/images", {
      method: "POST",
      body: form,
      credentials: "include",
    });
    const text = await response.text();
    const data = text ? JSON.parse(text) : null;
    if (!response.ok) throw new ApiError(response.status, data?.error ?? response.statusText);
    return data;
  },
  deleteImage: (path: string) =>
    request<{ ok: true }>(`/api/images?path=${encodeURIComponent(path)}`, { method: "DELETE" }),
  videos: (q = "") =>
    request<{
      root: string;
      videos: VideoAsset[];
      conversions: VideoConversionJob[];
      ytDlp?: { available: boolean; version: string | null };
    }>(`/api/videos${q ? `?q=${encodeURIComponent(q)}` : ""}`),
  youtubeVideo: (
    url: string,
    folder: string,
    options?: { extractAudio?: boolean },
  ) =>
    request<{ video: VideoAsset }>("/api/videos/youtube", {
      method: "POST",
      body: JSON.stringify({ url, folder, extractAudio: options?.extractAudio === true }),
    }),
  startVideoConversion: (path: string) =>
    request<{ job: VideoConversionJob }>("/api/videos/convert", {
      method: "POST",
      body: JSON.stringify({ path }),
    }),
  videoConversion: (id: string) =>
    request<{ job: VideoConversionJob }>(`/api/videos/convert/${encodeURIComponent(id)}`),
  uploadVideo: async (
    file: File,
    folder: string,
    options?: { extractAudio?: boolean },
  ): Promise<{ video: VideoAsset }> => {
    const form = new FormData();
    form.append("folder", folder);
    if (options?.extractAudio) form.append("extractAudio", "1");
    form.append("file", file);
    let response: Response;
    try {
      response = await fetch("/api/videos", {
        method: "POST",
        body: form,
        credentials: "include",
        signal: AbortSignal.timeout(30 * 60 * 1000),
      });
    } catch (error) {
      if (
        error instanceof DOMException &&
        (error.name === "TimeoutError" || error.name === "AbortError")
      ) {
        throw new ApiError(408, "Media upload timed out");
      }
      throw error;
    }
    const text = await response.text();
    let data: { video?: VideoAsset; error?: string } | null = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { error: text.trim() || response.statusText };
    }
    if (!response.ok) throw new ApiError(response.status, data?.error ?? response.statusText);
    return data as { video: VideoAsset };
  },
  deleteVideo: (path: string) =>
    request<{ ok: true }>(`/api/videos?path=${encodeURIComponent(path)}`, { method: "DELETE" }),
  quickVideo: (path: string, title?: string) =>
    request<{ state: LiveState }>("/api/live/quick-video", {
      method: "POST",
      body: JSON.stringify({ path, title }),
    }),
  createVerseOrder: (songId: string, payload: { name: string; order: string }) =>
    request<{ verseOrder: SongVerseOrder }>(`/api/songs/${songId}/verse-orders`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateVerseOrder: (songId: string, id: string, payload: { name?: string; order?: string }) =>
    request<{ verseOrder: SongVerseOrder }>(`/api/songs/${songId}/verse-orders/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteVerseOrder: (songId: string, id: string) =>
    request<{ ok: true }>(`/api/songs/${songId}/verse-orders/${id}`, { method: "DELETE" }),

  fonts: () => request<FontLibraryStatus>("/api/fonts"),
  importFont: (payload: { family?: string; url?: string }) =>
    request<{ font: FontOption }>("/api/fonts/import", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  importMissingFonts: () =>
    request<FontDownloadReport>("/api/fonts/import-missing", { method: "POST" }),
  deleteFont: (id: string) => request<{ ok: true }>(`/api/fonts/${id}`, { method: "DELETE" }),

  branding: () => request<{ branding: BrandingSettings }>("/api/branding"),
  saveBranding: (navBackground: string | null) =>
    request<{ branding: BrandingSettings }>("/api/branding", {
      method: "PUT",
      body: JSON.stringify({ navBackground }),
    }),
  uploadBrandingLogo: async (file: File): Promise<{ branding: BrandingSettings }> => {
    const form = new FormData();
    form.append("file", file);
    const response = await fetch("/api/branding/logo", {
      method: "POST",
      body: form,
      credentials: "include",
    });
    const data = (await response.json().catch(() => null)) as
      | { branding?: BrandingSettings; error?: string }
      | null;
    if (!response.ok) {
      throw new ApiError(response.status, data?.error ?? "Could not upload logo");
    }
    return data as { branding: BrandingSettings };
  },
  deleteBrandingLogo: () =>
    request<{ branding: BrandingSettings }>("/api/branding/logo", { method: "DELETE" }),
  settings: () =>
    request<{ settings: AppSettings; musiciansListener: MusiciansListenerStatus }>(
      "/api/settings",
    ),
  sslStatus: () => request<ControlTlsReport>("/api/ssl/status"),
  systemInfo: () => request<SystemInfo>("/api/system/info"),
  saveSettings: (settings: AppSettings) =>
    request<{ settings: AppSettings; musiciansListener: MusiciansListenerStatus }>(
      "/api/settings",
      {
        method: "PUT",
        body: JSON.stringify(settings),
      },
    ),
  integrationSettings: () =>
    request<{
      settings: IntegrationSettings;
      placements: AdapterPlacements;
      mixerMaestroUrl: string;
    }>("/api/integrations/settings"),
  mixerMaestroAssertion: () =>
    request<{ token: string; expiresAt: string }>(
      "/api/auth/mixer-maestro/assertion",
      { method: "POST" },
    ),
  saveIntegrationSettings: (settings: IntegrationSettings) =>
    request<{ settings: IntegrationSettings }>("/api/integrations/settings", {
      method: "PUT",
      body: JSON.stringify(settings),
    }),

  mqttSettings: () =>
    request<{ settings: MqttSettings; status: MqttStatus }>("/api/mqtt/settings"),
  mqttStatus: () =>
    request<{ status: MqttStatus }>("/api/mqtt/status"),
  saveMqttSettings: (settings: MqttSettingsInput) =>
    request<{ settings: MqttSettings; status: MqttStatus }>("/api/mqtt/settings", {
      method: "PUT",
      body: JSON.stringify(settings),
    }),
  mqttControls: () =>
    request<{ controls: MqttPublicControl[] }>("/api/mqtt/controls"),
  publishMqttControl: (id: string, optionIndex?: number, value?: number) =>
    request<{ ok: true; topic: string }>(
      `/api/mqtt/controls/${encodeURIComponent(id)}/publish`,
      {
        method: "POST",
        body: JSON.stringify({
          ...(optionIndex === undefined ? {} : { optionIndex }),
          ...(value === undefined ? {} : { value }),
        }),
      },
    ),

  obsSettings: () =>
    request<{ settings: ObsSettings; status: ObsStatus }>("/api/obs/settings"),
  saveObsSettings: (settings: ObsSettingsInput) =>
    request<{ settings: ObsSettings; status: ObsStatus }>("/api/obs/settings", {
      method: "PUT",
      body: JSON.stringify(settings),
    }),
  testObsConnection: () => request<{ status: ObsStatus }>("/api/obs/test", { method: "POST" }),
  obsStatus: () => request<{ status: ObsStatus }>("/api/obs/status"),
  obsSources: () =>
    request<{ sources: string[]; status: ObsStatus }>("/api/obs/sources"),
  obsScenes: () =>
    request<{ sceneList: ObsSceneList; status: ObsStatus }>("/api/obs/scenes"),
  obsControls: () =>
    request<{
      controls: ObsPublicControl[];
      sourceOverride: ObsSourceOverride;
      status: ObsStatus;
    }>("/api/obs/controls"),
  avBridgeSettings: () =>
    request<{ settings: AvBridgeSettings; status: AvBridgeStatus }>("/api/av-bridge/settings"),
  saveAvBridgeSettings: (settings: AvBridgeSettingsInput) =>
    request<{ settings: AvBridgeSettings; status: AvBridgeStatus }>("/api/av-bridge/settings", {
      method: "PUT",
      body: JSON.stringify(settings),
    }),
  testAvBridgeConnection: () =>
    request<{ status: AvBridgeStatus }>("/api/av-bridge/test", { method: "POST" }),
  discoverAvBridgeDevices: (input: {
    connectionId?: string;
    url?: string;
    token?: string;
  }) =>
    request<{ devices: MidiDeviceInfo[] }>(
      "/api/av-bridge/discover",
      { method: "POST", body: JSON.stringify(input) },
    ),
  avBridgeStatus: () => request<{ status: AvBridgeStatus }>("/api/av-bridge/status"),
  sendAvBridgeCommand: (command: AvBridgeCommand) =>
    request<{ ok: true; status: AvBridgeStatus }>("/api/av-bridge/command", {
      method: "POST",
      body: JSON.stringify(command),
    }),
  x32Settings: () =>
    request<{ settings: X32Settings; status: X32Status }>("/api/x32/settings"),
  saveX32Settings: (settings: X32SettingsInput) =>
    request<{ settings: X32Settings; status: X32Status }>("/api/x32/settings", {
      method: "PUT",
      body: JSON.stringify(settings),
    }),
  testX32Connection: () =>
    request<{ status: X32Status }>("/api/x32/test", { method: "POST" }),
  x32Status: () => request<{ status: X32Status }>("/api/x32/status"),
  sendX32Command: (command: X32Command) =>
    request<{ ok: true; status: X32Status }>("/api/x32/command", {
      method: "POST",
      body: JSON.stringify(command),
    }),
  midiSettings: () =>
    request<{ settings: MidiSettings; status: MidiStatus }>("/api/midi/settings"),
  saveMidiSettings: (settings: MidiSettingsInput) =>
    request<{ settings: MidiSettings; status: MidiStatus }>("/api/midi/settings", {
      method: "PUT",
      body: JSON.stringify(settings),
    }),
  discoverMidiDevices: () =>
    request<{ devices: MidiDeviceInfo[] }>("/api/midi/discover"),
  midiStatus: () => request<{ status: MidiStatus }>("/api/midi/status"),
  setObsSourceName: (sourceName: string) =>
    request<{ sourceOverride: ObsSourceOverride }>("/api/obs/source-name", {
      method: "PUT",
      body: JSON.stringify({ sourceName }),
    }),
  sendObsControl: (id: string) =>
    request<{ ok: true }>(`/api/obs/controls/${encodeURIComponent(id)}/send`, {
      method: "POST",
    }),

  gitStatus: () => request<GitStatus>("/api/git/status"),
  gitConflicts: () => request<{ conflicts: GitConflict[] }>("/api/git/conflicts"),
  saveGitSettings: (settings: GitSettings) =>
    request<{ settings: GitSettings; repositories: GitStatus["repositories"] }>("/api/git/settings", {
      method: "PUT",
      body: JSON.stringify(settings),
    }),
  syncGit: () =>
    request<{ ok: true; repositories: GitStatus["repositories"] }>("/api/git/sync", {
      method: "POST",
    }),
  exportGit: () =>
    request<{ ok: true; repositories: GitStatus["repositories"] }>("/api/git/export", {
      method: "POST",
    }),
  pullGitRepo: (name: string) =>
    request<{ ok: true; repositories: GitStatus["repositories"] }>(
      `/api/git/repos/${encodeURIComponent(name)}/pull`,
      { method: "POST" },
    ),
  pushGitRepo: (name: string) =>
    request<{ ok: true; repositories: GitStatus["repositories"] }>(
      `/api/git/repos/${encodeURIComponent(name)}/push`,
      { method: "POST" },
    ),
  resolveGitConflict: (
    name: string,
    action: "pull" | "retry" | "discard-local" | "conflict-copy" | "take-remote",
  ) =>
    request<{ ok: true; repositories: GitStatus["repositories"] }>(
      `/api/git/repos/${encodeURIComponent(name)}/resolve`,
      {
        method: "POST",
        body: JSON.stringify({ action, confirm: action === "discard-local" }),
      },
    ),
  resolveGitConflictById: (
    id: string,
    action: "pull" | "retry" | "discard-local" | "conflict-copy" | "take-remote",
  ) =>
    request<{ ok: true; repositories: GitStatus["repositories"] }>(
      `/api/git/conflicts/${encodeURIComponent(id)}/resolve`,
      {
        method: "POST",
        body: JSON.stringify({ action, confirm: action === "discard-local" }),
      },
    ),

  churchsuiteStatus: () =>
    request<{
      status: {
        configured: boolean;
        tokenUrl: string;
        apiUrl: string;
        scopes: string;
        redirectUri: string;
        hasCachedToken: boolean;
      };
    }>("/api/integrations/churchsuite/status"),
  testChurchsuite: () =>
    request<{ ok: true; plans: unknown }>("/api/integrations/churchsuite/test", {
      method: "POST",
    }),
  churchsuitePlans: (query: { from?: string; to?: string; status?: string }) => {
    const params = new URLSearchParams();
    if (query.from) params.set("from", query.from);
    if (query.to) params.set("to", query.to);
    if (query.status) params.set("status", query.status);
    return request<{
      plans: {
        data: ChurchSuitePlanSummary[];
        pagination?: Record<string, unknown>;
      };
    }>(`/api/integrations/churchsuite/plans?${params.toString()}`);
  },
  songselectWatch: () =>
    request<{ status: SongSelectWatchStatus }>("/api/integrations/songselect/watch"),
  siteScrapingProviders: () =>
    request<{ providers: SiteScraperProviderSummary[] }>("/api/site-scraping/providers"),
  saveSiteCredentials: (providerId: string, input: SiteCredentialInput) =>
    request<{ provider: SiteScraperProviderSummary }>(
      `/api/site-scraping/providers/${encodeURIComponent(providerId)}/credentials`,
      { method: "PUT", body: JSON.stringify(input) },
    ),
  deleteSiteCredentials: (providerId: string) =>
    request<{ ok: true }>(
      `/api/site-scraping/providers/${encodeURIComponent(providerId)}/credentials`,
      { method: "DELETE" },
    ),
  siteScraperSearch: (providerId: string, query: string) =>
    request<{ results: SiteScraperSearchResult[] }>(
      `/api/site-scraping/providers/${encodeURIComponent(providerId)}/search?q=${encodeURIComponent(query)}`,
    ),
  siteScraperDownload: async (
    providerId: string,
    song: SiteScraperSearchResult,
    kinds: string[] = [],
  ): Promise<{ blob: Blob; filename: string }> => {
    const response = await fetch(
      `/api/site-scraping/providers/${encodeURIComponent(providerId)}/download`,
      {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          songNumber: song.songNumber,
          slug: song.slug,
          title: song.title,
          authors: song.authors,
          availableKinds: song.availableKinds,
          kinds,
        }),
      },
    );
    if (!response.ok) {
      const text = await response.text();
      let data: { error?: string } | null = null;
      try {
        data = text ? (JSON.parse(text) as { error?: string }) : null;
      } catch {
        // Keep the status text when the body is not JSON.
      }
      throw new ApiError(response.status, data?.error ?? response.statusText);
    }
    const disposition = response.headers.get("content-disposition") ?? "";
    const match = disposition.match(/filename="?([^";]+)"?/i);
    return {
      blob: await response.blob(),
      filename: match?.[1] ?? `${song.title}.zip`,
    };
  },
  siteScraperLyrics: (providerId: string, song: SiteScraperSearchResult) =>
    request<{ lyrics: string }>(
      `/api/site-scraping/providers/${encodeURIComponent(providerId)}/lyrics`,
      {
        method: "POST",
        body: JSON.stringify({
          songNumber: song.songNumber,
          slug: song.slug,
          title: song.title,
          authors: song.authors,
          availableKinds: song.availableKinds,
        }),
      },
    ),
  siteScraperImport: (
    providerId: string,
    song: SiteScraperSearchResult,
    kinds: string[] = [],
  ) =>
    request<SiteScraperImportResult>(
      `/api/site-scraping/providers/${encodeURIComponent(providerId)}/import`,
      {
        method: "POST",
        body: JSON.stringify({
          songNumber: song.songNumber,
          slug: song.slug,
          title: song.title,
          authors: song.authors,
          availableKinds: song.availableKinds,
          kinds,
        }),
      },
    ),
  siteScraperCheckUpdates: (providerId: string, songId: string) =>
    request<SiteScraperSongUpdateCheck>(
      `/api/site-scraping/providers/${encodeURIComponent(providerId)}/songs/${encodeURIComponent(songId)}/check`,
      { method: "POST" },
    ),
  siteScraperChordProForSong: (providerId: string, songId: string) =>
    request<{ preview: ChordProFilePreview }>(
      `/api/site-scraping/providers/${encodeURIComponent(providerId)}/songs/${encodeURIComponent(songId)}/chordpro`,
      { method: "POST" },
    ),
  parseChordProFile: (filename: string, content: string) =>
    request<{ preview: ChordProFilePreview }>("/api/songs/chordpro-preview", {
      method: "POST",
      body: JSON.stringify({ filename, content }),
    }),
  songFullscreenPreview: (input: SongFullscreenPreviewInput) =>
    request<{ url: string; pageCount: number }>("/api/songs/preview-fullscreen", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  setlistItemFullscreenPreview: (setlistId: string, itemId: string, transpose = 0) =>
    request<{
      pages: Array<{ index: number; section: string | null; html: string }>;
    }>(
      `/api/setlists/${encodeURIComponent(setlistId)}/items/${encodeURIComponent(itemId)}/fullscreen-preview`,
      { method: "POST", body: JSON.stringify({ transpose }) },
    ),
  setlistItemPagesPreview: (
    setlistId: string,
    itemId: string,
    payload: Record<string, unknown>,
  ) =>
    request<{
      maxLines: number;
      pageSplits: Record<string, { mode?: string; expanded?: boolean }>;
      pages: Array<{
        index: number;
        section: string | null;
        html: string;
        source?: string | null;
        split?: {
          groupIndex: number;
          pageNumber: number;
          pageCount: number;
          mode: "fill" | "balanced" | "logical";
          expanded: boolean;
          maxLines: number;
        };
      }>;
    }>(
      `/api/setlists/${encodeURIComponent(setlistId)}/items/${encodeURIComponent(itemId)}/pages-preview`,
      { method: "POST", body: JSON.stringify(payload) },
    ),
  scanSongselectWatch: (force = false) =>
    request<{ report: SongSelectWatchReport; status: SongSelectWatchStatus }>(
      "/api/integrations/songselect/watch/scan",
      { method: "POST", body: JSON.stringify({ force }) },
    ),
  churchsuitePlanPreview: (id: number) =>
    request<{ preview: ChurchSuitePlanPreview }>(
      `/api/integrations/churchsuite/plans/${id}/preview`,
    ),
  churchsuiteSyncPreview: (
    id: number,
    payload: {
      name?: string;
      serviceDate?: string;
      serviceTime?: string | null;
      songSelections?: Record<string, string>;
      bibleLayouts?: Record<string, "paragraph" | "verses">;
      includeSkipped?: number[];
    },
  ) =>
    request<{ preview: ChurchSuiteSyncPreview }>(
      `/api/integrations/churchsuite/plans/${id}/sync-preview`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),
  importChurchsuitePlan: (
    id: number,
    payload: {
      mode?: "create" | "sync";
      name?: string;
      serviceDate?: string;
      serviceTime?: string | null;
      songSelections?: Record<string, string>;
      bibleLayouts?: Record<string, "paragraph" | "verses">;
      includeSkipped?: number[];
      syncChurchSuite?: boolean;
    },
  ) =>
    request<{ report: ChurchSuiteImportReport; setlist: unknown }>(
      `/api/integrations/churchsuite/plans/${id}/import`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  songAssets: (id: string) => request<{ assets: SongAsset[] }>(`/api/songs/${id}/assets`),
  uploadAsset: async (
    songId: string,
    file: File,
    meta: { kind: string; title?: string; key?: string },
  ): Promise<{ asset: SongAsset }> => {
    const form = new FormData();
    form.append("file", file);
    form.append("kind", meta.kind);
    if (meta.title) form.append("title", meta.title);
    if (meta.key) form.append("key", meta.key);
    const response = await fetch(`/api/songs/${songId}/assets`, {
      method: "POST",
      body: form,
      credentials: "include",
    });
    const text = await response.text();
    const data = text ? JSON.parse(text) : null;
    if (!response.ok) throw new ApiError(response.status, data?.error ?? response.statusText);
    return data;
  },
  deleteAsset: (id: string) => request<{ ok: true }>(`/api/assets/${id}`, { method: "DELETE" }),

  scanImports: () => request<SongImportScan>("/api/import/scan"),
  openLpRemote: () =>
    request<OpenLpRemoteInfo>("/api/import/openlp/remote"),
  saveOpenLpRemote: (payload: {
    url: string | null;
    username?: string | null;
    password?: string;
    clearPassword?: boolean;
    ignoreChurchCcli?: string | null;
  }) =>
    request<OpenLpRemoteInfo>("/api/import/openlp/remote", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  downloadOpenLpDatabase: () =>
    request<OpenLpScan>("/api/import/openlp/download", { method: "POST" }),
  syncOpenLpDatabase: () =>
    request<OpenLpSyncResult>("/api/import/openlp/sync", { method: "POST" }),
  previewOpenLpDatabase: async (file: File) => {
    const form = new FormData();
    form.append("file", file, file.name);
    const response = await fetch("/api/import/openlp/preview", {
      method: "POST",
      body: form,
      credentials: "include",
    });
    const text = await response.text();
    const data = text ? JSON.parse(text) : null;
    if (!response.ok) {
      throw new ApiError(
        response.status,
        data?.error ?? response.statusText,
        data?.issues,
        data?.code,
        data,
      );
    }
    return data as OpenLpScan;
  },
  applyOpenLpDatabase: (
    scanId: string,
    sourceRefs: string[],
    approvedBy?: string,
  ) =>
    request<OpenLpApplyReport>("/api/import/openlp/apply", {
      method: "POST",
      body: JSON.stringify({
        scanId,
        sourceRefs,
        ...(approvedBy?.trim() ? { approvedBy: approvedBy.trim() } : {}),
      }),
    }),
  applyImports: (decisions?: SongImportDecision[], simplifyPageIds = false) =>
    request<SongImportReport>("/api/import/apply", {
      method: "POST",
      body: JSON.stringify({
        ...(decisions ? { decisions } : {}),
        ...(simplifyPageIds ? { simplifyPageIds: true } : {}),
      }),
    }),

  setlists: async () => {
    const result = await request<{ setlists: SetlistSummary[] }>("/api/setlists");
    return { setlists: sortSetlistsForSelection(result.setlists) };
  },
  setlist: (id: string) => request<{ setlist: SetlistDetail }>(`/api/setlists/${id}`),
  createSetlist: (payload: { name: string; serviceDate: string; serviceTime?: string; notes?: string }) =>
    request<{ setlist: SetlistDetail }>("/api/setlists", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateSetlist: (id: string, payload: Record<string, unknown>) =>
    request<{ setlist: SetlistDetail }>(`/api/setlists/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteSetlist: (id: string) => request<{ ok: true }>(`/api/setlists/${id}`, { method: "DELETE" }),
  deleteSetlists: (ids: string[]) =>
    request<{ ok: true; deleted: number; ids: string[] }>("/api/setlists/bulk-delete", {
      method: "POST",
      body: JSON.stringify({ ids }),
    }),
  archiveSetlist: (id: string) =>
    request<{ ok: true }>(`/api/setlists/${id}/archive`, { method: "POST" }),
  archiveSetlists: (ids: string[]) =>
    request<{ ok: true; archived: number; ids: string[] }>("/api/setlists/bulk-archive", {
      method: "POST",
      body: JSON.stringify({ ids }),
    }),
  archives: () => request<ArchivesData>("/api/archives"),
  restoreArchivedSongs: (ids: string[]) =>
    request<{ ok: true; restored: number; ids: string[] }>("/api/archives/songs/restore", {
      method: "POST",
      body: JSON.stringify({ ids }),
    }),
  deleteArchivedSongs: (ids: string[]) =>
    request<{ ok: true; deleted: number; ids: string[] }>("/api/archives/songs/delete", {
      method: "POST",
      body: JSON.stringify({ ids }),
    }),
  restoreArchivedSetlists: (ids: string[]) =>
    request<{ ok: true; restored: number; ids: string[] }>("/api/archives/setlists/restore", {
      method: "POST",
      body: JSON.stringify({ ids }),
    }),
  deleteArchivedSetlists: (ids: string[]) =>
    request<{ ok: true; deleted: number; ids: string[] }>("/api/archives/setlists/delete", {
      method: "POST",
      body: JSON.stringify({ ids }),
    }),
  archiveTarpPresentation: (id: string) =>
    request<{ ok: true }>(`/api/tarp/presentations/${id}/archive`, { method: "POST" }),
  restoreArchivedTarp: (ids: string[]) =>
    request<{ ok: true; restored: number; ids: string[] }>("/api/archives/tarp/restore", {
      method: "POST",
      body: JSON.stringify({ ids }),
    }),
  deleteArchivedTarp: (ids: string[]) =>
    request<{ ok: true; deleted: number; ids: string[] }>("/api/archives/tarp/delete", {
      method: "POST",
      body: JSON.stringify({ ids }),
    }),
  addItem: (id: string, payload: Record<string, unknown>) =>
    request<{ setlist: SetlistDetail }>(`/api/setlists/${id}/items`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  replaceSetlistSong: (
    id: string,
    itemId: string,
    songId: string,
    confirmUnapprovedSong = false,
  ) =>
    request<{ setlist: SetlistDetail }>(`/api/setlists/${id}/items/${itemId}/song`, {
      method: "PATCH",
      body: JSON.stringify({
        songId,
        ...(confirmUnapprovedSong ? { confirmUnapprovedSong: true } : {}),
      }),
    }),
  patchItem: (id: string, itemId: string, payload: Record<string, unknown>) =>
    request<{ setlist: SetlistDetail }>(`/api/setlists/${id}/items/${itemId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  saveItemToInventory: (id: string, itemId: string, payload: Record<string, unknown>) =>
    request<{ setlist: SetlistDetail }>(`/api/setlists/${id}/items/${itemId}/save-to-inventory`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  deleteItem: (id: string, itemId: string) =>
    request<{ setlist: SetlistDetail }>(`/api/setlists/${id}/items/${itemId}`, { method: "DELETE" }),
  reorder: (id: string, ids: string[]) =>
    request<{ setlist: SetlistDetail }>(`/api/setlists/${id}/reorder`, {
      method: "POST",
      body: JSON.stringify({ ids }),
    }),
  revisions: (id: string) =>
    request<{ revisions: SetlistRevisionInfo[] }>(`/api/setlists/${id}/revisions`),
  revision: (id: string, revisionId: string) =>
    request<SetlistRevisionDetail>(
      `/api/setlists/${id}/revisions/${revisionId}`,
    ),
  revertRevision: (id: string, revisionId: string) =>
    request<{ setlist: SetlistDetail; report: SetlistRevisionRevertReport }>(
      `/api/setlists/${id}/revisions/${revisionId}/revert`,
      { method: "POST" },
    ),
  publish: (id: string) =>
    request<{ revision: SetlistRevisionInfo }>(`/api/setlists/${id}/publish`, { method: "POST" }),
  exportSetlistUrl: (id: string, format: "json" | "bundle") =>
    `/api/setlists/${id}/export?format=${format}`,
  downloadSetlistSongsSheet: (id: string, options: SetlistPdfOptions = {}) =>
    downloadSetlistPdf(
      id,
      "songs.pdf",
      `service-songs.${options.format ?? "pdf"}`,
      options,
    ),
  downloadSetlistChordsSheet: (id: string, options: SetlistPdfOptions = {}) =>
    downloadSetlistPdf(
      id,
      "chords.pdf",
      `service-chords.${options.format ?? "pdf"}`,
      options,
    ),
  downloadSetlistMediaPdf: (id: string, mediaType: SetlistMediaType) => {
    if (mediaType === "default") {
      return downloadSetlistPdf(id, "songs.pdf", "service-lyrics.pdf");
    }
    if (mediaType === "chords") {
      return downloadSetlistPdf(id, "chords.pdf", "service-chords.pdf", {
        chordsOnly: false,
      });
    }
    return downloadSetlistPdf(id, "media.pdf", `service-${mediaType}.pdf`, {
      mediaType,
    });
  },
  previewSetlistImport: async (file: File): Promise<{ preview: SetlistImportPreview }> => {
    const form = new FormData();
    form.append("file", file);
    const response = await fetch("/api/setlists/import/preview", {
      method: "POST",
      body: form,
      credentials: "include",
    });
    const text = await response.text();
    const data = text ? JSON.parse(text) : null;
    if (!response.ok) throw new ApiError(response.status, data?.error ?? response.statusText);
    return data;
  },
  importSetlist: async (file: File): Promise<{ report: SetlistImportReport }> => {
    const form = new FormData();
    form.append("file", file);
    const response = await fetch("/api/setlists/import", {
      method: "POST",
      body: form,
      credentials: "include",
    });
    const text = await response.text();
    const data = text ? JSON.parse(text) : null;
    if (!response.ok) throw new ApiError(response.status, data?.error ?? response.statusText);
    return data;
  },

  interfaceLayout: () => request<LayoutState>("/api/layout"),
  saveInterfaceLayout: (target: "local" | "shared", config: LayoutConfig) =>
    request<LayoutState>("/api/layout", {
      method: "PUT",
      body: JSON.stringify({ target, config }),
    }),

  live: () => request<{ state: LiveState }>("/api/live"),
  startLive: (setlistId: string, status: "live" | "rehearsal" = "live") =>
    request<{ state: LiveState }>("/api/live/start", {
      method: "POST",
      body: JSON.stringify({ setlistId, status }),
    }),
  command: (payload: Record<string, unknown>) =>
    request<{ state: LiveState }>("/api/live/command", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  livePagePreview: (itemIndex: number, source: string, format?: string) =>
    request<{ html: string; section: string | null }>("/api/live/page-preview", {
      method: "POST",
      body: JSON.stringify({ itemIndex, source, format }),
    }),
  quickText: (text: string, mode: "direct" | "setlist" = "direct") =>
    request<{ state: LiveState }>("/api/live/quick-text", {
      method: "POST",
      body: JSON.stringify({ text, mode }),
    }),
  quickTextNow: (text: string) =>
    request<{ state: LiveState }>("/api/live/quick-text", {
      method: "POST",
      body: JSON.stringify({ text, mode: "direct", replace: true }),
    }),
  quickSong: (songId: string, mode: "now" | "append" = "now") =>
    request<{ state: LiveState }>("/api/live/quick-song", {
      method: "POST",
      body: JSON.stringify({ songId, mode }),
    }),
  quickImage: (path: string, title?: string) =>
    request<{ state: LiveState }>("/api/live/quick-image", {
      method: "POST",
      body: JSON.stringify({ path, title }),
    }),
  stopLive: () => request<{ state: LiveState }>("/api/live/stop", { method: "POST" }),
  refreshLive: () => request<{ state: LiveState }>("/api/live/refresh", { method: "POST" }),
  applyLive: (payload: { setlistId?: string; revisionId?: string; mode: "after-current" | "now" }) =>
    request<{ state: LiveState }>("/api/live/apply", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  layout: () => request<{ layout: DashboardLayout; isDefault: boolean }>("/api/dashboard/layout"),
  saveLayout: (layout: DashboardLayout) =>
    request<{ layout: DashboardLayout }>("/api/dashboard/layout", {
      method: "PUT",
      body: JSON.stringify(layout),
    }),
  resetLayout: () => request<{ layout: DashboardLayout }>("/api/dashboard/layout/reset", { method: "POST" }),

  backgrounds: () =>
    request<{ backgrounds: BackgroundAsset[]; colors: BackgroundColors }>("/api/backgrounds"),
  saveBackgroundColors: (colors: BackgroundColors) =>
    request<{ colors: BackgroundColors }>("/api/backgrounds/colors", {
      method: "PUT",
      body: JSON.stringify(colors),
    }),
  createBackground: (background: BackgroundInput) =>
    request<{ background: BackgroundAsset }>("/api/backgrounds", {
      method: "POST",
      body: JSON.stringify(background),
    }),
  updateBackground: (id: string, background: BackgroundInput) =>
    request<{ background: BackgroundAsset }>(`/api/backgrounds/${id}`, {
      method: "PATCH",
      body: JSON.stringify(background),
    }),
  deleteBackground: (id: string) =>
    request<{ ok: true }>(`/api/backgrounds/${id}`, { method: "DELETE" }),
  stingers: () => request<{ stingers: StingerAsset[] }>("/api/stingers"),
  createStinger: (stinger: StingerInput) =>
    request<{ stinger: StingerAsset }>("/api/stingers", {
      method: "POST",
      body: JSON.stringify(stinger),
    }),
  updateStinger: (id: string, stinger: StingerInput) =>
    request<{ stinger: StingerAsset }>(`/api/stingers/${id}`, {
      method: "PATCH",
      body: JSON.stringify(stinger),
    }),
  deleteStinger: (id: string) =>
    request<{ ok: true }>(`/api/stingers/${id}`, { method: "DELETE" }),
  tarpThemes: () => request<{ themes: TarpTheme[] }>("/api/tarp/themes"),
  createTarpTheme: (theme: TarpThemeInput) =>
    request<{ theme: TarpTheme }>("/api/tarp/themes", {
      method: "POST",
      body: JSON.stringify(theme),
    }),
  updateTarpTheme: (id: string, theme: TarpThemeInput) =>
    request<{ theme: TarpTheme }>(`/api/tarp/themes/${id}`, {
      method: "PATCH",
      body: JSON.stringify(theme),
    }),
  deleteTarpTheme: (id: string) =>
    request<{ ok: true }>(`/api/tarp/themes/${id}`, { method: "DELETE" }),
  tarpPresentations: () =>
    request<{ presentations: TarpPresentationSummary[] }>("/api/tarp/presentations"),
  tarpPresentation: (id: string) =>
    request<{ presentation: TarpPresentationDetail }>(`/api/tarp/presentations/${id}`),
  createTarpPresentation: (presentation: TarpPresentationInput) =>
    request<{ presentation: TarpPresentationDetail }>("/api/tarp/presentations", {
      method: "POST",
      body: JSON.stringify(presentation),
    }),
  updateTarpPresentation: (id: string, presentation: Partial<TarpPresentationInput>) =>
    request<{ presentation: TarpPresentationDetail }>(`/api/tarp/presentations/${id}`, {
      method: "PATCH",
      body: JSON.stringify(presentation),
    }),
  deleteTarpPresentation: (id: string) =>
    request<{ ok: true }>(`/api/tarp/presentations/${id}`, { method: "DELETE" }),
  addTarpPage: (id: string, fromPageId?: string | null) =>
    request<{ presentation: TarpPresentationDetail }>(`/api/tarp/presentations/${id}/pages`, {
      method: "POST",
      body: JSON.stringify({ fromPageId: fromPageId ?? null }),
    }),
  updateTarpPage: (id: string, page: TarpPageInput) =>
    request<{ page: TarpPage }>(`/api/tarp/pages/${id}`, {
      method: "PATCH",
      body: JSON.stringify(page),
    }),
  deleteTarpPage: (id: string) =>
    request<{ ok: true }>(`/api/tarp/pages/${id}`, { method: "DELETE" }),
  reorderTarpPages: (id: string, pageIds: string[]) =>
    request<{ presentation: TarpPresentationDetail }>(`/api/tarp/presentations/${id}/pages/reorder`, {
      method: "POST",
      body: JSON.stringify({ pageIds }),
    }),
  displayViews: () => request<{ views: DisplayViewLink[] }>("/api/display/views"),
  songUsageReport: (from: string, to: string) =>
    request<SongUsageReport>(
      `/api/reports/song-usage?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    ),
  reportExportUrl: (from: string, to: string, format: ReportExportFormat) =>
    `/api/reports/song-usage/export?from=${encodeURIComponent(from)}&to=${encodeURIComponent(
      to,
    )}&format=${format}`,
  outputs: () => request<{ outputs: DisplayOutputEntry[] }>("/api/outputs"),
  streamerStatus: () =>
    request<{
      streamer: {
        available: boolean;
        version?: string;
        ndi?: boolean;
        workers?: Array<{
          id: string;
          state: string;
          resolution: string;
          ndi: boolean;
          teleportClients: number;
        }>;
        casts?: Array<{
          outputId: string;
          host: string;
          name?: string;
          state: string;
          error?: string;
          streamUrl?: string;
          audio: boolean;
          frames: number;
        }>;
      };
    }>("/api/streamer/status"),
  castDevices: () =>
    request<{
      devices: Array<{
        id: string;
        name: string;
        host: string;
        port: number;
        model?: string;
      }>;
      error?: string;
    }>("/api/streamer/cast/devices"),
  startCast: (input: {
    outputId: string;
    host: string;
    name?: string;
    audio?: boolean;
    resolution?: string;
    fps?: number;
  }) =>
    request<{
      ok: boolean;
      error?: string;
      cast?: {
        outputId: string;
        host: string;
        name?: string;
        state: string;
        error?: string;
        streamUrl?: string;
        audio: boolean;
        frames: number;
      };
    }>("/api/streamer/cast/start", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  stopCast: (input: { outputId: string; host?: string }) =>
    request<{ ok: boolean; error?: string }>("/api/streamer/cast/stop", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  createOutput: (output: DisplayOutput, scope: DisplayOutputScope) =>
    request<{ output: DisplayOutputEntry; outputs: DisplayOutputEntry[] }>("/api/outputs", {
      method: "POST",
      body: JSON.stringify({ output, scope }),
    }),
  updateOutput: (id: string, output: DisplayOutput) =>
    request<{ output: DisplayOutputEntry; outputs: DisplayOutputEntry[] }>(
      `/api/outputs/${encodeURIComponent(id)}`,
      { method: "PUT", body: JSON.stringify({ output }) },
    ),
  deleteOutput: (id: string) =>
    request<{ ok: true; outputs: DisplayOutputEntry[] }>(
      `/api/outputs/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    ),
  displayConfig: () => request<{ config: DisplayConfig }>("/api/display/config"),
  saveDisplayConfig: (config: DisplayConfig) =>
    request<{ config: DisplayConfig; state: LiveState }>("/api/display/config", {
      method: "PUT",
      body: JSON.stringify(config),
    }),

  bibleTranslations: () => request<{ translations: BibleTranslationInfo[] }>("/api/bible/translations"),
  bibleBooks: (translation: string) =>
    request<{ books: BibleBook[] }>(`/api/bible/books?translation=${encodeURIComponent(translation)}`),
  bibleResolve: (translation: string, reference: string) => {
    const params = new URLSearchParams({ translation, reference });
    return request<{
      reference: string;
      bookNumber: number;
      bookName: string;
      chapter: number;
      from: number;
      to: number;
      fromPart: string | null;
      toPart: string | null;
    }>(`/api/bible/resolve?${params.toString()}`);
  },
  bibleChapter: (translation: string, book: number, chapter: number) =>
    request<{ passage: BiblePassage }>(
      `/api/bible/chapter?translation=${encodeURIComponent(translation)}&book=${book}&chapter=${chapter}`,
    ),
  biblePassage: (
    translation: string,
    book: number,
    chapter: number,
    from?: number,
    to?: number,
    toChapter?: number,
  ) => {
    const params = new URLSearchParams({
      translation,
      book: String(book),
      chapter: String(chapter),
    });
    if (from) params.set("from", String(from));
    if (to) params.set("to", String(to));
    if (toChapter) params.set("toChapter", String(toChapter));
    return request<{ passage: BiblePassage }>(`/api/bible/passage?${params.toString()}`);
  },
};
