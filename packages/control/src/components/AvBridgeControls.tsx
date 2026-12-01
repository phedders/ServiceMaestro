import { useEffect, useRef, useState } from "react";
import type { AvBridgeCommand, AvBridgeStatus } from "@sm/shared";
import { useAdapters } from "../adapters";
import { api, ApiError } from "../api";

export function AvBridgeControls({
  notify,
  disabled = false,
}: {
  notify: (text: string, kind?: "info" | "error") => void;
  disabled?: boolean;
}) {
  const { avBridgeEnabled } = useAdapters();
  const [status, setStatus] = useState<AvBridgeStatus | null>(null);
  const [sending, setSending] = useState(false);
  const [fader, setFader] = useState(0);
  const [outputFade, setOutputFade] = useState(0);
  const dragging = useRef(false);

  useEffect(() => {
    if (!avBridgeEnabled) return;
    let cancelled = false;
    const refresh = async () => {
      try {
        const result = await api.avBridgeStatus();
        if (cancelled) return;
        setStatus(result.status);
        if (!dragging.current) {
          setFader(result.status.state.fader);
          setOutputFade(result.status.state.outputFade);
        }
      } catch {
        if (!cancelled) setStatus(null);
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 3_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [avBridgeEnabled]);

  if (!avBridgeEnabled) return null;

  async function send(command: AvBridgeCommand) {
    setSending(true);
    try {
      const result = await api.sendAvBridgeCommand(command);
      setStatus(result.status);
      setFader(result.status.state.fader);
      setOutputFade(result.status.state.outputFade);
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not send the AV Bridge command",
        "error",
      );
    } finally {
      setSending(false);
    }
  }

  const model = status?.model ?? null;
  if (model !== "v1hd") {
    return (
      <section className="panel wide-panel avbridge-controls-panel">
        <div className="panel-heading">
          <div>
            <h2>AV Bridge</h2>
            <p className="muted">
              {model
                ? `${status?.modelDescription ?? model} is connected. V-1HD input, transformer and fade controls are hidden. Use the MIDI controller adapter for generic devices.`
                : status?.configured
                  ? "Waiting for the bridge to report a device model. V-1HD controls appear only for a v1hd device."
                  : "Configure the AV Bridge adapter with a V-1HD bridge to show mixer controls."}
            </p>
          </div>
          <span className={`badge ${status?.connected ? "live" : ""}`}>
            {status?.connected ? "Connected" : status?.configured ? "Disconnected" : "Not configured"}
          </span>
        </div>
      </section>
    );
  }

  const state = status?.state;
  return (
    <section className="panel wide-panel avbridge-controls-panel">
      <div className="panel-heading">
        <div>
          <h2>AV Bridge</h2>
          <p className="muted">
            {status?.modelDescription
              ? `MIDI bridge: ${status.modelDescription}`
              : status?.midiSource
                ? `MIDI bridge: ${status.midiSource}`
                : "Controls for the remote vision mixer."}
          </p>
        </div>
        <span className={`badge ${status?.connected ? "live" : ""}`}>
          {status?.connected ? "Connected" : status?.configured ? "Disconnected" : "Not configured"}
        </span>
      </div>

      <div className="avbridge-bank-grid">
        {(["A", "B"] as const).map((bank) => {
          const active = bank === "A" ? state?.inputA : state?.inputB;
          return (
            <div className="avbridge-bank" key={bank}>
              <span>Bank {bank}</span>
              <div className="avbridge-input-buttons">
                {[1, 2, 3, 4].map((input) => (
                  <button
                    key={input}
                    type="button"
                    className={`button small ${active === input ? "primary" : "ghost"}`}
                    disabled={disabled || sending}
                    onClick={() => void send({ command: "input", bank, input })}
                    title={`Select input ${input} on bank ${bank}`}
                  >
                    {input}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      <div className="avbridge-transformer-row">
        {(["A", "B"] as const).map((bank) => {
          const active = bank === "A" ? state?.transformerA : state?.transformerB;
          return (
            <button
              key={bank}
              type="button"
              className={`button small ${active ? "primary" : "ghost"}`}
              disabled={disabled || sending}
              onClick={() =>
                void send({ command: "transformer", bank, active: !active })
              }
              title={`Toggle transformer ${bank}`}
            >
              Transformer {bank}
            </button>
          );
        })}
      </div>

      <div className="avbridge-slider-grid">
        <label>
          Transformer slider
          <span className="avbridge-slider-row">
            <input
              type="range"
              min={0}
              max={127}
              value={fader}
              onPointerDown={() => {
                dragging.current = true;
              }}
              onChange={(event) => setFader(Number(event.target.value))}
              onPointerUp={() => {
                dragging.current = false;
                void send({ command: "fader", value: fader });
              }}
              onKeyUp={() => void send({ command: "fader", value: fader })}
              disabled={disabled || sending}
            />
            <strong>{fader}</strong>
          </span>
        </label>
        <label>
          Output fade
          <span className="avbridge-slider-row">
            <input
              type="range"
              min={0}
              max={127}
              value={outputFade}
              onPointerDown={() => {
                dragging.current = true;
              }}
              onChange={(event) => setOutputFade(Number(event.target.value))}
              onPointerUp={() => {
                dragging.current = false;
                void send({ command: "outputFade", value: outputFade });
              }}
              onKeyUp={() => void send({ command: "outputFade", value: outputFade })}
              disabled={disabled || sending}
            />
            <strong>{outputFade}</strong>
          </span>
        </label>
      </div>
    </section>
  );
}
