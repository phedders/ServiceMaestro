import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { MqttPublicControl } from "@sm/shared";
import { useAdapters } from "../adapters";
import { api, ApiError } from "../api";

function feedbackStyle(control: MqttPublicControl): CSSProperties | undefined {
  const colour = control.feedback?.active ? control.feedback.colour : null;
  if (!colour) return undefined;
  return {
    borderColor: colour,
    color: colour,
    backgroundColor: `${colour}22`,
    boxShadow: `0 0 0 1px ${colour} inset`,
  };
}

export function MqttControls({
  placement,
  notify,
  onPublished,
}: {
  placement: "live" | "menu";
  notify: (text: string, kind?: "info" | "error") => void;
  onPublished?: () => void;
}) {
  const { mqttEnabled } = useAdapters();
  const [controls, setControls] = useState<MqttPublicControl[]>([]);
  const [selections, setSelections] = useState<Record<string, number>>({});
  const [sliderValues, setSliderValues] = useState<Record<string, number>>({});
  const [sliderTouched, setSliderTouched] = useState<Record<string, boolean>>({});
  const [publishing, setPublishing] = useState<string | null>(null);
  const refreshRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (!mqttEnabled) {
      setControls([]);
      refreshRef.current = () => undefined;
      return;
    }
    let active = true;
    const refresh = () => {
      if (document.visibilityState === "hidden") return;
      api
        .mqttControls()
        .then((result) => {
          if (!active) return;
          setControls((current) =>
            JSON.stringify(current) === JSON.stringify(result.controls)
              ? current
              : result.controls,
          );
        })
        .catch(() => undefined);
    };
    refreshRef.current = refresh;
    void refresh();
    const timer = window.setInterval(refresh, 750);
    const onVisibility = () => {
      if (!document.hidden) void refresh();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [mqttEnabled]);

  useEffect(() => {
    setSliderValues((current) => {
      const next = { ...current };
      for (const control of controls) {
        if (control.type !== "slider" || sliderTouched[control.id]) continue;
        const feedback = Number(control.feedback?.value);
        if (Number.isFinite(feedback)) {
          next[control.id] = Math.max(
            control.min,
            Math.min(control.max, Math.round(feedback)),
          );
        } else if (next[control.id] == null) {
          next[control.id] = control.min;
        }
      }
      return next;
    });
  }, [controls, sliderTouched]);

  if (!mqttEnabled) return null;
  const visible = controls.filter((control) => control.placement === placement);
  if (!visible.length) return null;

  async function publish(control: MqttPublicControl, sliderValue?: number) {
    setPublishing(control.id);
    try {
      const optionIndex = control.type === "select" ? selections[control.id] ?? 0 : undefined;
      const value =
        control.type === "slider"
          ? sliderValue ?? sliderValues[control.id] ?? control.min
          : undefined;
      await api.publishMqttControl(control.id, optionIndex, value);
      notify(
        control.type === "slider"
          ? `Sent ${control.label} (${value})`
          : `Sent ${control.label}`,
      );
      onPublished?.();
      window.setTimeout(() => refreshRef.current(), 250);
      window.setTimeout(() => refreshRef.current(), 900);
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : `Could not send ${control.label}`,
        "error",
      );
    } finally {
      setPublishing(null);
    }
  }

  function renderControl(control: MqttPublicControl) {
    const style = feedbackStyle(control);
        if (control.type === "slider") {
          const value = sliderValues[control.id] ?? control.min;
          return (
            <div className="mqtt-control mqtt-slider" key={control.id}>
              <span className="mqtt-slider-label" style={style}>
                {control.label}
              </span>
              <input
                type="range"
                min={control.min}
                max={control.max}
                value={value}
                aria-label={control.label}
                onChange={(event) => {
                  const next = Number(event.target.value);
                  setSliderTouched((current) => ({ ...current, [control.id]: true }));
                  setSliderValues((current) => ({ ...current, [control.id]: next }));
                }}
                onPointerUp={(event) =>
                  void publish(control, Number(event.currentTarget.value))
                }
                onKeyUp={(event) => {
                  if (
                    [
                      "ArrowLeft",
                      "ArrowRight",
                      "ArrowUp",
                      "ArrowDown",
                      "Home",
                      "End",
                      "PageUp",
                      "PageDown",
                    ].includes(event.key)
                  ) {
                    void publish(control, Number(event.currentTarget.value));
                  }
                }}
              />
              <span className="mqtt-slider-value" style={style}>
                {value}
              </span>
              <button
                type="button"
                className="button ghost small"
                onClick={() => void publish(control, value)}
                disabled={publishing === control.id}
                title={`Send ${control.label} to MQTT`}
              >
                {publishing === control.id ? "Sending…" : "Send"}
              </button>
            </div>
          );
        }
        if (control.type === "select") {
          return (
            <div className="mqtt-control" key={control.id}>
              <select
                value={String(selections[control.id] ?? 0)}
                onChange={(event) =>
                  setSelections((current) => ({
                    ...current,
                    [control.id]: Number(event.target.value),
                  }))
                }
                title={`Choose an argument for ${control.label}`}
              >
                {control.options.map((option, index) => (
                  <option key={`${control.id}-${index}`} value={index}>
                    {option.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="button ghost small"
                style={style}
                onClick={() => void publish(control)}
                disabled={publishing === control.id}
                title={`Send ${control.label} to MQTT`}
              >
                {publishing === control.id ? "Sending…" : control.label}
              </button>
            </div>
          );
        }
        return (
          <div className="mqtt-control" key={control.id}>
            <button
              type="button"
              className="button ghost small"
              style={style}
              onClick={() => void publish(control)}
              disabled={publishing === control.id}
              title={`Send ${control.label} to MQTT`}
            >
              {publishing === control.id ? "Sending…" : control.label}
            </button>
          </div>
    );
  }

  const renderedGroups = new Set<string>();
  const body = (
    <div className={`mqtt-controls ${placement}`}>
      {visible.map((control) => {
        const group = (control.group ?? "").trim();
        if (!group) return renderControl(control);
        if (renderedGroups.has(group)) return null;
        renderedGroups.add(group);
        return (
          <div className="mqtt-control-group" key={`group-${group}`}>
            <span className="mqtt-control-group-title">{group}</span>
            {visible
              .filter((entry) => (entry.group ?? "").trim() === group)
              .map((entry) => renderControl(entry))}
          </div>
        );
      })}
    </div>
  );

  if (placement === "menu") {
    return (
      <>
        <div className="nav-dropdown-separator" />
        <div className="nav-dropdown-label">MQTT controls</div>
        {body}
      </>
    );
  }
  return (
    <section className="panel wide-panel">
      <div className="panel-heading">
        <h2>External controls</h2>
        <span className="muted">Send commands to connected systems</span>
      </div>
      {body}
    </section>
  );
}
