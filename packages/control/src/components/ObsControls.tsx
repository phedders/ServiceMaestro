import { useEffect, useState } from "react";
import type { ObsPublicControl, ObsStatus } from "@sm/shared";
import { api, ApiError } from "../api";

export function ObsControls({
  notify,
  disabled = false,
}: {
  notify: (text: string, kind?: "info" | "error") => void;
  disabled?: boolean;
}) {
  const [controls, setControls] = useState<ObsPublicControl[]>([]);
  const [status, setStatus] = useState<ObsStatus | null>(null);
  const [sending, setSending] = useState<string | null>(null);

  useEffect(() => {
    api
      .obsControls()
      .then((result) => setControls(result.controls))
      .catch(() => setControls([]));
  }, []);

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

  if (!controls.length) return null;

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

  return (
    <section className="panel wide-panel obs-controls-panel">
      <div className="panel-heading">
        <div>
          <h2>OBS controls</h2>
          <p className="muted">Send configured commands to the OBS WebSocket connection.</p>
        </div>
        {status?.streaming && <span className="badge live">Streaming</span>}
      </div>
      <div className="obs-control-grid">
        {controls.map((control) => {
          const liveStream = Boolean(status?.streaming && control.streamAction);
          return (
            <button
              key={control.id}
              type="button"
              className={`button small ${liveStream ? "obs-stream-live" : "ghost"}`}
              disabled={disabled || sending === control.id}
              onClick={() => void send(control)}
              title={
                liveStream
                  ? `${control.label} — OBS is currently streaming`
                  : `Send ${control.label} to OBS`
              }
            >
              {sending === control.id ? "Sending…" : control.label}
            </button>
          );
        })}
      </div>
    </section>
  );
}
