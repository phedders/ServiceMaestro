import { useEffect, useRef, useState } from "react";
import {
  X32_CONTROL_TARGETS,
  X32_TARGET_LABELS,
  X32_TARGET_LIMITS,
  x32ControlKey,
  type X32Command,
  type X32ControlTarget,
  type X32Status,
} from "@sm/shared";
import { useAdapters } from "../adapters";
import { api, ApiError } from "../api";

interface X32SliderConfig {
  id: string;
  target: X32ControlTarget;
  number?: number;
  label: string;
}

const STORAGE_KEY = "sm-x32-sliders-v1";

function sliderId(target: X32ControlTarget, number?: number): string {
  return `${target}:${number ?? 0}`;
}

function sliderLabel(target: X32ControlTarget, number?: number): string {
  return X32_TARGET_LIMITS[target] === null
    ? X32_TARGET_LABELS[target]
    : `${X32_TARGET_LABELS[target]} ${number}`;
}

function defaultSliders(): X32SliderConfig[] {
  return [1, 2, 3, 4].map((number) => ({
    id: sliderId("dca", number),
    target: "dca" as const,
    number,
    label: sliderLabel("dca", number),
  }));
}

function normaliseSlider(value: unknown): X32SliderConfig | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const candidate = value as Record<string, unknown>;
  const target = candidate.target;
  if (
    typeof target !== "string" ||
    !X32_CONTROL_TARGETS.includes(target as X32ControlTarget)
  ) {
    return null;
  }
  const typedTarget = target as X32ControlTarget;
  const limit = X32_TARGET_LIMITS[typedTarget];
  let number: number | undefined;
  if (limit !== null) {
    const raw = Number(candidate.number);
    if (!Number.isInteger(raw) || raw < 1 || raw > limit) return null;
    number = raw;
  }
  return {
    id: sliderId(typedTarget, number),
    target: typedTarget,
    number,
    label:
      typeof candidate.label === "string" && candidate.label.trim()
        ? candidate.label.trim().slice(0, 80)
        : sliderLabel(typedTarget, number),
  };
}

function loadSliders(): X32SliderConfig[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultSliders();
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return defaultSliders();
    const sliders = parsed
      .map(normaliseSlider)
      .filter((slider): slider is X32SliderConfig => slider !== null);
    return sliders.length ? sliders : defaultSliders();
  } catch {
    return defaultSliders();
  }
}

