import { useEffect, useState } from "react";
import type {
  MqttControl,
  MqttIncomingMapping,
  MqttSettings,
  MqttSettingsInput,
  MqttStatus,
} from "@sm/shared";
import { useAdapters } from "../adapters";
import { api, ApiError } from "../api";
import { IntegrationPlacementPicker } from "../components/IntegrationPlacementPicker";
import { SaveButton } from "../components/SaveButton";
import { changeList } from "../form-changes";
import { compactDateTime } from "../service-date";

function newId(prefix: string): string {
  const value =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `${prefix}-${value}`;
}

function newMapping(): MqttIncomingMapping {
  return {
    id: newId("mapping"),
    enabled: true,
    command: "live/next",
    method: "POST",
    path: "/api/live/command",
    bodyTemplate: '{"type":"next"}',
    sourceClients: [],
  };
}

function newControl(): MqttControl {
  return {
    id: newId("control"),
    enabled: true,
    label: "",
    path: "",
    usePrefix: true,
    type: "button",
    payload: "",
    options: [],
    placement: "live",
    group: "",
    feedbackTopic: "",
    feedbackOnValue: "",
    feedbackColour: "#22c55e",
    min: 0,
    max: 100,
  };
}

export default function MqttPage({
  notify,
}: {
  notify: (text: string, kind?: "info" | "error") => void;
}) {
  const { modes, refresh } = useAdapters();
  const [settings, setSettings] = useState<MqttSettings | null>(null);
  const [savedSettings, setSavedSettings] = useState<MqttSettings | null>(null);
  const [status, setStatus] = useState<MqttStatus | null>(null);
  const [password, setPassword] = useState("");
  const [clearPassword, setClearPassword] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [draggedControl, setDraggedControl] = useState<string | null>(null);
  const [dragOverControl, setDragOverControl] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const result = await api.mqttSettings();
      setSettings(result.settings);
      setSavedSettings(result.settings);
      setStatus(result.status);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not load MQTT settings", "error");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      api
        .mqttStatus()
        .then((result) => setStatus(result.status))
        .catch(() => undefined);
    }, 4000);
    return () => window.clearInterval(timer);
  }, []);

  function update(patch: Partial<MqttSettings>) {
    setSettings((current) => (current ? { ...current, ...patch } : current));
  }

  function updateMapping(id: string, patch: Partial<MqttIncomingMapping>) {
    setSettings((current) =>
      current
        ? {
            ...current,
            mappings: current.mappings.map((mapping) =>
              mapping.id === id ? { ...mapping, ...patch } : mapping,
            ),
          }
        : current,
    );
  }

  function updateControl(id: string, patch: Partial<MqttControl>) {
    setSettings((current) =>
      current
        ? {
            ...current,
            controls: current.controls.map((control) =>
              control.id === id ? { ...control, ...patch } : control,
            ),
          }
        : current,
    );
  }

  function moveControl(sourceId: string, targetId: string, after: boolean) {
    setSettings((current) => {
      if (!current || sourceId === targetId) return current;
      const source = current.controls.find((control) => control.id === sourceId);
      if (!source) return current;
      const controls = current.controls.filter((control) => control.id !== sourceId);
      let index = controls.findIndex((control) => control.id === targetId);
      if (index < 0) index = controls.length;
      else if (after) index += 1;
      controls.splice(index, 0, source);
      return { ...current, controls };
    });
  }

  async function save() {
    if (!settings) return;
    setSaving(true);
    try {
      const {
        hasPassword: _hasPassword,
        ...settingsInput
      } = settings;
      const input: MqttSettingsInput = {
        ...settingsInput,
        ...(password ? { password } : {}),
        ...(clearPassword ? { clearPassword: true } : {}),
      };
      const result = await api.saveMqttSettings(input);
      setSettings(result.settings);
      setSavedSettings(result.settings);
      setStatus(result.status);
      setPassword("");
      setClearPassword(false);
      notify("MQTT settings saved");
      void refresh();
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not save MQTT settings", "error");
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <p className="panel">Loading MQTT settings…</p>;
  if (!settings) {
    return (
      <section className="panel">
        <p className="muted">Could not load MQTT settings.</p>
        <button className="button" onClick={() => void load()}>
          Retry
        </button>
      </section>
    );
  }

  const mqttChanges = savedSettings
    ? changeList([
        {
          label: "Broker URL",
          before: savedSettings.brokerUrl,
          after: settings.brokerUrl,
        },
        {
          label: "Protocol",
          before: savedSettings.protocol,
          after: settings.protocol,
        },
        { label: "Username", before: savedSettings.username, after: settings.username },
        { label: "Client ID", before: savedSettings.clientId, after: settings.clientId },
        {
          label: "Incoming prefix",
          before: savedSettings.incomingPrefix,
          after: settings.incomingPrefix,
        },
        {
          label: "Incoming commands",
          before: savedSettings.mappings,
          after: settings.mappings,
        },
        {
          label: "Outgoing prefix",
          before: savedSettings.outgoingPrefix,
          after: settings.outgoingPrefix,
        },
        {
          label: "Debug publishing",
          before: savedSettings.publishDebug,
          after: settings.publishDebug,
        },
        {
          label: "Information publishing",
          before: savedSettings.publishInformation,
          after: settings.publishInformation,
        },
        {
          label: "Event publishing",
          before: savedSettings.publishEvents,
          after: settings.publishEvents,
        },
        {
          label: "Outgoing controls",
          before: savedSettings.controls,
          after: settings.controls,
        },
        {
          label: "Show in",
          before: savedSettings.placements,
          after: settings.placements,
        },
        {
          label: "Broker password",
          changed: Boolean(password || clearPassword),
          detail: clearPassword
            ? "The stored password will be cleared"
            : password
              ? "A new password will be stored"
              : undefined,
          hideValues: true,
        },
      ])
    : [];

  const definedGroups = Array.from(
    new Set(
      settings.controls
        .map((control) => control.group?.trim() ?? "")
        .filter(Boolean),
    ),
  ).sort((a, b) => a.localeCompare(b));

  return (
    <div className="config-page mqtt-page">
      <p className="hint">
        The MQTT adapter connects this Service Maestro instance to a broker. Incoming commands can
        call protected Service Maestro API endpoints. Credentials are stored encrypted and are never
        returned to the browser.
      </p>
      <p className="hint">
        Adapter mode: <strong>{modes.mqtt}</strong>.{" "}
        {modes.mqtt === "shared"
          ? "Broker, command mappings, outgoing categories and controls follow the team shared settings; the broker password and client ID remain local to this server."
          : "This server uses its own local broker, command mappings, outgoing categories and controls."}
      </p>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Broker connection</h2>
            <p className="muted">
              The bridge subscribes to the incoming prefix and publishes under the outgoing prefix.
              Save to reconnect with the new settings.
            </p>
          </div>
          <span
            className={`badge ${status?.connected ? "live" : "rehearsal"}`}
            title="Current MQTT bridge state"
          >
            {status?.connected ? "connected" : status?.configured ? "disconnected" : "not configured"}
          </span>
        </div>
        <div className="mqtt-connection-grid">
          <label>
            Broker URL
            <input
              value={settings.brokerUrl}
              onChange={(event) => update({ brokerUrl: event.target.value })}
              placeholder="mqtt://192.168.1.10:1883"
            />
          </label>
          <label>
            Protocol override
            <select
              value={settings.protocol}
              onChange={(event) =>
                update({ protocol: event.target.value as MqttSettings["protocol"] })
              }
            >
              <option value="">From broker URL</option>
              <option value="mqtt">MQTT</option>
              <option value="mqtts">MQTT over TLS</option>
              <option value="ws">WebSocket</option>
              <option value="wss">WebSocket over TLS</option>
            </select>
          </label>
          <label>
            Username
            <input
              value={settings.username}
              onChange={(event) => update({ username: event.target.value })}
              autoComplete="username"
            />
          </label>
          <label>
            Password
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder={settings.hasPassword ? "Leave blank to keep current" : "Optional"}
              autoComplete="current-password"
            />
          </label>
          <label>
            Client ID
            <input
              value={settings.clientId}
              onChange={(event) => update({ clientId: event.target.value })}
              placeholder="Auto-generated when blank"
            />
          </label>
          <label className="checkbox mqtt-clear-password">
            <input
              type="checkbox"
              checked={clearPassword}
              onChange={(event) => setClearPassword(event.target.checked)}
            />
            Remove stored password
          </label>
        </div>
        {status && (
          <div className="config-kv">
            <div>
              <span>State</span>
              <strong>{status.connected ? "Connected" : "Disconnected"}</strong>
            </div>
            <div>
              <span>Last connected</span>
              <strong>
                {status.lastConnectedAt ? compactDateTime(status.lastConnectedAt) : "Never"}
              </strong>
            </div>
            <div>
              <span>Last message</span>
              <strong>{status.lastMessageAt ? compactDateTime(status.lastMessageAt) : "Never"}</strong>
            </div>
            <div>
              <span>Subscriptions</span>
              <code>{status.subscriptions.join(", ") || "None"}</code>
            </div>
            {status.lastError && (
              <div className="span-2">
                <span>Last error</span>
                <strong className="danger-text">{status.lastError}</strong>
              </div>
            )}
          </div>
        )}
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Incoming commands</h2>
            <p className="muted">
              Messages on <code>{settings.incomingPrefix}/&lt;command&gt;</code> call the mapped API
              endpoint. Supply <code>sourceClient</code> in the JSON payload or MQTT user properties
              when source restrictions are configured.
            </p>
          </div>
          <button
            className="button"
            onClick={() => update({ mappings: [...settings.mappings, newMapping()] })}
            title="Add an incoming MQTT command mapping"
          >
            Add mapping
          </button>
        </div>
        <label>
          Incoming command prefix
          <input
            value={settings.incomingPrefix}
            onChange={(event) => update({ incomingPrefix: event.target.value })}
            placeholder="service-maestro/in"
          />
        </label>
        <div className="mqtt-table-wrap">
          <table className="mqtt-table">
            <thead>
              <tr>
                <th>On</th>
                <th>Command suffix</th>
                <th>Method</th>
                <th>SM API path</th>
                <th>Allowed source clients</th>
                <th>Payload template</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {settings.mappings.map((mapping) => (
                <tr key={mapping.id}>
                  <td>
                    <input
                      type="checkbox"
                      checked={mapping.enabled}
                      onChange={(event) =>
                        updateMapping(mapping.id, { enabled: event.target.checked })
                      }
                      title="Enable this incoming command"
                    />
                  </td>
                  <td>
                    <input
                      value={mapping.command}
                      onChange={(event) =>
                        updateMapping(mapping.id, { command: event.target.value })
                      }
                      placeholder="live/next"
                      title="Incoming command suffix"
                    />
                  </td>
                  <td>
                    <select
                      value={mapping.method}
                      onChange={(event) =>
                        updateMapping(mapping.id, {
                          method: event.target.value as MqttIncomingMapping["method"],
                        })
                      }
                      title="Incoming HTTP method"
                    >
                      {["GET", "POST", "PUT", "PATCH", "DELETE"].map((method) => (
                        <option key={method} value={method}>
                          {method}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input
                      value={mapping.path}
                      onChange={(event) => updateMapping(mapping.id, { path: event.target.value })}
                      placeholder="/api/live/command"
                      title="Incoming Service Maestro API path"
                    />
                  </td>
                  <td>
                    <input
                      value={mapping.sourceClients.join(", ")}
                      onChange={(event) =>
                        updateMapping(mapping.id, {
                          sourceClients: event.target.value
                            .split(",")
                            .map((value) => value.trim())
                            .filter(Boolean),
                        })
                      }
                      placeholder="client-a, client-b"
                      title="Leave blank for any source"
                    />
                  </td>
                  <td>
                    <textarea
                      value={mapping.bodyTemplate}
                      onChange={(event) =>
                        updateMapping(mapping.id, { bodyTemplate: event.target.value })
                      }
                      placeholder={'{"type":"next"}'}
                      rows={3}
                      title="Incoming request body template"
                    />
                  </td>
                  <td>
                    <button
                      className="button ghost small danger-text"
                      onClick={() =>
                        update({
                          mappings: settings.mappings.filter((entry) => entry.id !== mapping.id),
                        })
                      }
                      title="Remove this incoming command"
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!settings.mappings.length && <p className="muted">No incoming commands configured.</p>}
        </div>
        <p className="hint">
          Placeholders: <code>{"{{payload}}"}</code> raw text, <code>{"{{json}}"}</code> JSON value,{" "}
          <code>{"{{value}}"}</code> trimmed string, <code>{"{{topic}}"}</code>,{" "}
          <code>{"{{command}}"}</code> and <code>{"{{clientId}}"}</code>. Authentication, user
          management, integration, MQTT and global settings API paths are blocked.
        </p>
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Outgoing information</h2>
            <p className="muted">
              The bridge publishes retained live/status information and activity events under{" "}
              <code>{settings.outgoingPrefix}</code>.
            </p>
          </div>
        </div>
        <label>
          Outgoing information prefix
          <input
            value={settings.outgoingPrefix}
            onChange={(event) => update({ outgoingPrefix: event.target.value })}
            placeholder="service-maestro/out"
          />
        </label>
        <div className="git-settings-grid">
          <label className="checkbox">
            <input
              type="checkbox"
              checked={settings.publishDebug}
              onChange={(event) => update({ publishDebug: event.target.checked })}
            />
            Debug — connection, subscription and incoming-command diagnostics
          </label>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={settings.publishInformation}
              onChange={(event) => update({ publishInformation: event.target.checked })}
            />
            Information — retained bridge status and live-session summaries
          </label>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={settings.publishEvents}
              onChange={(event) => update({ publishEvents: event.target.checked })}
            />
            Events — activity log entries
          </label>
        </div>
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Outgoing controls</h2>
            <p className="muted">
              Controls publish a configured payload to <code>{settings.outgoingPrefix}/&lt;path&gt;</code>.
              Live controls appear on the Live control page; menu controls appear in the Menu
              dropdown.
            </p>
          </div>
          <button
            className="button"
            onClick={() => update({ controls: [...settings.controls, newControl()] })}
            title="Add an outgoing MQTT control"
          >
            Add control
          </button>
        </div>
        <IntegrationPlacementPicker
          value={settings.placements}
          onChange={(placements) => update({ placements })}
        />
        <div className="mqtt-outgoing-list">
          {settings.controls.map((control) => (
            <div
              className={`mqtt-outgoing-card ${
                draggedControl === control.id ? "dragging" : ""
              } ${dragOverControl === control.id ? "drag-over" : ""}`.trim()}
              key={control.id}
              onDragOver={(event) => {
                if (!draggedControl) return;
                event.preventDefault();
                setDragOverControl(control.id);
              }}
              onDragLeave={(event) => {
                if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
                setDragOverControl((current) => (current === control.id ? null : current));
              }}
              onDrop={(event) => {
                if (!draggedControl) return;
                event.preventDefault();
                const rect = event.currentTarget.getBoundingClientRect();
                moveControl(
                  draggedControl,
                  control.id,
                  event.clientY > rect.top + rect.height / 2,
                );
                setDraggedControl(null);
                setDragOverControl(null);
              }}
            >
              <div className="mqtt-outgoing-row">
                <span
                  className="mqtt-drag-handle"
                  draggable
                  role="button"
                  tabIndex={-1}
                  aria-label="Drag to reorder"
                  title="Drag to reorder"
                  onDragStart={(event) => {
                    setDraggedControl(control.id);
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("text/plain", control.id);
                  }}
                  onDragEnd={() => {
                    setDraggedControl(null);
                    setDragOverControl(null);
                  }}
                >
                  ⠿
                </span>
                <label className="checkbox mqtt-control-enabled" title="Enable this control">
                  <input
                    type="checkbox"
                    checked={control.enabled}
                    onChange={(event) =>
                      updateControl(control.id, { enabled: event.target.checked })
                    }
                  />
                  On
                </label>
                <input
                  className="mqtt-control-label"
                  aria-label="Control label"
                  placeholder="Label"
                  value={control.label}
                  onChange={(event) =>
                    updateControl(control.id, { label: event.target.value })
                  }
                />
                <input
                  className="mqtt-control-group-input"
                  aria-label="UI group"
                  placeholder="UI Group"
                  list="mqtt-control-groups"
                  value={control.group ?? ""}
                  onChange={(event) =>
                    updateControl(control.id, { group: event.target.value })
                  }
                  title="Optional group title used to keep related controls together"
                />
                <input
                  className="mqtt-control-path"
                  aria-label="MQTT path"
                  placeholder="MQTT path"
                  value={control.path}
                  onChange={(event) =>
                    updateControl(control.id, { path: event.target.value })
                  }
                />
                <button
                  type="button"
                  className={`button small mqtt-prefix-button ${
                    control.usePrefix ? "primary" : "ghost"
                  }`}
                  aria-pressed={control.usePrefix}
                  onClick={() =>
                    updateControl(control.id, { usePrefix: !control.usePrefix })
                  }
                  title={`${
                    control.usePrefix ? "Uses" : "Does not use"
                  } the outgoing prefix ${settings.outgoingPrefix}`}
                >
                  +prefix
                </button>
                <select
                  className="mqtt-control-type"
                  aria-label="Control type"
                  title="Control type"
                  value={control.type}
                  onChange={(event) => {
                    const type = event.target.value as MqttControl["type"];
                    updateControl(control.id, {
                      type,
                      ...(type === "slider" &&
                      (!control.payload.trim() || control.payload === "next")
                        ? { payload: "{{value}}" }
                        : {}),
                    });
                  }}
                >
                  <option value="button">Button</option>
                  <option value="select">Dropdown</option>
                  <option value="slider">Slider</option>
                </select>
                <select
                  className="mqtt-control-placement"
                  aria-label="Placement"
                  title="Placement"
                  value={control.placement}
                  onChange={(event) =>
                    updateControl(control.id, {
                      placement: event.target.value as MqttControl["placement"],
                    })
                  }
                >
                  <option value="live">Live</option>
                  <option value="menu">Menu</option>
                </select>
                <button
                  type="button"
                  className="button ghost small mqtt-control-remove danger-text"
                  aria-label="Remove control"
                  title="Remove this outgoing control"
                  onClick={() =>
                    update({
                      controls: settings.controls.filter(
                        (entry) => entry.id !== control.id,
                      ),
                    })
                  }
                >
                  ✕
                </button>
              </div>
              <div className="mqtt-outgoing-row">
                {control.type === "slider" && (
                  <>
                    <label className="mqtt-mini-field" title="Slider minimum">
                      <span>Min</span>
                      <input
                        type="number"
                        value={control.min}
                        onChange={(event) => {
                          const value = Number(event.target.value);
                          if (Number.isFinite(value)) {
                            updateControl(control.id, { min: Math.trunc(value) });
                          }
                        }}
                      />
                    </label>
                    <label className="mqtt-mini-field" title="Slider maximum">
                      <span>Max</span>
                      <input
                        type="number"
                        value={control.max}
                        onChange={(event) => {
                          const value = Number(event.target.value);
                          if (Number.isFinite(value)) {
                            updateControl(control.id, { max: Math.trunc(value) });
                          }
                        }}
                      />
                    </label>
                  </>
                )}
                {control.type !== "select" && (
                  <textarea
                    className="mqtt-control-payload"
                    aria-label={control.type === "slider" ? "Slider payload template" : "Payload"}
                    rows={1}
                    placeholder={control.type === "slider" ? "{{value}}" : "Payload"}
                    value={control.payload}
                    onChange={(event) =>
                      updateControl(control.id, { payload: event.target.value })
                    }
                  />
                )}
                <input
                  className="mqtt-control-feedback-topic"
                  aria-label="Feedback topic"
                  placeholder="Feedback topic"
                  value={control.feedbackTopic}
                  onChange={(event) =>
                    updateControl(control.id, { feedbackTopic: event.target.value })
                  }
                  title="Optional topic subscribed for this control's state; uses the same prefix setting"
                />
                <input
                  className="mqtt-control-feedback-value"
                  aria-label="Active feedback value"
                  placeholder="Active value(s)"
                  value={control.feedbackOnValue}
                  onChange={(event) =>
                    updateControl(control.id, { feedbackOnValue: event.target.value })
                  }
                  title="Comma-separated feedback payload values that mark the control active"
                />
                <input
                  type="color"
                  className="mqtt-control-colour"
                  aria-label="Active feedback colour"
                  title="Colour used when the feedback value matches"
                  value={control.feedbackColour}
                  onChange={(event) =>
                    updateControl(control.id, { feedbackColour: event.target.value })
                  }
                />
              </div>
              {control.type === "select" && (
                <div className="mqtt-options">
                  <div className="mqtt-options-head">
                    <span>Arguments</span>
                    <button
                      className="button ghost small"
                      onClick={() =>
                        updateControl(control.id, {
                          options: [...control.options, { label: "Option", payload: "" }],
                        })
                      }
                      title="Add a dropdown argument"
                    >
                      Add argument
                    </button>
                  </div>
                  {control.options.map((option, index) => (
                    <div className="mqtt-option-row" key={`${control.id}-${index}`}>
                      <input
                        value={option.label}
                        onChange={(event) =>
                          updateControl(control.id, {
                            options: control.options.map((entry, entryIndex) =>
                              entryIndex === index
                                ? { ...entry, label: event.target.value }
                                : entry,
                            ),
                          })
                        }
                        placeholder="Label"
                        title="Dropdown argument label"
                      />
                      <input
                        value={option.payload}
                        onChange={(event) =>
                          updateControl(control.id, {
                            options: control.options.map((entry, entryIndex) =>
                              entryIndex === index
                                ? { ...entry, payload: event.target.value }
                                : entry,
                            ),
                          })
                        }
                        placeholder="Payload"
                        title="Payload sent when this argument is chosen"
                      />
                      <button
                        className="button ghost small danger-text"
                        onClick={() =>
                          updateControl(control.id, {
                            options: control.options.filter(
                              (_entry, entryIndex) => entryIndex !== index,
                            ),
                          })
                        }
                        title="Remove this argument"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                  {!control.options.length && (
                    <p className="muted">Add at least one argument for a dropdown control.</p>
                  )}
                </div>
              )}
            </div>
          ))}
          {!settings.controls.length && (
            <p className="muted">No outgoing controls configured.</p>
          )}
        </div>
        <datalist id="mqtt-control-groups">
          {definedGroups.map((group) => (
            <option key={group} value={group} />
          ))}
        </datalist>
      </section>

      <div className="mqtt-save-row">
        <SaveButton
          label="Save MQTT settings"
          savingLabel="Saving and reconnecting…"
          onClick={save}
          changes={mqttChanges}
          saving={saving}
        />
      </div>
    </div>
  );
}
