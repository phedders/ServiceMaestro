import { useEffect, useRef, useState } from "react";
import type {
  AvBridgeCommand,
  AvBridgeDeviceStatus,
  AvBridgeState,
  AvBridgeStatus,
  X32State,
} from "@sm/shared";
import { x32ControlKey } from "@sm/shared";
import { useAdapters } from "../adapters";
import { api, ApiError } from "../api";

type SendCommand = (command: AvBridgeCommand) => Promise<void>;

function V1HdDevice({
  device,
  notify,
  disabled,
  send,
}: {
  device: AvBridgeDeviceStatus;
  notify: (text: string, kind?: "info" | "error") => void;
  disabled: boolean;
  send: SendCommand;
}) {
  const state = device.state as AvBridgeState;
  const [fader, setFader] = useState(state.fader ?? 0);
  const [outputFade, setOutputFade] = useState(state.outputFade ?? 0);
  const dragging = useRef(false);

  useEffect(() => {
    if (!dragging.current) {
      setFader(state.fader ?? 0);
      setOutputFade(state.outputFade ?? 0);
    }
  }, [state.fader, state.outputFade]);

  async function command(next: Omit<AvBridgeCommand, "connectionId" | "deviceId">) {
    try {
      await send({
        ...next,
        connectionId: device.connectionId,
        deviceId: device.id,
      });
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not send the AV Bridge command",
        "error",
      );
    }
  }

  const offline = !device.deviceConnected;
  return (
    <section className="panel wide-panel avbridge-controls-panel">
      <div className="panel-heading">
        <div>
          <h2>Roland V-1HD · {device.id}</h2>
          <p className="muted">
            {device.midiSource ? `MIDI bridge: ${device.midiSource}` : "Remote V-1HD mixer."}
          </p>
        </div>
        <span className={`badge ${device.connected ? "live" : ""}`}>
          {device.deviceConnected
            ? "Connected"
            : device.connected
              ? "Device offline"
              : "Disconnected"}
        </span>
      </div>

      <div className="avbridge-bank-grid">
        {(["A", "B"] as const).map((bank) => {
          const active = bank === "A" ? state.inputA : state.inputB;
          return (
            <div className="avbridge-bank" key={bank}>
              <span>Bank {bank}</span>
              <div className="avbridge-input-buttons">
                {[1, 2, 3, 4].map((input) => (
                  <button
                    key={input}
                    type="button"
                    className={`button small ${active === input ? "primary" : "ghost"}`}
                    disabled={disabled || offline}
                    onClick={() => void command({ command: "input", bank, input })}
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
          const active = bank === "A" ? state.transformerA : state.transformerB;
          return (
            <button
              key={bank}
              type="button"
              className={`button small ${active ? "primary" : "ghost"}`}
              disabled={disabled || offline}
              onClick={() => void command({ command: "transformer", bank, active: !active })}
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
              onPointerUp={(event) => {
                const value = Number(event.currentTarget.value);
                dragging.current = false;
                setFader(value);
                void command({ command: "fader", value });
              }}
              onKeyUp={(event) =>
                void command({ command: "fader", value: Number(event.currentTarget.value) })
              }
              disabled={disabled || offline}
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
              onPointerUp={(event) => {
                const value = Number(event.currentTarget.value);
                dragging.current = false;
                setOutputFade(value);
                void command({ command: "outputFade", value });
              }}
              onKeyUp={(event) =>
                void command({
                  command: "outputFade",
                  value: Number(event.currentTarget.value),
                })
              }
              disabled={disabled || offline}
            />
            <strong>{outputFade}</strong>
          </span>
        </label>
      </div>
    </section>
  );
}

function X32Device({
  device,
  notify,
  disabled,
  send,
}: {
  device: AvBridgeDeviceStatus;
  notify: (text: string, kind?: "info" | "error") => void;
  disabled: boolean;
  send: SendCommand;
}) {
  const state = device.state as X32State;
  const [values, setValues] = useState<Record<string, number>>({});
  const [sending, setSending] = useState<string | null>(null);
  const dragging = useRef(new Set<string>());

  useEffect(() => {
    setValues((current) => {
      const next = { ...current };
      for (const [key, value] of Object.entries(state.faders ?? {})) {
        if (!dragging.current.has(key)) next[key] = value;
      }
      return next;
    });
  }, [state.faders]);

  async function command(next: Omit<AvBridgeCommand, "connectionId" | "deviceId">, key: string) {
    setSending(key);
    try {
      await send({
        ...next,
        connectionId: device.connectionId,
        deviceId: device.id,
      });
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not send the X32 command",
        "error",
      );
    } finally {
      setSending(null);
    }
  }

  const offline = !device.deviceConnected;
  return (
    <section className="panel wide-panel x32-controls-panel">
      <div className="panel-heading">
        <div>
          <h2>X32 audio desk · {device.id}</h2>
          <p className="muted">
            {device.midiSource
              ? `MIDI monitor: ${device.midiSource}`
              : "Remote X32 mixer."}
          </p>
        </div>
        <span className={`badge ${device.connected ? "live" : ""}`}>
          {device.deviceConnected
            ? "Connected"
            : device.connected
              ? "Device offline"
              : "Disconnected"}
        </span>
      </div>

      {device.x32Sliders.length === 0 ? (
        <p className="muted">
          No X32 sliders configured. Add them under Settings → AV Bridge.
        </p>
      ) : (
        <div className="x32-slider-list">
          {device.x32Sliders.map((slider) => {
            const key = x32ControlKey(slider.target, slider.number);
            const value = values[key] ?? 0;
            const muted = state.mutes?.[key] === true;
            return (
              <div className="x32-slider" key={slider.id}>
                <div className="x32-slider-head">
                  <strong>{slider.label}</strong>
                  <span>
                    <button
                      type="button"
                      className={`button small ${muted ? "primary" : "ghost"}`}
                      disabled={disabled || offline || sending === key}
                      onClick={() =>
                        void command(
                          {
                            command: "mute",
                            target: slider.target,
                            number: slider.number,
                            active: !muted,
                          },
                          key,
                        )
                      }
                      title={`${muted ? "Unmute" : "Mute"} ${slider.label}`}
                    >
                      {muted ? "Muted" : "Mute"}
                    </button>
                  </span>
                </div>
                <span className="x32-slider-row">
                  <input
                    type="range"
                    min={0}
                    max={127}
                    value={value}
                    disabled={disabled || offline || sending === key}
                    onPointerDown={() => {
                      dragging.current.add(key);
                    }}
                    onChange={(event) =>
                      setValues((current) => ({
                        ...current,
                        [key]: Number(event.target.value),
                      }))
                    }
                    onPointerUp={(event) => {
                      const next = Number(event.currentTarget.value);
                      dragging.current.delete(key);
                      setValues((current) => ({ ...current, [key]: next }));
                      void command(
                        {
                          command: "fader",
                          target: slider.target,
                          number: slider.number,
                          value: next,
                        },
                        key,
                      );
                    }}
                    onKeyUp={(event) =>
                      void command(
                        {
                          command: "fader",
                          target: slider.target,
                          number: slider.number,
                          value: Number(event.currentTarget.value),
                        },
                        key,
                      )
                    }
                  />
                  <strong>{value}</strong>
                </span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

export function AvBridgeControls({
  notify,
  disabled = false,
}: {
  notify: (text: string, kind?: "info" | "error") => void;
  disabled?: boolean;
}) {
  const { avBridgeEnabled } = useAdapters();
  const [status, setStatus] = useState<AvBridgeStatus | null>(null);

  useEffect(() => {
    if (!avBridgeEnabled) return;
    let cancelled = false;
    const refresh = async () => {
      try {
        const result = await api.avBridgeStatus();
        if (!cancelled) setStatus(result.status);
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
    const result = await api.sendAvBridgeCommand(command);
    setStatus(result.status);
  }

  const v1hd = (status?.devices ?? []).filter(
    (device) => device.enabled && device.model === "v1hd",
  );
  const x32 = (status?.devices ?? []).filter(
    (device) => device.enabled && device.model === "x32",
  );

  if (!v1hd.length && !x32.length) return null;

  return (
    <>
      {v1hd.map((device) => (
        <V1HdDevice
          key={`${device.connectionId}:${device.id}`}
          device={device}
          notify={notify}
          disabled={disabled}
          send={send}
        />
      ))}
      {x32.map((device) => (
        <X32Device
          key={`${device.connectionId}:${device.id}`}
          device={device}
          notify={notify}
          disabled={disabled}
          send={send}
        />
      ))}
    </>
  );
}
