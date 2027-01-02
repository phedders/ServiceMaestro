import { useEffect, useState } from "react";
import {
  DEFAULT_DISPLAY_OUTPUTS,
  DISPLAY_OUTPUT_TEMPLATES,
  SONG_FILE_KINDS,
  type DisplayClockPosition,
  type DisplayOutput,
  type DisplayOutputEntry,
  type DisplayOutputScope,
  type DisplayOutputTemplate,
  type DisplayTheme,
  type DisplayViewLink,
  type DisplayWatermarkPosition,
  type ImageAsset,
  type SongFileFallback,
  type SongFileKind,
} from "@sm/shared";
import { api, ApiError } from "../api";
import { SaveButton } from "../components/SaveButton";
import { SearchableSelect } from "../components/SearchableSelect";
import { changeList } from "../form-changes";
import { ReadOnlyFieldset, usePageAccess } from "../page-access";

const TEMPLATE_LABELS: Record<DisplayOutputTemplate, string> = {
  main: "Lower-third template",
  two_thirds: "Two-thirds template",
  full: "Full-screen template",
  stage: "Stage template",
  chords: "Chords template",
};

const FADE_LABELS = {
  none: "No transition",
  text: "Fade text only",
  template: "Fade whole output",
  scroll: "Scroll pages",
} as const;

const SONG_FILE_LABELS: Record<SongFileKind | "none", string> = {
  lead_sheet: "Lead sheet",
  score: "Score PDF",
  vocal: "Vocal score",
  chords: "Chords file",
  guitar_tab: "Guitar tab",
  lyrics: "Lyrics file",
  image: "Image",
  any: "Any available file",
  none: "None — use normal pages",
};

const FONT_WEIGHTS = [
  { value: "", label: "Inherit" },
  { value: "300", label: "300 Light" },
  { value: "400", label: "400 Normal" },
  { value: "500", label: "500 Medium" },
  { value: "600", label: "600 Semibold" },
  { value: "700", label: "700 Bold" },
  { value: "800", label: "800 Extra bold" },
  { value: "900", label: "900 Black" },
] as const;

function clone<T>(value: T): T {
  return structuredClone(value);
}

function blankOutput(): DisplayOutput {
  const base = clone(
    DEFAULT_DISPLAY_OUTPUTS.find((output) => output.id === "full") ?? DEFAULT_DISPLAY_OUTPUTS[0],
  );
  return {
    ...base,
    id: `output-${Date.now().toString(36)}`,
    label: "New output",
    friendlyName: "",
    description: "",
    aliases: [],
    enabled: true,
    video: { ...base.video, backingTrackAudio: false },
  };
}

const TEMPLATE_DEFAULTS = new Map(
  DEFAULT_DISPLAY_OUTPUTS.map((output) => [output.template, output]),
);

function designSettings(output: DisplayOutput) {
  return {
    layout: output.layout,
    panel: output.panel,
    text: output.text,
    content: output.content,
    image: output.image,
  };
}

function matchesBuiltInDesign(output: DisplayOutput): boolean {
  const current = JSON.stringify(designSettings(output));
  return DEFAULT_DISPLAY_OUTPUTS.some(
    (entry) => JSON.stringify(designSettings(entry)) === current,
  );
}