export function X32Controls({
  notify,
  disabled = false,
}: {
  notify: (text: string, kind?: "info" | "error") => void;
  disabled?: boolean;
}) {
  const { x32Enabled } = useAdapters();
  const [status, setStatus] = useState<X32Status | null>(null);
  const [sliders, setSliders] = useState<X32SliderConfig[]>(loadSliders);
  const [values, setValues] = useState<Record<string, number>>({});
  const [sending, setSending] = useState<string | null>(null);
  const [draftTarget, setDraftTarget] = useState<X32ControlTarget>("dca");
  const [draftNumber, setDraftNumber] = useState(1);
  const [draftLabel, setDraftLabel] = useState("");
  const dragging = useRef(new Set<string>());

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(sliders));
    } catch {
      // Slider selection still works for this session when storage is unavailable.
    }
  }, [sliders]);

  useEffect(() => {
    if (!x32Enabled) return;
    let cancelled = false;
    const refresh = async () => {
      try {
        const result = await api.x32Status();
        if (cancelled) return;
        setStatus(result.status);
        setValues((current) => {
          const next = { ...current };
          for (const [key, value] of Object.entries(result.status.state.faders)) {
            if (!dragging.current.has(key)) next[key] = value;
          }
          return next;
        });
      } catch {
        if (!cancelled) setStatus(null);
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 2_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [x32Enabled]);

  if (!x32Enabled) return null;

  const limit = X32_TARGET_LIMITS[draftTarget];

  function addSlider() {
    const number = limit === null ? undefined : Math.max(1, Math.min(limit, draftNumber));
    const id = sliderId(draftTarget, number);
    const slider: X32SliderConfig = {
      id,
      target: draftTarget,
      number,
      label: draftLabel.trim() || sliderLabel(draftTarget, number),
    };
    setSliders((current) =>
      current.some((entry) => entry.id === id) ? current : [...current, slider],
    );
    setDraftLabel("");
  }

  function removeSlider(id: string) {
    setSliders((current) => current.filter((slider) => slider.id !== id));
  }

  async function send(command: X32Command) {
    const key = x32ControlKey(command.target, command.number);
    setSending(key);
    try {
      const result = await api.sendX32Command(command);
      setStatus(result.status);
      setValues((current) => {
        const next = { ...current };
        for (const [stateKey, value] of Object.entries(result.status.state.faders)) {
          if (!dragging.current.has(stateKey)) next[stateKey] = value;
        }
        return next;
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

  const model = status?.model ?? null;
  if (model !== "x32") {
    return (
      <section className="panel wide-panel x32-controls-panel">
        <div className="panel-heading">
          <div>
            <h2>X32 audio desk</h2>
            <p className="muted">
              {model
                ? `${status?.modelDescription ?? model} is connected to this adapter. X32 sliders are hidden.`
                : status?.configured
                  ? "Waiting for the bridge to report an x32 device."
                  : "Configure the X32 adapter with an AV-WS-Bridge x32 device to show sliders."}
            </p>
          </div>
          <span className={`badge ${status?.connected ? "live" : ""}`}>
            {status?.connected ? "Connected" : status?.configured ? "Disconnected" : "Not configured"}
          </span>
        </div>
      </section>
    );
  }

  return (
    <section className="panel wide-panel x32-controls-panel">
      <div className="panel-heading">
        <div>
          <h2>X32 audio desk</h2>
          <p className="muted">
            {status?.midiSource
              ? `MIDI monitor: ${status.midiSource}`
              : "Select DCA, channel and matrix faders to monitor and control."}
          </p>
        </div>
        <span className={`badge ${status?.connected ? "live" : ""}`}>
          {status?.connected ? "Connected" : status?.configured ? "Disconnected" : "Not configured"}
        </span>
      </div>

      <div className="x32-add-row">
        <select
          value={draftTarget}
          onChange={(event) => {
            const target = event.target.value as X32ControlTarget;
            setDraftTarget(target);
            setDraftNumber(1);
          }}
          title="Choose the X32 control type"
        >
          {X32_CONTROL_TARGETS.map((target) => (
            <option key={target} value={target}>
              {X32_TARGET_LABELS[target]}
            </option>
          ))}
        </select>
        {limit !== null && (
          <select
            value={draftNumber}
            onChange={(event) => setDraftNumber(Number(event.target.value))}
            title={`Choose ${X32_TARGET_LABELS[draftTarget].toLowerCase()} number`}
          >
            {Array.from({ length: limit }, (_, index) => index + 1).map((number) => (
              <option key={number} value={number}>
                {number}
              </option>
            ))}
          </select>
        )}
        <input
          value={draftLabel}
          onChange={(event) => setDraftLabel(event.target.value)}
          placeholder="Optional label"
          maxLength={80}
          title="Optional slider label"
        />
        <button type="button" className="button ghost small" onClick={addSlider}>
          Add slider
        </button>
      </div>

      {sliders.length === 0 ? (
        <p className="muted">No sliders selected. Add a DCA, channel or matrix above.</p>
      ) : (
        <div className="x32-slider-list">
          {sliders.map((slider) => {
            const key = x32ControlKey(slider.target, slider.number);
            const value = values[key] ?? 0;
            const muted = status?.state.mutes[key] === true;
            return (
              <div className="x32-slider" key={slider.id}>
                <div className="x32-slider-head">
                  <strong>{slider.label}</strong>
                  <span>
                    <button
                      type="button"
                      className={`button small ${muted ? "primary" : "ghost"}`}
                      disabled={disabled || sending === key}
                      onClick={() =>
                        void send({
                          command: "mute",
                          target: slider.target,
                          number: slider.number,
                          active: !muted,
                        })
                      }
                      title={`${muted ? "Unmute" : "Mute"} ${slider.label}`}
                    >
                      {muted ? "Muted" : "Mute"}
                    </button>
                    <button
                      type="button"
                      className="button ghost small"
                      onClick={() => removeSlider(slider.id)}
                      title={`Remove ${slider.label}`}
                    >
                      Remove
                    </button>
                  </span>
                </div>
                <span className="x32-slider-row">
                  <input
                    type="range"
                    min={0}
                    max={127}
                    value={value}
                    disabled={disabled || sending === key}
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
                      void send({
                        command: "fader",
                        target: slider.target,
                        number: slider.number,
                        value: next,
                      });
                    }}
                    onKeyUp={(event) =>
                      void send({
                        command: "fader",
                        target: slider.target,
                        number: slider.number,
                        value: Number(event.currentTarget.value),
                      })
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
