import { useEffect, useState } from "react";
import type {
  ObsControlPlacement,
  ObsPublicControl,
  ObsStatus,
} from "@sm/shared";
import { api, ApiError } from "../api";

function useObsControls(
  placement: Exclude<ObsControlPlacement, "both">,
  notify: (text: string, kind?: "info" | "error") => void,
) {
  const [controls, setControls] = useState<ObsPublicControl[]>([]);
  const [status, setStatus] = useState<ObsStatus | null>(null);
  const [sending, setSending] = useState<string | null>(null);

  useEffect(() => {
    api
      .obsControls()
      .then((result) =>
        setControls(
          result.controls.filter(
            (control) => control.placement === placement || control.placement === "both",
          ),
        ),
      )
      .catch(() => setControls([]));
  }, [placement]);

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

  return { controls, status, sending, send };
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
        return (
          <button
            key={control.id}
            type="button"
            className={`button small ${liveStream ? "obs-stream-live" : "ghost"}`}
            disabled={disabled || sending === control.id}
            onClick={() => send(control)}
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
  );
}

export function ObsControls({
  notify,
  disabled = false,
}: {
  notify: (text: string, kind?: "info" | "error") => void;
  disabled?: boolean;
}) {
  const { controls, status, sending, send } = useObsControls("obs", notify);
  if (!controls.length) return null;
  return (
    <section className="panel wide-panel obs-controls-panel">
      <div className="panel-heading">
        <div>
          <h2>OBS controls</h2>
          <p className="muted">Send configured commands to the OBS WebSocket connection.</p>
        </div>
        {status?.streaming && <span className="badge live">Streaming</span>}
      </div>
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