function numberValue(value: string, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function nullableNumber(value: string): number | null {
  return value.trim() === "" ? null : numberValue(value, 0);
}

export default function OutputsPage({
  notify,
  onChanged,
}: {
  notify: (text: string, kind?: "info" | "error") => void;
  onChanged: () => void;
}) {
  const { canWrite } = usePageAccess();
  const [outputs, setOutputs] = useState<DisplayOutputEntry[]>([]);
  const [views, setViews] = useState<DisplayViewLink[]>([]);
  const [themes, setThemes] = useState<DisplayTheme[]>([]);
  const [images, setImages] = useState<ImageAsset[]>([]);
  const [streamer, setStreamer] = useState<{
    available: boolean;
    version?: string;
    ndi?: boolean;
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
  } | null>(null);
  const [castDevices, setCastDevices] = useState<
    Array<{ id: string; name: string; host: string; port: number; model?: string }>
  >([]);
  const [castHost, setCastHost] = useState("");
  const [castAudio, setCastAudio] = useState(true);
  const [castBusy, setCastBusy] = useState(false);
  const [castError, setCastError] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<DisplayOutput | null>(null);
  const [creatingScope, setCreatingScope] = useState<DisplayOutputScope | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  function select(entry: DisplayOutputEntry) {
    setSelectedId(entry.id);
    setCreatingScope(null);
    setDraft(clone(entry));
    setCastError("");
  }

  async function load() {
    setLoading(true);
    try {
      const [result, viewResult, configResult, imageResult, streamerResult] =
        await Promise.all([
          api.outputs(),
          api.displayViews(),
          api.displayConfig(),
          api.images().catch(() => ({ root: "", images: [] as ImageAsset[] })),
          api
            .streamerStatus()
            .then((response) => response.streamer)
            .catch(() => ({ available: false })),
        ]);
      setOutputs(result.outputs);
      setViews(viewResult.views);
      setThemes(configResult.config.themes ?? []);
      setImages(imageResult.images);
      setStreamer(streamerResult);
      if (selectedId) {
        const current = result.outputs.find((entry) => entry.id === selectedId);
        if (current) setDraft(clone(current));
        else if (result.outputs[0]) select(result.outputs[0]);
      } else if (result.outputs[0]) {
        select(result.outputs[0]);
      }
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not load outputs", "error");
    } finally {
      setLoading(false);
    }
  }

  async function refreshStreamer() {
    try {
      const result = await api.streamerStatus();
      setStreamer(result.streamer);
    } catch {
      setStreamer({ available: false });
    }
  }

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => void refreshStreamer(), 4000);
    return () => window.clearInterval(timer);
  }, []);

  async function discoverCasts() {
    setCastBusy(true);
    setCastError("");
    try {
      const result = await api.castDevices();
      setCastDevices(result.devices);
      if (result.error) setCastError(result.error);
    } catch (error) {
      setCastError(error instanceof ApiError ? error.message : "Could not discover Chromecasts");
    } finally {
      setCastBusy(false);
    }
  }

  async function startCast(host: string, name?: string) {
    if (!draft) return;
    const target = host.trim() || castHost.trim();
    if (!target) {
      setCastError("Enter a Chromecast address or discover a device first");
      return;
    }
    setCastBusy(true);
    setCastError("");
    try {
      const result = await api.startCast({
        outputId: draft.id,
        host: target,
        name,
        audio: castAudio,
        resolution: "1920x1080",
        fps: 30,
      });
      if (!result.ok) {
        setCastError(result.error ?? "Could not start casting");
        return;
      }
      setCastHost(target);
      await refreshStreamer();
      notify(`Casting ${draft.friendlyName || draft.label}`);
    } catch (error) {
      setCastError(error instanceof ApiError ? error.message : "Could not start casting");
    } finally {
      setCastBusy(false);
    }
  }

  async function stopCast(host?: string) {
    if (!draft) return;
    setCastBusy(true);
    setCastError("");
    try {
      await api.stopCast({ outputId: draft.id, host });
      await refreshStreamer();
    } catch (error) {
      setCastError(error instanceof ApiError ? error.message : "Could not stop casting");
    } finally {
      setCastBusy(false);
    }
  }

  function beginNew(scope: DisplayOutputScope) {
    setSelectedId(null);
    setCreatingScope(scope);
    setDraft(blankOutput());
  }

  async function save() {
    if (!draft) return;
    setSaving(true);
    try {
      const result = selectedId
        ? await api.updateOutput(selectedId, draft)
        : await api.createOutput(draft, creatingScope ?? "shared");
      setOutputs(result.outputs);
      setSelectedId(result.output.id);
      setCreatingScope(null);
      setDraft(clone(result.output));
      const viewResult = await api.displayViews();
      setViews(viewResult.views);
      onChanged();
      notify(selectedId ? "Output saved" : "Output created");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not save output", "error");
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!selectedId) return;
    const entry = outputs.find((output) => output.id === selectedId);
    if (!entry) return;
    if (
      !confirm(
        `Delete output “${entry.label}”? ${
          entry.scope === "shared"
            ? "This is a shared output and will be removed for every instance that syncs this settings file."
            : "This local output will be removed from this server only."
        }`,
      )
    ) {
      return;
    }
    setSaving(true);
    try {
      const result = await api.deleteOutput(selectedId);
      setOutputs(result.outputs);
      setSelectedId(null);
      setCreatingScope(null);
      setDraft(null);
      if (result.outputs[0]) select(result.outputs[0]);
      const viewResult = await api.displayViews();
      setViews(viewResult.views);
      onChanged();
      notify("Output deleted");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not delete output", "error");
    } finally {
      setSaving(false);
    }
  }

  function setField<K extends keyof DisplayOutput>(key: K, value: DisplayOutput[K]) {
    setDraft((current) => (current ? { ...current, [key]: value } : current));
  }

  function changeTemplate(template: DisplayOutputTemplate) {
    setDraft((current) => {
      if (!current) return current;
      const defaults = TEMPLATE_DEFAULTS.get(template);
      // A newly created output starts from the full-screen design. When the
      // design is still one of the built-in templates, adopt the chosen
      // template's layout and page defaults instead of keeping the old
      // single-page/centred settings.
      if (!defaults || !matchesBuiltInDesign(current)) {
        return { ...current, template };
      }
      return {
        ...current,
        template,
        layout: structuredClone(defaults.layout),
        panel: structuredClone(defaults.panel),
        text: structuredClone(defaults.text),
        content: structuredClone(defaults.content),
        image: structuredClone(defaults.image),
        video: structuredClone(defaults.video),
      };
    });
  }

  function setLayout<K extends keyof DisplayOutput["layout"]>(
    key: K,
    value: DisplayOutput["layout"][K],
  ) {
    setDraft((current) =>
      current ? { ...current, layout: { ...current.layout, [key]: value } } : current,
    );
  }

  function setPanel<K extends keyof DisplayOutput["panel"]>(
    key: K,
    value: DisplayOutput["panel"][K],
  ) {
    setDraft((current) =>
      current ? { ...current, panel: { ...current.panel, [key]: value } } : current,
    );
  }

  function setText<K extends keyof DisplayOutput["text"]>(
    key: K,
    value: DisplayOutput["text"][K],
  ) {
    setDraft((current) =>
      current ? { ...current, text: { ...current.text, [key]: value } } : current,
    );
  }

  function setContent<K extends keyof DisplayOutput["content"]>(
    key: K,
    value: DisplayOutput["content"][K],
  ) {
    setDraft((current) =>
      current ? { ...current, content: { ...current.content, [key]: value } } : current,
    );
  }

  function setShowIn<K extends keyof DisplayOutput["showIn"]>(
    key: K,
    value: DisplayOutput["showIn"][K],
  ) {
    setDraft((current) =>
      current ? { ...current, showIn: { ...current.showIn, [key]: value } } : current,
    );
  }

  function setFiles<K extends keyof DisplayOutput["files"]>(
    key: K,
    value: DisplayOutput["files"][K],
  ) {
    setDraft((current) =>
      current ? { ...current, files: { ...current.files, [key]: value } } : current,
    );
  }

  function setImage<K extends keyof DisplayOutput["image"]>(
    key: K,
    value: DisplayOutput["image"][K],
  ) {
    setDraft((current) =>
      current ? { ...current, image: { ...current.image, [key]: value } } : current,
    );
  }

  function setClock<K extends keyof DisplayOutput["clock"]>(
    key: K,
    value: DisplayOutput["clock"][K],
  ) {
    setDraft((current) =>
      current ? { ...current, clock: { ...current.clock, [key]: value } } : current,
    );
  }

  function setWatermark<K extends keyof DisplayOutput["watermark"]>(
    key: K,
    value: DisplayOutput["watermark"][K],
  ) {
    setDraft((current) =>
      current ? { ...current, watermark: { ...current.watermark, [key]: value } } : current,
    );
  }

  function setVideo<K extends keyof DisplayOutput["video"]>(
    key: K,
    value: DisplayOutput["video"][K],
  ) {
    setDraft((current) =>
      current ? { ...current, video: { ...current.video, [key]: value } } : current,
    );
  }

  function setNdi<K extends keyof DisplayOutput["stream"]["ndi"]>(
    key: K,
    value: DisplayOutput["stream"]["ndi"][K],
  ) {
    setDraft((current) =>
      current
        ? {
            ...current,
            stream: {
              ...current.stream,
              ndi: { ...current.stream.ndi, [key]: value },
            },
          }
        : current,
    );
  }

  function setTeleport<K extends keyof DisplayOutput["stream"]["teleport"]>(
    key: K,
    value: DisplayOutput["stream"]["teleport"][K],
  ) {
    setDraft((current) =>
      current
        ? {
            ...current,
            stream: {
              ...current.stream,
              teleport: { ...current.stream.teleport, [key]: value },
            },
          }
        : current,
    );
  }

  function clockStyleValue(clock: DisplayOutput["clock"]): "analog" | "digital24" | "digital12" {
    if (clock.mode === "analog") return "analog";
    return clock.hour12 ? "digital12" : "digital24";
  }

  function setClockStyle(value: "analog" | "digital24" | "digital12") {
    setDraft((current) =>
      current
        ? {
            ...current,
            clock: {
              ...current.clock,
              mode: value === "analog" ? "analog" : "digital",
              hour12: value === "digital12",
            },
          }
        : current,
    );
  }

  const selectedEntry = outputs.find((entry) => entry.id === selectedId) ?? null;
  const scope: DisplayOutputScope | null = selectedEntry?.scope ?? creatingScope;
  const preview = selectedEntry
    ? views.find((view) => view.kind !== "app" && view.id === selectedEntry.id)
    : null;

  if (loading) return <div className="panel">Loading outputs…</div>;

  const baselineOutput = selectedId
    ? outputs.find((entry) => entry.id === selectedId) ?? null
    : null;
  const outputChanges =
    draft && !selectedId
      ? [
          {
            label: "New output",
            detail: "The output will be created",
          },
        ]
      : draft && baselineOutput
        ? changeList([
            { label: "ID / URL slug", before: baselineOutput.id, after: draft.id },
            { label: "Label", before: baselineOutput.label, after: draft.label },
            {
              label: "Outputs menu title",
              before: baselineOutput.friendlyName,
              after: draft.friendlyName,
            },
            {
              label: "Description",
              before: baselineOutput.description,
              after: draft.description,
            },
            {
              label: "Template",
              before: baselineOutput.template,
              after: draft.template,
            },
            { label: "Enabled", before: baselineOutput.enabled, after: draft.enabled },
            { label: "Aliases", before: baselineOutput.aliases, after: draft.aliases },
            {
              label: "Page transition",
              before: baselineOutput.fade,
              after: draft.fade,
            },
            {
              label: "Transition duration",
              before: baselineOutput.fadeDurationMs,
              after: draft.fadeDurationMs,
            },
            {
              label: "Background",
              before: baselineOutput.background,
              after: draft.background,
            },
            {
              label: "Background opacity",
              before: baselineOutput.backgroundAlpha,
              after: draft.backgroundAlpha,
            },
            { label: "Layout", before: baselineOutput.layout, after: draft.layout },
            { label: "Panel", before: baselineOutput.panel, after: draft.panel },
            { label: "Text", before: baselineOutput.text, after: draft.text },
            { label: "Pages", before: baselineOutput.content.pages, after: draft.content.pages },
            {
              label: "Honour Show/Blank",
              before: baselineOutput.honourBlanking,
              after: draft.honourBlanking,
            },
            {
              label: "Show previews",
              before: baselineOutput.stagePreviews,
              after: draft.stagePreviews,
            },
            {
              label: "Song files",
              before: baselineOutput.files,
              after: draft.files,
            },
            {
              label: "Show in",
              before: baselineOutput.showIn,
              after: draft.showIn,
            },
            {
              label: "Meta/title",
              before: baselineOutput.content.showMeta,
              after: draft.content.showMeta,
            },
            {
              label: "Footer",
              before: baselineOutput.content.showFooter,
              after: draft.content.showFooter,
            },
            {
              label: "Chords",
              before: baselineOutput.content.showChords,
              after: draft.content.showChords,
            },
            {
              label: "Section labels",
              before: baselineOutput.content.showSectionLabels,
              after: draft.content.showSectionLabels,
            },
            {
              label: "Hide syllable/chord splits",
              before: !baselineOutput.content.showSplitWords,
              after: !draft.content.showSplitWords,
            },
            ...(draft.content.pages === "upcoming"
              ? [
                  {
                    label: "Show scrollbar",
                    before: baselineOutput.content.showScrollbars,
                    after: draft.content.showScrollbars,
                  },
                ]
              : []),
            { label: "Image", before: baselineOutput.image, after: draft.image },
            { label: "Clock", before: baselineOutput.clock, after: draft.clock },
            {
              label: "Watermark",
              before: baselineOutput.watermark,
              after: draft.watermark,
            },
            {
              label: "Streaming",
              before: baselineOutput.stream,
              after: draft.stream,
            },
            {
              label: "Videos",
              before: baselineOutput.video,
              after: draft.video,
            },
          ])
        : [];
  const outputCasts = draft
    ? (streamer?.casts ?? []).filter((cast) => cast.outputId === draft.id)
    : [];

  return (
    <div className="two-column outputs-layout">
      <aside className="panel list-panel">
        <div className="panel-heading">
          <div>
            <h2>Outputs</h2>
            <p className="muted">
              Shared defaults plus local extras.{" "}
              {streamer?.available
                ? `Streamer connected${streamer.ndi ? " · NDI ready" : " · NDI unavailable"}.`
                : "Streamer not connected."}
            </p>
          </div>
        </div>
        <div className="button-row outputs-new-actions">
          <button
            className="button primary small"
            onClick={() => beginNew("shared")}
            disabled={!canWrite}
            title="Create an output shared through settings/shared.json"
          >
            New shared
          </button>
          <button
            className="button ghost small"
            onClick={() => beginNew("local")}
            disabled={!canWrite}
            title="Create an output only on this server"
          >
            New local
          </button>
        </div>
        <div className="output-list">
          {outputs.map((entry) => (
            <button
              key={entry.id}
              className={`output-list-item ${entry.id === selectedId ? "current" : ""}`}
              onClick={() => select(entry)}
              title={`Edit output “${entry.label}”`}
            >
              <span>
                <strong>{entry.label}</strong>
                <span className="muted">
                  {entry.id} · {TEMPLATE_LABELS[entry.template]}
                </span>
              </span>
              <span className={`badge ${entry.scope === "shared" ? "imported" : "skipped"}`}>
                {entry.scope}
              </span>
            </button>
          ))}
          {!outputs.length && <p className="muted">No outputs configured.</p>}
        </div>
      </aside>

      {draft ? (
        <ReadOnlyFieldset className="panel editor-panel">
          <div className="panel-heading">
            <div>
              <h2>{selectedId ? draft.label : "New output"}</h2>
              <p className="muted">
                {scope === "shared"
                  ? "Shared output — saved in settings/shared.json and used by every synced instance."
                  : "Local output — stored only on this server."}
              </p>
            </div>
            <div className="button-row">
              {preview && (
                <a
                  className="button ghost small"
                  href={preview.url}
                  target="_blank"
                  rel="noreferrer"
                  title={`Open the ${preview.label} output`}
                >
                  Open output
                </a>
              )}
              {selectedId && (
                <button
                  className="button ghost danger-text"
                  onClick={() => void remove()}
                  disabled={!canWrite || saving}
                  title="Delete this output"
                >
                  Delete
                </button>
              )}
              <SaveButton
                label="Save output"
                savingLabel="Saving…"
                onClick={() => void save()}
                changes={outputChanges}
                disabled={!canWrite}
                disabledTitle="Read-only access to outputs"
                saving={saving}
                title="Save this output definition"
              />
            </div>
          </div>

          <section className="output-form-section">
            <h3>Identity</h3>
            <div className="output-form-grid">
              <label>
                ID / URL slug
                <input
                  value={draft.id}
                  disabled={Boolean(selectedId)}
                  onChange={(event) =>
                    setField("id", event.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-"))
                  }
                  placeholder="e.g. lowerthird"
                />
              </label>
              <label>
                Label
                <input value={draft.label} onChange={(event) => setField("label", event.target.value)} />
              </label>
              <label>
                Outputs menu title
                <input
                  value={draft.friendlyName}
                  placeholder="Shown in /display/outputs"
                  onChange={(event) => setField("friendlyName", event.target.value)}
                  title="Title shown in the /display/outputs menu; leave empty to hide this output there"
                />
              </label>
              <label>
                Template
                <select
                  value={draft.template}
                  onChange={(event) =>
                    changeTemplate(event.target.value as DisplayOutputTemplate)
                  }
                  title="The template defines the page structure and default layout"
                >
                  {DISPLAY_OUTPUT_TEMPLATES.map((template) => (
                    <option key={template} value={template}>
                      {TEMPLATE_LABELS[template]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grow output-span-2">
                Description
                <input
                  value={draft.description}
                  onChange={(event) => setField("description", event.target.value)}
                  placeholder="Shown in the Outputs list"
                />
              </label>
              <label>
                Aliases
                <input
                  value={draft.aliases.join(", ")}
                  onChange={(event) =>
                    setField(
                      "aliases",
                      event.target.value
                        .split(",")
                        .map((alias) => alias.trim().toLowerCase())
                        .filter(Boolean),
                    )
                  }
                  placeholder="old names, comma separated"
                />
              </label>
              <div className="output-check-grid output-span-2">
                <label className="checkbox output-checkbox">
                  <input
                    type="checkbox"
                    checked={draft.enabled}
                    onChange={(event) => setField("enabled", event.target.checked)}
                  />
                  Enabled
                </label>
                <span className="field-label">Show in…</span>
                <label
                  className="checkbox output-checkbox"
                  title="Show this output in the Live control preview switcher"
                >
                  <input
                    type="checkbox"
                    checked={draft.showIn.livePreviews}
                    onChange={(event) => setShowIn("livePreviews", event.target.checked)}
                  />
                  Live Previews
                </label>
                <label
                  className="checkbox output-checkbox"
                  title="Show in /display/outputs when an Outputs menu title is set"
                >
                  <input
                    type="checkbox"
                    checked={draft.showIn.outputsMenu}
                    onChange={(event) => setShowIn("outputsMenu", event.target.checked)}
                  />
                  Outputs Menu
                </label>
                <label
                  className="checkbox output-checkbox"
                  title="Show in the /musicians Live views row when an Outputs menu title is set"
                >
                  <input
                    type="checkbox"
                    checked={draft.showIn.musicians}
                    onChange={(event) => setShowIn("musicians", event.target.checked)}
                  />
                  Musicians Page
                </label>
              </div>
            </div>
            <p className="hint">
              Template controls the underlying page structure. If the layout and page settings
              still match a built-in template, choosing a different template also applies that
              template's defaults, such as current-plus-upcoming pages for Stage and Chords. Reload
              an already-open output after changing its template.
            </p>
          </section>

          <section className="output-form-section">
            <h3>Content</h3>
            <div className="output-form-grid">
              <label>
                Pages
                <select
                  value={draft.content.pages}
                  onChange={(event) =>
                    setContent(
                      "pages",
                      event.target.value as DisplayOutput["content"]["pages"],
                    )
                  }
                >
                  <option value="current">Current page only</option>
                  <option value="upcoming">Current and upcoming pages</option>
                </select>
              </label>
              <div className="output-check-grid output-span-2">
                {(
                  [
                    ["showMeta", "Meta/title"],
                    ["showFooter", "Footer"],
                    ["showChords", "Chords"],
                    ["showSectionLabels", "Section labels"],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="checkbox output-checkbox">
                    <input
                      type="checkbox"
                      checked={draft.content[key]}
                      onChange={(event) => setContent(key, event.target.checked)}
                    />
                    {label}
                  </label>
                ))}
                <label
                  className="checkbox output-checkbox"
                  title="Hide SongSelect-style syllable and chord split markers on this output"
                >
                  {/* Stored as showSplitWords; the editor presents the inverse "Hide" control. */}
                  <input
                    type="checkbox"
                    checked={!draft.content.showSplitWords}
                    onChange={(event) =>
                      setContent("showSplitWords", !event.target.checked)
                    }
                  />
                  Hide syllable/chord splits
                </label>
                {draft.content.pages === "upcoming" && (
                  <label
                    className="checkbox output-checkbox"
                    title="Show a scrollbar when the upcoming pages overflow this output"
                  >
                    <input
                      type="checkbox"
                      checked={draft.content.showScrollbars}
                      onChange={(event) =>
                        setContent("showScrollbars", event.target.checked)
                      }
                    />
                    Show scrollbar
                  </label>
                )}
                <label
                  className="checkbox output-checkbox"
                  title="Show the queued set-list item on this output when Stage preview is pressed"
                >
                  <input
                    type="checkbox"
                    checked={draft.stagePreviews}
                    onChange={(event) => setField("stagePreviews", event.target.checked)}
                  />
                  Show previews
                </label>
                <label
                  className="checkbox output-checkbox"
                  title="Honour the Live transport Show/Blank state on this output"
                >
                  <input
                    type="checkbox"
                    checked={draft.honourBlanking}
                    onChange={(event) =>
                      setField("honourBlanking", event.target.checked)
                    }
                  />
                  Honour Show/Blank
                </label>
              </div>
            </div>
            <div className="output-form-subsection">
              <h4>Song files</h4>
              <div className="output-check-grid">
                <label
                  className="checkbox output-checkbox"
                  title="Show a scrollable copy of a matching song file instead of the normal page output"
                >
                  <input
                    type="checkbox"
                    checked={draft.files.enabled}
                    onChange={(event) => setFiles("enabled", event.target.checked)}
                  />
                  Show song files
                </label>
              </div>
              {draft.files.enabled && (
                <>
                  <div className="output-form-grid">
                    <label>
                      Primary file
                      <select
                        value={draft.files.primary}
                        onChange={(event) =>
                          setFiles("primary", event.target.value as SongFileKind)
                        }
                        title="File type shown first when the live song has one available"
                      >
                        {SONG_FILE_KINDS.map((kind) => (
                          <option key={kind} value={kind}>
                            {SONG_FILE_LABELS[kind]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Fallback file
                      <select
                        value={draft.files.fallback}
                        onChange={(event) =>
                          setFiles("fallback", event.target.value as SongFileFallback)
                        }
                        title="File type shown when the primary file is not available"
                      >
                        <option value="none">{SONG_FILE_LABELS.none}</option>
                        {SONG_FILE_KINDS.map((kind) => (
                          <option key={kind} value={kind}>
                            {SONG_FILE_LABELS[kind]}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <p className="hint">
                    When the live song has a matching file, this output shows it in a scrollable
                    viewer and page changes are ignored. If neither the primary nor fallback file
                    exists, the output uses its normal chords/stage/pages view. During Stage preview,
                    the queued song's files are used when Show previews is enabled.
                  </p>
                </>
              )}
            </div>
            <p className="hint">
              Turn off <strong>Honour Show/Blank</strong> for a confidence or stage monitor that
              should keep showing the current page when the main output is blanked. The output
              still goes blank when there is no live page.
            </p>
          </section>

          <section className="output-form-section">
            <h3>Text</h3>
            <div className="output-form-grid">
              <label>
                Text theme
                <select
                  value={draft.themeId ?? ""}
                  onChange={(event) => setField("themeId", event.target.value || null)}
                  title="Apply a saved display theme to this output"
                >
                  <option value="">Inherit global look</option>
                  {themes.map((theme) => (
                    <option key={theme.id} value={theme.id}>
                      {theme.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grow">
                Font family override
                <input
                  value={draft.text.fontFamily ?? ""}
                  onChange={(event) => setText("fontFamily", event.target.value.trim() || null)}
                  placeholder="Inherit theme or global font"
                />
              </label>
              <label>
                Text weight
                <select
                  value={draft.text.weight?.toString() ?? ""}
                  onChange={(event) =>
                    setText("weight", event.target.value ? Number(event.target.value) : null)
                  }
                  title="Font weight for the main lyric or text content"
                >
                  {FONT_WEIGHTS.map((weight) => (
                    <option key={weight.value} value={weight.value}>
                      {weight.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Meta/title weight
                <select
                  value={draft.text.metaWeight?.toString() ?? ""}
                  onChange={(event) =>
                    setText(
                      "metaWeight",
                      event.target.value ? Number(event.target.value) : null,
                    )
                  }
                  title="Font weight for the song title and meta line"
                >
                  {FONT_WEIGHTS.map((weight) => (
                    <option key={weight.value} value={weight.value}>
                      {weight.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Footer weight
                <select
                  value={draft.text.footerWeight?.toString() ?? ""}
                  onChange={(event) =>
                    setText(
                      "footerWeight",
                      event.target.value ? Number(event.target.value) : null,
                    )
                  }
                  title="Font weight for the footer text"
                >
                  {FONT_WEIGHTS.map((weight) => (
                    <option key={weight.value} value={weight.value}>
                      {weight.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Text colour override
                <input
                  type="text"
                  value={draft.text.textColor ?? ""}
                  onChange={(event) => setText("textColor", event.target.value.trim() || null)}
                  placeholder="#ffffff (inherit)"
                />
              </label>
              <label>
                Text scale × {draft.text.scale.toFixed(2)}
                <input
                  type="range"
                  min={50}
                  max={250}
                  value={draft.text.scale * 100}
                  onChange={(event) => setText("scale", Number(event.target.value) / 100)}
                />
              </label>
              <label>
                Line height
                <input
                  type="number"
                  min={0.5}
                  max={2}
                  step={0.05}
                  value={draft.text.lineHeight}
                  onChange={(event) => setText("lineHeight", numberValue(event.target.value, 1))}
                />
              </label>
            </div>
          </section>

          <section className="output-form-section">
            <h3>Transition and background</h3>
            <div className="output-form-grid">
              <label>
                Page transition
                <select
                  value={draft.fade}
                  onChange={(event) =>
                    setField("fade", event.target.value as DisplayOutput["fade"])
                  }
                >
                  {Object.entries(FADE_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Transition duration (ms)
                <input
                  type="number"
                  min={0}
                  max={2000}
                  value={draft.fadeDurationMs}
                  onChange={(event) =>
                    setField("fadeDurationMs", numberValue(event.target.value, 240))
                  }
                />
              </label>
              <label>
                Background colour
                <input
                  type="color"
                  value={draft.background}
                  onChange={(event) => setField("background", event.target.value)}
                />
              </label>
              <label>
                Background alpha · {Math.round(draft.backgroundAlpha * 100)}%
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={draft.backgroundAlpha * 100}
                  onChange={(event) =>
                    setField("backgroundAlpha", Number(event.target.value) / 100)
                  }
                />
              </label>
            </div>
            <p className="hint">
              Scroll applies only to consecutive page changes; jumping to a non-consecutive page
              always fades. The fullscreen output uses the Live transport Transition control.
            </p>
          </section>

          <section className="output-form-section">
            <h3>Layout and size</h3>
            <div className="output-form-grid">
              <label>
                Horizontal alignment
                <select
                  value={draft.layout.align}
                  onChange={(event) =>
                    setLayout("align", event.target.value as DisplayOutput["layout"]["align"])
                  }
                >
                  <option value="left">Left</option>
                  <option value="center">Centre</option>
                </select>
              </label>
              <label>
                Vertical alignment
                <select
                  value={draft.layout.verticalAlign}
                  onChange={(event) =>
                    setLayout(
                      "verticalAlign",
                      event.target.value as DisplayOutput["layout"]["verticalAlign"],
                    )
                  }
                >
                  <option value="start">Top</option>
                  <option value="center">Centre</option>
                  <option value="end">Bottom</option>
                </select>
              </label>
              <label>
                Text alignment
                <select
                  value={draft.layout.textAlign}
                  onChange={(event) =>
                    setLayout(
                      "textAlign",
                      event.target.value as DisplayOutput["layout"]["textAlign"],
                    )
                  }
                >
                  <option value="left">Left</option>
                  <option value="center">Centre</option>
                  <option value="right">Right</option>
                </select>
              </label>
              <label>
                Side padding (vw)
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={draft.layout.paddingX}
                  onChange={(event) => setLayout("paddingX", numberValue(event.target.value, 0))}
                />
              </label>
              <label>
                Top padding (vh)
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={draft.layout.paddingTop}
                  onChange={(event) => setLayout("paddingTop", numberValue(event.target.value, 0))}
                />
              </label>
              <label>
                Bottom padding (vh)
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={draft.layout.paddingBottom}
                  onChange={(event) =>
                    setLayout("paddingBottom", numberValue(event.target.value, 0))
                  }
                />
              </label>
              <label>
                Content max width (%)
                <input
                  type="number"
                  min={10}
                  max={100}
                  value={draft.layout.maxWidthPercent}
                  onChange={(event) =>
                    setLayout("maxWidthPercent", numberValue(event.target.value, 100))
                  }
                />
              </label>
              <label>
                Content max height (%)
                <input
                  type="number"
                  min={10}
                  max={100}
                  value={draft.layout.maxHeightPercent}
                  onChange={(event) =>
                    setLayout("maxHeightPercent", numberValue(event.target.value, 100))
                  }
                />
              </label>
            </div>
          </section>

          <section className="output-form-section">
            <h3>Lower-third panel</h3>
            <div className="output-form-grid">
              <label className="checkbox output-checkbox">
                <input
                  type="checkbox"
                  checked={draft.panel.enabled}
                  onChange={(event) => setPanel("enabled", event.target.checked)}
                />
                Draw panel
              </label>
              <label>
                Panel colour
                <input
                  type="color"
                  value={draft.panel.color}
                  onChange={(event) => setPanel("color", event.target.value)}
                />
              </label>
              <label>
                Panel alpha · {Math.round(draft.panel.alpha * 100)}%
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={draft.panel.alpha * 100}
                  onChange={(event) => setPanel("alpha", Number(event.target.value) / 100)}
                />
              </label>
              <label>
                Horizontal padding (px)
                <input
                  type="number"
                  min={0}
                  max={200}
                  value={draft.panel.paddingX}
                  onChange={(event) => setPanel("paddingX", numberValue(event.target.value, 0))}
                />
              </label>
              <label>
                Vertical padding (px)
                <input
                  type="number"
                  min={0}
                  max={200}
                  value={draft.panel.paddingY}
                  onChange={(event) => setPanel("paddingY", numberValue(event.target.value, 0))}
                />
              </label>
              <label>
                Corner radius (px)
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={draft.panel.radius}
                  onChange={(event) => setPanel("radius", numberValue(event.target.value, 0))}
                />
              </label>
              <label>
                Panel max width (%)
                <input
                  type="number"
                  min={10}
                  max={100}
                  value={draft.panel.maxWidthPercent}
                  onChange={(event) =>
                    setPanel("maxWidthPercent", numberValue(event.target.value, 100))
                  }
                />
              </label>
              <label>
                Panel max height (%)
                <input
                  type="number"
                  min={10}
                  max={100}
                  value={draft.panel.maxHeightPercent}
                  onChange={(event) =>
                    setPanel("maxHeightPercent", numberValue(event.target.value, 100))
                  }
                />
              </label>
              <label className="checkbox output-checkbox">
                <input
                  type="checkbox"
                  checked={draft.panel.border}
                  onChange={(event) => setPanel("border", event.target.checked)}
                />
                Panel border
              </label>
            </div>
          </section>


          <section className="output-form-section">
            <h3>Clock overlay</h3>
            <div className="output-form-grid">
              <label className="checkbox output-checkbox">
                <input
                  type="checkbox"
                  checked={draft.clock.enabled}
                  onChange={(event) => setClock("enabled", event.target.checked)}
                />
                Show clock
              </label>
              <label>
                Clock style
                <select
                  value={clockStyleValue(draft.clock)}
                  onChange={(event) =>
                    setClockStyle(
                      event.target.value as "analog" | "digital24" | "digital12",
                    )
                  }
                >
                  <option value="analog">Analogue (no numbers)</option>
                  <option value="digital24">Digital 24-hour</option>
                  <option value="digital12">Digital 12-hour</option>
                </select>
              </label>
              <label>
                Size (vw)
                <input
                  type="number"
                  min={1}
                  max={30}
                  step={0.5}
                  value={draft.clock.size}
                  onChange={(event) => setClock("size", numberValue(event.target.value, 8))}
                />
              </label>
              <label>
                Position
                <select
                  value={draft.clock.position}
                  onChange={(event) =>
                    setClock("position", event.target.value as DisplayClockPosition)
                  }
                >
                  <option value="top-left">Top left</option>
                  <option value="top-center">Top centre</option>
                  <option value="top-right">Top right</option>
                  <option value="center-left">Centre left</option>
                  <option value="center">Centre</option>
                  <option value="center-right">Centre right</option>
                  <option value="bottom-left">Bottom left</option>
                  <option value="bottom-center">Bottom centre</option>
                  <option value="bottom-right">Bottom right</option>
                </select>
              </label>
              <label>
                Text colour
                <input
                  type="color"
                  value={draft.clock.color}
                  onChange={(event) => setClock("color", event.target.value)}
                />
              </label>
              <label className="checkbox output-checkbox">
                <input
                  type="checkbox"
                  checked={draft.clock.shadow}
                  onChange={(event) => setClock("shadow", event.target.checked)}
                />
                Shadow / highlight
              </label>
              <label className="checkbox output-checkbox">
                <input
                  type="checkbox"
                  checked={draft.clock.seconds}
                  onChange={(event) => setClock("seconds", event.target.checked)}
                />
                {draft.clock.mode === "analog" ? "Second hand" : "Show seconds"}
              </label>
              {draft.clock.mode === "digital" && (
                <label className="grow">
                  Font family override
                  <input
                    value={draft.clock.fontFamily ?? ""}
                    onChange={(event) =>
                      setClock("fontFamily", event.target.value.trim() || null)
                    }
                    placeholder="Inherit global font"
                  />
                </label>
              )}
            </div>
            <p className="hint">
              The clock is an overlay on this output, independent of the live content. It is useful
              on a stage/confidence monitor where the speaker needs the time while lyrics are blank
              or changing.
            </p>
          </section>

          <section className="output-form-section">
            <h3>Videos</h3>
            <div className="output-form-grid">
              <label className="checkbox output-checkbox">
                <input
                  type="checkbox"
                  checked={draft.video.show}
                  onChange={(event) => setVideo("show", event.target.checked)}
                />
                Show videos
              </label>
              <label className="checkbox output-checkbox">
                <input
                  type="checkbox"
                  checked={draft.video.showTitle}
                  onChange={(event) => setVideo("showTitle", event.target.checked)}
                />
                Show video title
              </label>
              <label className="checkbox output-checkbox">
                <input
                  type="checkbox"
                  checked={draft.video.audio}
                  onChange={(event) => setVideo("audio", event.target.checked)}
                />
                Play video audio
              </label>
              <label className="checkbox output-checkbox">
                <input
                  type="checkbox"
                  checked={draft.video.backingTrackAudio}
                  onChange={(event) => setVideo("backingTrackAudio", event.target.checked)}
                />
                Play audio for backing tracks
              </label>
            </div>
            <p className="hint">
              Video items and video backgrounds play muted by default. Video audio is enabled by
              default only for the lower-third/main output; other outputs stay silent unless
              enabled here. Backing track audio is off by default for every output except the
              Full screen output, and applies to both audio and video backing tracks. When “Show
              videos” is off, the video page is blank unless “Show video title” is on.
            </p>
          </section>

          <section className="output-form-section">
            <h3>Logo / watermark</h3>
            <div className="output-form-grid">
              <label className="checkbox output-checkbox">
                <input
                  type="checkbox"
                  checked={draft.watermark.enabled}
                  onChange={(event) => setWatermark("enabled", event.target.checked)}
                />
                Show fixed logo / watermark
              </label>
              <label>
                Image
                <SearchableSelect
                  value={draft.watermark.imagePath ?? ""}
                  onChange={(path) => setWatermark("imagePath", path || null)}
                  options={images.map((image) => ({
                    value: image.path,
                    label: image.path,
                  }))}
                  placeholder="Branding logo"
                  searchPlaceholder="Search images…"
                  title="Watermark image"
                />
              </label>
              <label>
                Corner
                <select
                  value={draft.watermark.position}
                  onChange={(event) =>
                    setWatermark(
                      "position",
                      event.target.value as DisplayWatermarkPosition,
                    )
                  }
                >
                  <option value="top-left">Top left</option>
                  <option value="top-center">Top centre</option>
                  <option value="top-right">Top right</option>
                  <option value="center-left">Centre left</option>
                  <option value="center-right">Centre right</option>
                  <option value="bottom-left">Bottom left</option>
                  <option value="bottom-center">Bottom centre</option>
                  <option value="bottom-right">Bottom right</option>
                </select>
              </label>
              <label>
                Size (vw)
                <input
                  type="number"
                  min={0.5}
                  max={60}
                  step={0.5}
                  value={draft.watermark.size}
                  onChange={(event) =>
                    setWatermark("size", numberValue(event.target.value, 10))
                  }
                />
              </label>
              <label>
                Opacity · {Math.round(draft.watermark.opacity * 100)}%
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(draft.watermark.opacity * 100)}
                  onChange={(event) =>
                    setWatermark("opacity", Number(event.target.value) / 100)
                  }
                />
              </label>
              <label className="checkbox output-checkbox">
                <input
                  type="checkbox"
                  checked={draft.watermark.halo}
                  onChange={(event) => setWatermark("halo", event.target.checked)}
                />
                Halo / shadow
              </label>
            </div>
            <p className="hint">
              A fixed overlay on this output. Choose the branding logo or an image from the image
              library (upload logos under Images), pin it to a corner, then set its size, opacity
              and halo. The watermark stays visible while pages are blank or changing.
            </p>
          </section>

          <section className="output-form-section">
            <h3>Streaming</h3>
            <div className="output-form-grid">
              <label className="checkbox output-checkbox">
                <input
                  type="checkbox"
                  checked={draft.stream.ndi.enabled}
                  onChange={(event) => setNdi("enabled", event.target.checked)}
                />
                Publish as NDI
              </label>
              <label>
                NDI source name
                <input
                  value={draft.stream.ndi.sourceName ?? ""}
                  onChange={(event) =>
                    setNdi("sourceName", event.target.value.trim() || null)
                  }
                  placeholder={draft.friendlyName || draft.label}
                />
              </label>
              <label className="grow">
                NDI resolutions
                <input
                  key={`${draft.id}:ndi-resolutions`}
                  defaultValue={draft.stream.ndi.resolutions.join(", ")}
                  onBlur={(event) => {
                    const list = event.target.value
                      .split(/[,\s]+/)
                      .map((entry) => entry.trim().toLowerCase())
                      .filter((entry) => /^\d{3,5}x\d{3,5}$/.test(entry));
                    if (!list.length) {
                      event.target.value = draft.stream.ndi.resolutions.join(", ");
                      return;
                    }
                    setNdi(
                      "resolutions",
                      [...new Set(list)].slice(0, 6),
                    );
                  }}
                  placeholder="1920x1080, 1280x720"
                  title="One NDI source is advertised for each resolution"
                />
              </label>
              <label>
                NDI format
                <select
                  value={draft.stream.ndi.format}
                  onChange={(event) =>
                    setNdi(
                      "format",
                      event.target.value as DisplayOutput["stream"]["ndi"]["format"],
                    )
                  }
                >
                  <option value="uyvy">UYVY 4:2:2</option>
                  <option value="bgra">BGRA</option>
                </select>
              </label>
              <label>
                NDI transport
                <select
                  value={draft.stream.ndi.transport}
                  onChange={(event) =>
                    setNdi(
                      "transport",
                      event.target
                        .value as DisplayOutput["stream"]["ndi"]["transport"],
                    )
                  }
                >
                  <option value="unicast">Unicast</option>
                  <option value="multicast">Multicast</option>
                </select>
              </label>
              <label>
                NDI protocol
                <select
                  value={draft.stream.ndi.protocol}
                  onChange={(event) =>
                    setNdi(
                      "protocol",
                      event.target
                        .value as DisplayOutput["stream"]["ndi"]["protocol"],
                    )
                  }
                >
                  <option value="udp">UDP media</option>
                  <option value="tcp">TCP media</option>
                </select>
              </label>
              {draft.stream.ndi.transport === "multicast" && (
                <label>
                  Multicast address
                  <input
                    value={draft.stream.ndi.multicastAddress ?? ""}
                    onChange={(event) =>
                      setNdi(
                        "multicastAddress",
                        event.target.value.trim() || null,
                      )
                    }
                    placeholder="239.x.x.x"
                  />
                </label>
              )}
            </div>
            <div className="output-form-grid">
              <label className="checkbox output-checkbox">
                <input
                  type="checkbox"
                  checked={draft.stream.teleport.enabled}
                  onChange={(event) =>
                    setTeleport("enabled", event.target.checked)
                  }
                />
                Publish with OBS Teleport
              </label>
              <label>
                TCP port
                <input
                  type="number"
                  min={0}
                  max={65535}
                  value={draft.stream.teleport.port}
                  onChange={(event) =>
                    setTeleport("port", numberValue(event.target.value, 0))
                  }
                  title="Use this port as the Manual IP in OBS Teleport; 0 disables the listener"
                />
              </label>
              <label>
                Teleport resolution
                <input
                  key={`${draft.id}:teleport-resolution`}
                  defaultValue={draft.stream.teleport.resolution}
                  onBlur={(event) => {
                    const value = event.target.value.trim().toLowerCase();
                    if (/^\d{3,5}x\d{3,5}$/.test(value)) {
                      setTeleport("resolution", value);
                    } else {
                      event.target.value = draft.stream.teleport.resolution;
                    }
                  }}
                  placeholder="1920x1080"
                />
              </label>
              <label>
                Teleport quality · {draft.stream.teleport.quality}%
                <input
                  type="range"
                  min={10}
                  max={100}
                  value={draft.stream.teleport.quality}
                  onChange={(event) =>
                    setTeleport("quality", Number(event.target.value))
                  }
                />
              </label>
            </div>
            <div className="output-form-section cast-section">
              <h4>Chromecast / Google TV</h4>
              <div className="output-form-grid">
                <label className="grow">
                  Device address
                  <input
                    value={castHost}
                    onChange={(event) => setCastHost(event.target.value)}
                    placeholder="192.168.1.50 or chromecast.local"
                  />
                </label>
                <label className="checkbox output-checkbox">
                  <input
                    type="checkbox"
                    checked={castAudio}
                    onChange={(event) => setCastAudio(event.target.checked)}
                  />
                  Cast audio
                </label>
                <div className="button-row cast-actions">
                  <button
                    type="button"
                    className="button primary small"
                    disabled={
                      castBusy || !streamer?.available || !draft.enabled || creatingScope !== null
                    }
                    onClick={() => void startCast(castHost)}
                  >
                    Cast this output
                  </button>
                  <button
                    type="button"
                    className="button ghost small"
                    disabled={castBusy || !streamer?.available}
                    onClick={() => void discoverCasts()}
                  >
                    {castBusy ? "Working…" : "Discover devices"}
                  </button>
                  <button
                    type="button"
                    className="button ghost small"
                    disabled={castBusy || !streamer?.available || !outputCasts.length}
                    onClick={() => void stopCast()}
                  >
                    Stop all
                  </button>
                </div>
              </div>
              {castDevices.length > 0 && (
                <div className="cast-device-list">
                  {castDevices.map((device) => (
                    <button
                      key={device.id || device.host}
                      type="button"
                      className="button ghost small"
                      disabled={
                        castBusy || !streamer?.available || !draft.enabled || creatingScope !== null
                      }
                      onClick={() => void startCast(device.host, device.name)}
                      title={`${device.host}:${device.port}`}
                    >
                      {device.name}
                      {device.model ? ` · ${device.model}` : ""}
                    </button>
                  ))}
                </div>
              )}
              {outputCasts.length > 0 && (
                <div className="cast-device-list">
                  {outputCasts.map((cast) => (
                    <span key={cast.host} className={`cast-state ${cast.state}`}>
                      {cast.name || cast.host} · {cast.state}
                      {cast.error ? `: ${cast.error}` : ""}
                      {cast.frames > 0 ? ` · ${cast.frames} frames` : ""}
                      <button
                        type="button"
                        className="button ghost small"
                        disabled={castBusy || !streamer?.available}
                        onClick={() => void stopCast(cast.host)}
                      >
                        Stop
                      </button>
                    </span>
                  ))}
                </div>
              )}
              {castError && <p className="form-error">{castError}</p>}
              <p className="hint">
                Casts the selected output to a Chromecast or Google TV using a low-latency
                fragmented MP4 stream. Discovery uses mDNS; enter a direct IP when discovery
                is blocked. Audio needs ffmpeg and PulseAudio/PipeWire on the streamer host,
                and the output must have video audio enabled.
              </p>
            </div>
            <p className="hint">
              Streaming is provided by the optional Service Maestro Streamer companion.
              NDI uses the installed NDI runtime; its transport/protocol hints are
              negotiated by that runtime, so the effective network path may differ.
              Teleport connects to OBS Teleport via Manual IP and TCP port. Capture
              workers start on demand and suspend when nothing is consuming them.
            </p>
          </section>

          <section className="output-form-section">
            <h3>Images</h3>
            <div className="output-form-grid">
              <label>
                Image max height (%)
                <input
                  type="number"
                  min={5}
                  max={100}
                  value={draft.image.maxHeightPercent ?? ""}
                  onChange={(event) => setImage("maxHeightPercent", nullableNumber(event.target.value))}
                  placeholder="Inherit"
                />
              </label>
              <label>
                Image padding (px)
                <input
                  type="number"
                  min={0}
                  max={200}
                  value={draft.image.padding ?? ""}
                  onChange={(event) => setImage("padding", nullableNumber(event.target.value))}
                  placeholder="Inherit"
                />
              </label>
            </div>
            <p className="hint">
              Blank image values inherit the global display settings; the lower-third defaults to
              its own image height and padding.
            </p>
          </section>
        </ReadOnlyFieldset>
      ) : (
        <section className="panel empty-state">Create an output to get started.</section>
      )}
    </div>
  );
}
