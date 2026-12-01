import { useEffect, useState } from "react";
import type {
  ObsControlPlacement,
  ObsPublicControl,
  ObsSourceOverride,
  ObsStatus,
} from "@sm/shared";
import { api, ApiError } from "../api";

function useObsControls(
  placement: Exclude<ObsControlPlacement, "both">,
  notify: (text: string, kind?: "info" | "error") => void,
) {
  const [controls, setControls] = useState<ObsPublicControl[]>([]);
  const [status, setStatus] = useState<ObsStatus | null>(null);
  const [sourceOverride, setSourceOverride] = useState<ObsSourceOverride | null>(null);
  const [sources, setSources] = useState<string[]>([]);
  const [loadingSources, setLoadingSources] = useState(false);
  const [savingSource, setSavingSource] = useState(false);
  const [sending, setSending] = useState<string | null>(null);

  useEffect(() => {
    api
      .obsControls()
      .then((result) => {
        setControls(
          result.controls.filter(
            (control) => control.placement === placement || control.placement === "both",
          ),
        );
        setSourceOverride(result.sourceOverride);
      })
      .catch(() => {
        setControls([]);
        setSourceOverride(null);
      });
  }, [placement]);

  async function loadSources() {
    if (placement !== "obs") return;
    setLoadingSources(true);
    try {
      const result = await api.obsSources();
      setSources(result.sources);
    } catch (error) {
      notify(
        error instanceof ApiError
          ? error.message
          : "Could not read the OBS browser source list",
        "error",
      );
      setSources([]);
    } finally {
      setLoadingSources(false);
    }
  }

  useEffect(() => {
    if (placement !== "obs" || !sourceOverride?.enabled) {
      setSources([]);
      return;
    }
    void loadSources();
  }, [placement, sourceOverride?.enabled]);

  async function setSourceName(sourceName: string) {
    setSavingSource(true);
    try {
      const result = await api.setObsSourceName(sourceName);
      setSourceOverride(result.sourceOverride);
      notify(`OBS source set to ${result.sourceOverride.sourceName}`);
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not set the OBS source",
        "error",
      );
    } finally {
      setSavingSource(false);
    }
  }

  useEffect(() => {
    if (!controls.length) return;
    let cancelled = false;
    const refresh = async () => {
      try {
        const result = await api.obsStatus();
        if (!cancelled) setStatus(result.status);
      } catch {
        if (!cancelled) setStatus(null);
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 4_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [controls.length]);

  async function send(control: ObsPublicControl) {
    if (status?.streaming && control.streamAction !== "start") {
      if (!window.confirm(`Stop the OBS stream via “${control.label}”?`)) return;
    }
    setSending(control.id);
    try {
      await api.sendObsControl(control.id);
      notify(`Sent ${control.label} to OBS`);
      try {
        const result = await api.obsStatus();
        setStatus(result.status);
      } catch {
        // The command succeeded; status will refresh on the next poll.
      }
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : `Could not send ${control.label}`,
        "error",
      );
    } finally {
      setSending(null);
    }
  }

  return {
    controls,
    status,
    sourceOverride,
    sources,
    loadingSources,
    savingSource,
    sending,
    send,
    loadSources,
    setSourceName,
  };
}

function ObsControlButtons({
  controls,
  status,
  sending,
  disabled,
  compact = false,
  send,
}: {
  controls: ObsPublicControl[];
  status: ObsStatus | null;
  sending: string | null;
  disabled: boolean;
  compact?: boolean;
  send: (control: ObsPublicControl) => void;
}) {
  if (!controls.length) return null;
  return (
    <div className={`obs-control-grid ${compact ? "compact" : ""}`}>
      {controls.map((control) => {
        const liveStream = Boolean(status?.streaming && control.streamAction);
        const sceneState =
          control.sceneName && status
            ? status.programScene === control.sceneName
              ? "program"
              : status.studioMode && status.previewScene === control.sceneName
                ? "preview"
                : null
            : null;
        const variant = liveStream
          ? "obs-stream-live"
          : sceneState === "program"
            ? "obs-scene-program"
            : sceneState === "preview"
              ? "obs-scene-preview"
              : "ghost";
        return (
          <button
            key={control.id}
            type="button"
            className={`button small ${variant}`}
            disabled={disabled || sending === control.id}
            onClick={() => send(control)}
            title={
              liveStream
                ? `${control.label} — OBS is currently streaming`
                : sceneState === "program"
                  ? `${control.label} — current OBS program scene`
                  : sceneState === "preview"
                    ? `${control.label} — current OBS preview scene`
                    : `Send ${control.label} to OBS`
            }
          >
            {sending === control.id ? "Sending…" : control.label}
          </button>
        );
      })}
    </div>
  );
}

export function ObsControls({
  notify,
  disabled = false,
}: {
  notify: (text: string, kind?: "info" | "error") => void;
  disabled?: boolean;
}) {
  const {
    controls,
    status,
    sourceOverride,
    sources,
    loadingSources,
    savingSource,
    sending,
    send,
    loadSources,
    setSourceName,
  } = useObsControls("obs", notify);
  if (!controls.length && !sourceOverride?.enabled) return null;
  const sourceOptions = [
    "current",
    "interact",
    ...sources.filter((source) => !["current", "interact"].includes(source.toLowerCase())),
  ];
  const selectedSource = sourceOverride?.sourceName ?? "current";
  return (
    <section className="panel wide-panel obs-controls-panel">
      <div className="panel-heading">
        <div>
          <h2>OBS controls</h2>
          <p className="muted">Send configured commands to the OBS WebSocket connection.</p>
        </div>
        {status?.streaming && <span className="badge live">Streaming</span>}
      </div>
      {sourceOverride?.enabled && (
        <div className="obs-live-source-row">
          <label>
            OBS source
            <select
              value={selectedSource}
              onChange={(event) => void setSourceName(event.target.value)}
              disabled={savingSource}
              title="Browser source used by OpenLP page turns and OBS controls"
            >
              {sourceOptions.map((source) => (
                <option key={source} value={source}>
                  {source}
                </option>
              ))}
              {!sourceOptions.some(
                (source) => source.toLowerCase() === selectedSource.toLowerCase(),
              ) && <option value={selectedSource}>{selectedSource} (not in current list)</option>}
            </select>
          </label>
          <button
            type="button"
            className="button ghost small"
            onClick={() => void loadSources()}
            disabled={loadingSources}
            title="Read browser source names from OBS"
          >
            {loadingSources ? "Loading…" : "Refresh sources"}
          </button>
        </div>
      )}
      <ObsControlButtons
        controls={controls}
        status={status}
        sending={sending}
        disabled={disabled}
        send={send}
      />
    </section>
  );
}

export function ObsTransportControls({
  notify,
  disabled = false,
}: {
  notify: (text: string, kind?: "info" | "error") => void;
  disabled?: boolean;
}) {
  const { controls, status, sending, send } = useObsControls("transport", notify);
  if (!controls.length) return null;
  return (
    <div className="transport-row obs-transport-row">
      <ObsControlButtons
        controls={controls}
        status={status}
        sending={sending}
        disabled={disabled}
        compact
        send={send}
      />
    </div>
  );
}
