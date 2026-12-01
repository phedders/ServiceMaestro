import { useEffect, useRef, useState } from "react";
import type { V1HdCommand, V1HdStatus } from "@sm/shared";
import { useAdapters } from "../adapters";
import { api, ApiError } from "../api";

export function V1HdControls({
  notify,
  disabled = false,
}: {
  notify: (text: string, kind?: "info" | "error") => void;
  disabled?: boolean;
}) {
  const { v1hdEnabled } = useAdapters();
  const [status, setStatus] = useState<V1HdStatus | null>(null);
  const [sending, setSending] = useState(false);
  const [fader, setFader] = useState(0);
  const [outputFade, setOutputFade] = useState(0);
  const dragging = useRef(false);

  useEffect(() => {
    if (!v1hdEnabled) return;
    let cancelled = false;
    const refresh = async () => {
      try {
        const result = await api.v1hdStatus();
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
  }, [v1hdEnabled]);

  if (!v1hdEnabled) return null;

  async function send(command: V1HdCommand) {
    setSending(true);
    try {
      const result = await api.sendV1HdCommand(command);
      setStatus(result.status);
      setFader(result.status.state.fader);
      setOutputFade(result.status.state.outputFade);
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not send the V-1HD command",
        "error",
      );
    } finally {
      setSending(false);
    }
  }

  const state = status?.state;
  return (
    <section className="panel wide-panel v1hd-controls-panel">
      <div className="panel-heading">
        <div>
          <h2>Roland V-1HD</h2>
          <p className="muted">
            {status?.midiSource
              ? `MIDI bridge: ${status.midiSource}`
              : "Controls for the remote V-1HD mixer."}
          </p>
        </div>
        <span className={`badge ${status?.connected ? "live" : ""}`}>
          {status?.connected ? "Connected" : status?.configured ? "Disconnected" : "Not configured"}
        </span>
      </div>

      <div className="v1hd-bank-grid">
        {(["A", "B"] as const).map((bank) => {
          const active = bank === "A" ? state?.inputA : state?.inputB;
          return (
            <div className="v1hd-bank" key={bank}>
              <span>Bank {bank}</span>
              <div className="v1hd-input-buttons">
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

      <div className="v1hd-transformer-row">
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

      <div className="v1hd-slider-grid">
        <label>
          Transformer slider
          <span className="v1hd-slider-row">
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
          <span className="v1hd-slider-row">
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
