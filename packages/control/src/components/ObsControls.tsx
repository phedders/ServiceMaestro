import { useEffect, useState } from "react";
import type { ObsPublicControl } from "@sm/shared";
import { api, ApiError } from "../api";

export function ObsControls({
  notify,
  disabled = false,
}: {
  notify: (text: string, kind?: "info" | "error") => void;
  disabled?: boolean;
}) {
  const [controls, setControls] = useState<ObsPublicControl[]>([]);
  const [sending, setSending] = useState<string | null>(null);

  useEffect(() => {
    api
      .obsControls()
      .then((result) => setControls(result.controls))
      .catch(() => setControls([]));
  }, []);

  if (!controls.length) return null;

  async function send(control: ObsPublicControl) {
    setSending(control.id);
    try {
      await api.sendObsControl(control.id);
      notify(`Sent ${control.label} to OBS`);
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
      </div>
      <div className="obs-control-grid">
        {controls.map((control) => (
          <button
            key={control.id}
            type="button"
            className="button ghost small"
            disabled={disabled || sending === control.id}
            onClick={() => void send(control)}
            title={`Send ${control.label} to OBS`}
          >
            {sending === control.id ? "Sending…" : control.label}
          </button>
        ))}
      </div>
    </section>
  );
}
