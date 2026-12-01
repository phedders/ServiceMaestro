import { useEffect, useState } from "react";
import {
  MIDI_MAPPING_EVENT_TYPES,
  X32_CONTROL_TARGETS,
  X32_TARGET_LABELS,
  X32_TARGET_LIMITS,
  type AvBridgeConnectionInput,
  type AvBridgeDevice,
  type AvBridgeDeviceStatus,
  type AvBridgeSettings,
  type AvBridgeSettingsInput,
  type AvBridgeStatus,
  type AvBridgeX32Slider,
  type MidiDeviceInfo,
  type MidiEvent,
  type MidiMapping,
} from "@sm/shared";
import { useAdapters } from "../adapters";
import { api, ApiError } from "../api";
import { SaveButton } from "../components/SaveButton";
import { changeList } from "../form-changes";

function newId(prefix: string): string {
  const value =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `${prefix}-${value}`;
}

function toInput(settings: AvBridgeSettings): AvBridgeSettingsInput {
  return {
    connections: settings.connections.map(({ hasToken: _hasToken, ...connection }) => ({
      ...connection,
      token: "",
      clearToken: false,
    })),
    devices: settings.devices,
  };
}

function newMapping(event?: MidiEvent): MidiMapping {
  return {
    id: newId("midi"),
    enabled: true,
    label: event?.chordName
      ? `Chord: ${event.chordName}`
      : event
        ? `${event.type}${event.channel ? ` ch ${event.channel}` : ""}${
            event.number !== undefined ? ` #${event.number}` : ""
          }`
        : "New mapping",
    eventType: event?.type ?? "any",
    channel: event?.channel ?? null,
    number: event?.number ?? null,
    value: event?.value ?? null,
    chordName: event?.chordName ?? null,
    method: "POST",
    path: "/api/live/command",
    bodyTemplate: '{"type":"next"}',
  };
}

function optionalNumber(value: string): number | null {
  if (!value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : null;
}

function eventSummary(event: {
  type: string;
  channel?: number;
  number?: number;
  value?: number;
  chordName?: string;
}): string {
  if (event.type === "chord") return event.chordName ?? "Chord";
  const parts: string[] = [event.type];
  if (event.channel) parts.push(`ch ${event.channel}`);
  if (event.number !== undefined) parts.push(`#${event.number}`);
  if (event.value !== undefined) parts.push(`value ${event.value}`);
  return parts.join(" · ");
}

function X32SliderEditor({
  device,
  update,
}: {
  device: AvBridgeDevice;
  update: (patch: Partial<AvBridgeDevice>) => void;
}) {
  const [target, setTarget] = useState<(typeof X32_CONTROL_TARGETS)[number]>("dca");
  const [number, setNumber] = useState(1);
  const [label, setLabel] = useState("");
  const limit = X32_TARGET_LIMITS[target];

  function addSlider() {
    const selectedNumber = limit === null ? undefined : Math.max(1, Math.min(limit, number));
    const id = `${target}:${selectedNumber ?? 0}`;
    if (device.x32Sliders.some((slider) => slider.id === id)) return;
    const slider: AvBridgeX32Slider = {
      id,
      target,
      number: selectedNumber,
      label:
        label.trim() ||
        (limit === null
          ? X32_TARGET_LABELS[target]
          : `${X32_TARGET_LABELS[target]} ${selectedNumber}`),
    };
    update({ x32Sliders: [...device.x32Sliders, slider] });
    setLabel("");
  }

  return (
    <div className="avbridge-device-config">
      <p className="muted">Choose which X32 faders and mutes appear on the Live page.</p>
      <div className="x32-add-row">
        <select
          value={target}
          onChange={(event) => {
            const next = event.target.value as (typeof X32_CONTROL_TARGETS)[number];
            setTarget(next);
            setNumber(1);
            setLabel("");
          }}
        >
          {X32_CONTROL_TARGETS.map((value) => (
            <option key={value} value={value}>
              {X32_TARGET_LABELS[value]}
            </option>
          ))}
        </select>
        {limit !== null && (
          <select value={number} onChange={(event) => setNumber(Number(event.target.value))}>
            {Array.from({ length: limit }, (_, index) => index + 1).map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        )}
        <input
          value={label}
          onChange={(event) => setLabel(event.target.value)}
          placeholder="Optional label"
          maxLength={80}
        />
        <button type="button" className="button ghost small" onClick={addSlider}>
          Add slider
        </button>
      </div>
      {device.x32Sliders.length === 0 ? (
        <p className="muted">No X32 sliders configured.</p>
      ) : (
        <div className="x32-slider-list">
          {device.x32Sliders.map((slider) => (
            <div className="x32-slider" key={slider.id}>
              <div className="x32-slider-head">
                <strong>{slider.label}</strong>
                <button
                  type="button"
                  className="button ghost small"
                  onClick={() =>
                    update({
                      x32Sliders: device.x32Sliders.filter((entry) => entry.id !== slider.id),
                    })
                  }
                >
                  Remove
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function GenericDeviceEditor({
  device,
  status,
  update,
}: {
  device: AvBridgeDevice;
  status: AvBridgeDeviceStatus | undefined;
  update: (patch: Partial<AvBridgeDevice>) => void;
}) {
  function updateMapping(id: string, patch: Partial<MidiMapping>) {
    update({
      mappings: device.mappings.map((mapping) =>
        mapping.id === id ? { ...mapping, ...patch } : mapping,
      ),
    });
  }

  const events = [...(status?.events ?? [])].reverse().slice(0, 40);
  return (
    <div className="avbridge-device-config">
      <p className="muted">
        Generic controllers do not show fixed controls. Map received events or chords to API
        endpoints below; mappings run whenever this device is connected.
      </p>
      <h4>Received events</h4>
      {events.length === 0 ? (
        <p className="muted">No events received yet.</p>
      ) : (
        <div className="mqtt-table-wrap">
          <table className="mqtt-table">
            <thead>
              <tr>
                <th>Event</th>
                <th>Channel</th>
                <th>Number</th>
                <th>Value</th>
                <th>Chord</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {events.map((event, index) => (
                <tr key={`${event.timestamp ?? ""}-${event.sequence ?? index}-${index}`}>
                  <td>{event.type}</td>
                  <td>{event.channel ?? "—"}</td>
                  <td>{event.number ?? "—"}</td>
                  <td>{event.value ?? "—"}</td>
                  <td>{event.type === "chord" ? event.chordName ?? "—" : "—"}</td>
                  <td>
                    <button
                      type="button"
                      className="button ghost small"
                      onClick={() => update({ mappings: [...device.mappings, newMapping(event)] })}
                    >
                      Map
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="panel-heading">
        <div>
          <h4>API mappings</h4>
          <p className="muted">
            Blank channel, number or value matches any value. Chord mappings can match the ordered
            chord name.
          </p>
        </div>
        <button
          type="button"
          className="button ghost small"
          onClick={() => update({ mappings: [...device.mappings, newMapping()] })}
        >
          Add mapping
        </button>
      </div>
      {device.mappings.length === 0 ? (
        <p className="muted">No API mappings yet.</p>
      ) : (
        <div className="mqtt-control-list">
          {device.mappings.map((mapping) => (
            <article className="mqtt-control-editor" key={mapping.id}>
              <div className="mqtt-control-editor-head">
                <div>
                  <strong>{mapping.label || "Untitled mapping"}</strong>
                  <span className="muted">
                    {eventSummary({
                      type: mapping.eventType,
                      channel: mapping.channel ?? undefined,
                      number: mapping.number ?? undefined,
                      value: mapping.value ?? undefined,
                      chordName: mapping.chordName ?? undefined,
                    })}
                  </span>
                </div>
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={mapping.enabled}
                    onChange={(event) =>
                      updateMapping(mapping.id, { enabled: event.target.checked })
                    }
                  />
                  Enabled
                </label>
                <button
                  type="button"
                  className="button ghost small"
                  onClick={() =>
                    update({
                      mappings: device.mappings.filter((entry) => entry.id !== mapping.id),
                    })
                  }
                >
                  Remove
                </button>
              </div>
              <div className="mqtt-control-grid">
                <label>
                  Label
                  <input
                    value={mapping.label}
                    onChange={(event) =>
                      updateMapping(mapping.id, { label: event.target.value })
                    }
                  />
                </label>
                <label>
                  Event type
                  <select
                    value={mapping.eventType}
                    onChange={(event) =>
                      updateMapping(mapping.id, {
                        eventType: event.target.value as MidiMapping["eventType"],
                      })
                    }
                  >
                    {MIDI_MAPPING_EVENT_TYPES.map((type) => (
                      <option key={type} value={type}>
                        {type}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Channel
                  <input
                    type="number"
                    min={1}
                    max={16}
                    value={mapping.channel ?? ""}
                    placeholder="Any"
                    onChange={(event) =>
                      updateMapping(mapping.id, { channel: optionalNumber(event.target.value) })
                    }
                  />
                </label>
                <label>
                  Number
                  <input
                    type="number"
                    min={0}
                    max={16383}
                    value={mapping.number ?? ""}
                    placeholder="Any"
                    onChange={(event) =>
                      updateMapping(mapping.id, { number: optionalNumber(event.target.value) })
                    }
                  />
                </label>
                <label>
                  Value
                  <input
                    type="number"
                    min={0}
                    max={16383}
                    value={mapping.value ?? ""}
                    placeholder="Any"
                    onChange={(event) =>
                      updateMapping(mapping.id, { value: optionalNumber(event.target.value) })
                    }
                  />
                </label>
                <label>
                  Chord name
                  <input
                    value={mapping.chordName ?? ""}
                    placeholder="Any chord"
                    onChange={(event) =>
                      updateMapping(mapping.id, {
                        chordName: event.target.value.trim() || null,
                      })
                    }
                  />
                </label>
                <label>
                  Method
                  <select
                    value={mapping.method}
                    onChange={(event) =>
                      updateMapping(mapping.id, {
                        method: event.target.value as MidiMapping["method"],
                      })
                    }
                  >
                    <option value="POST">POST</option>
                    <option value="GET">GET</option>
                    <option value="PUT">PUT</option>
                    <option value="PATCH">PATCH</option>
                    <option value="DELETE">DELETE</option>
                  </select>
                </label>
                <label className="span-2">
                  API path
                  <input
                    value={mapping.path}
                    onChange={(event) =>
                      updateMapping(mapping.id, { path: event.target.value })
                    }
                    placeholder="/api/live/command"
                  />
                </label>
                <label className="span-2">
                  JSON body template
                  <textarea
                    value={mapping.bodyTemplate}
                    onChange={(event) =>
                      updateMapping(mapping.id, { bodyTemplate: event.target.value })
                    }
                    rows={2}
                    placeholder='{"type":"next"}'
                  />
                </label>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

export function AvBridgeSettingsPanel({
  notify,
}: {
  notify: (text: string, kind?: "info" | "error") => void;
}) {
  const { modes } = useAdapters();
  const [settings, setSettings] = useState<AvBridgeSettingsInput | null>(null);
  const [savedSettings, setSavedSettings] = useState<AvBridgeSettings | null>(null);
  const [status, setStatus] = useState<AvBridgeStatus | null>(null);
  const [discovered, setDiscovered] = useState<Record<string, MidiDeviceInfo[]>>({});
  const [discovering, setDiscovering] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api
      .avBridgeSettings()
      .then((result) => {
        setSettings(toInput(result.settings));
        setSavedSettings(result.settings);
        setStatus(result.status);
      })
      .catch((error) =>
        notify(
          error instanceof ApiError ? error.message : "Could not load AV Bridge settings",
          "error",
        ),
      )
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      api
        .avBridgeStatus()
        .then((result) => setStatus(result.status))
        .catch(() => undefined);
    }, 2_000);
    return () => window.clearInterval(timer);
  }, []);

  function updateConnection(id: string, patch: Partial<AvBridgeConnectionInput>) {
    setSettings((current) =>
      current
        ? {
            ...current,
            connections: current.connections.map((connection) =>
              connection.id === id ? { ...connection, ...patch } : connection,
            ),
          }
        : current,
    );
  }

  function updateDevice(
    connectionId: string,
    id: string,
    patch: Partial<AvBridgeDevice>,
  ) {
    setSettings((current) =>
      current
        ? {
            ...current,
            devices: current.devices.map((device) =>
              device.connectionId === connectionId && device.id === id
                ? { ...device, ...patch }
                : device,
            ),
          }
        : current,
    );
  }

  function addConnection() {
    setSettings((current) =>
      current
        ? {
            ...current,
            connections: [
              ...current.connections,
              { id: newId("bridge"), url: "", token: "", clearToken: false },
            ],
          }
        : current,
    );
  }

  function removeConnection(id: string) {
    setSettings((current) =>
      current
        ? {
            ...current,
            connections: current.connections.filter((connection) => connection.id !== id),
            devices: current.devices.filter((device) => device.connectionId !== id),
          }
        : current,
    );
  }

  async function discoverConnection(connection: AvBridgeConnectionInput) {
    setDiscovering(connection.id);
    try {
      const result = await api.discoverAvBridgeDevices({
        connectionId: connection.id,
        url: connection.url.trim(),
        ...(connection.token?.trim() ? { token: connection.token } : {}),
      });
      setDiscovered((current) => ({ ...current, [connection.id]: result.devices }));
      setSettings((current) =>
        current
          ? {
              ...current,
              devices: current.devices.map((device) => {
                const match = result.devices.find(
                  (entry) =>
                    entry.id === device.id && device.connectionId === connection.id,
                );
                return match
                  ? {
                      ...device,
                      model: match.model,
                      modelDescription: match.modelDescription,
                    }
                  : device;
              }),
            }
          : current,
      );
      notify(
        result.devices.length
          ? `Found ${result.devices.length} device(s)`
          : "No devices found",
      );
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not discover AV-WS-Bridge devices",
        "error",
      );
    } finally {
      setDiscovering(null);
    }
  }

  function toggleDevice(
    connectionId: string,
    id: string,
    enabled: boolean,
    discoveredDevice?: MidiDeviceInfo,
  ) {
    setSettings((current) => {
      if (!current) return current;
      const existing = current.devices.find(
        (device) => device.connectionId === connectionId && device.id === id,
      );
      if (existing) {
        return {
          ...current,
          devices: current.devices.map((device) =>
            device === existing
              ? {
                  ...device,
                  enabled,
                  ...(discoveredDevice && !device.model
                    ? {
                        model: discoveredDevice.model,
                        modelDescription: discoveredDevice.modelDescription,
                      }
                    : {}),
                }
              : device,
          ),
        };
      }
      if (!enabled) return current;
      return {
        ...current,
        devices: [
          ...current.devices,
          {
            connectionId,
            id,
            enabled: true,
            model: discoveredDevice?.model ?? "",
            modelDescription: discoveredDevice?.modelDescription ?? "",
            x32Sliders: [],
            mappings: [],
          },
        ],
      };
    });
  }

  function removeDevice(connectionId: string, id: string) {
    setSettings((current) =>
      current
        ? {
            ...current,
            devices: current.devices.filter(
              (device) => device.connectionId !== connectionId || device.id !== id,
            ),
          }
        : current,
    );
  }

  async function save() {
    if (!settings) return;
    setSaving(true);
    try {
      const result = await api.saveAvBridgeSettings(settings);
      setSettings(toInput(result.settings));
      setSavedSettings(result.settings);
      setStatus(result.status);
      notify("AV Bridge settings saved");
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not save AV Bridge settings",
        "error",
      );
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <section className="panel avbridge-settings-panel" id="settings-av-bridge">
        <p className="muted">Loading AV Bridge settings…</p>
      </section>
    );
  }

  if (!settings) {
    return (
      <section className="panel avbridge-settings-panel" id="settings-av-bridge">
        <p className="muted">Could not load AV Bridge settings.</p>
      </section>
    );
  }

  const changes = savedSettings
    ? changeList([
        {
          label: "Bridge connections",
          before: savedSettings.connections.map((connection) => ({
            id: connection.id,
            url: connection.url,
          })),
          after: settings.connections.map((connection) => ({
            id: connection.id,
            url: connection.url,
          })),
        },
        { label: "Bridge devices", before: savedSettings.devices, after: settings.devices },
        {
          label: "Bridge tokens",
          changed: settings.connections.some(
            (connection) => Boolean(connection.token || connection.clearToken),
          ),
          detail: "Tokens are stored encrypted and never shown again",
          hideValues: true,
        },
      ])
    : [];

  return (
    <section className="panel avbridge-settings-panel" id="settings-av-bridge">
      <div className="panel-heading">
        <div>
          <h2>AV-WS-Bridge connections</h2>
          <p className="muted">
            Connect one or more AV-WS-Bridge servers. Each connection can expose several devices;
            enable the devices to use and configure each type below.
          </p>
        </div>
        <span className={`badge ${status?.configured ? "live" : ""}`}>
          {status?.configured ? "Configured" : "Not configured"}
        </span>
      </div>
      <p className="hint">
        Adapter mode: <strong>{modes.avBridge}</strong>.{" "}
        {modes.avBridge === "shared"
          ? "Connection URLs, devices and mappings follow shared settings; bridge tokens stay local."
          : "This server uses its own connections, devices, mappings and tokens."}
      </p>

      <div className="button-row">
        <button type="button" className="button ghost" onClick={addConnection}>
          Add AV-WS-Bridge connection
        </button>
      </div>

      {settings.connections.length === 0 && (
        <p className="muted">Add a bridge connection to discover devices.</p>
      )}

      {settings.connections.map((connection) => {
        const connectionStatus = status?.connections.find((entry) => entry.id === connection.id);
        const configured = settings.devices.filter(
          (device) => device.connectionId === connection.id,
        );
        const discoveredDevices = discovered[connection.id] ?? [];
        const ids = [
          ...new Set([
            ...configured.map((device) => device.id),
            ...discoveredDevices.map((device) => device.id),
          ]),
        ].sort();
        return (
          <article className="avbridge-connection" key={connection.id}>
            <div className="panel-heading">
              <div>
                <h3>{connection.url || "New bridge connection"}</h3>
                <p className="muted">
                  {connectionStatus
                    ? `${connectionStatus.connectedDevices}/${connectionStatus.deviceCount} enabled device(s) connected`
                    : "Connection not active"}
                </p>
              </div>
              <span className={`badge ${connectionStatus?.connected ? "live" : ""}`}>
                {connectionStatus?.connected
                  ? "Connected"
                  : connectionStatus?.deviceCount
                    ? "Disconnected"
                    : "No devices"}
              </span>
              <button
                type="button"
                className="button ghost small"
                onClick={() => removeConnection(connection.id)}
              >
                Remove connection
              </button>
            </div>
            <div className="avbridge-connection-grid">
              <label>
                Bridge URL
                <input
                  value={connection.url}
                  onChange={(event) =>
                    updateConnection(connection.id, { url: event.target.value })
                  }
                  placeholder="http://client-room-pc:9123"
                />
              </label>
              <label>
                Bridge token
                <input
                  type="password"
                  value={connection.token ?? ""}
                  onChange={(event) =>
                    updateConnection(connection.id, { token: event.target.value })
                  }
                  placeholder="Optional or saved"
                  autoComplete="new-password"
                />
              </label>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={connection.clearToken ?? false}
                  onChange={(event) =>
                    updateConnection(connection.id, { clearToken: event.target.checked })
                  }
                />
                Remove saved token
              </label>
              <button
                type="button"
                className="button ghost"
                onClick={() => void discoverConnection(connection)}
                disabled={discovering === connection.id || !connection.url.trim()}
              >
                {discovering === connection.id ? "Discovering…" : "Discover devices"}
              </button>
            </div>
            {connectionStatus?.lastError && (
              <p className="banner error">{connectionStatus.lastError}</p>
            )}

            {ids.length === 0 ? (
              <p className="muted">
                No devices discovered. Save the connection and use Discover devices.
              </p>
            ) : (
              <div className="avbridge-device-list">
                {ids.map((id) => {
                  const device = configured.find((entry) => entry.id === id);
                  const found = discoveredDevices.find((entry) => entry.id === id);
                  const deviceStatus = status?.devices.find(
                    (entry) => entry.connectionId === connection.id && entry.id === id,
                  );
                  const enabled = device?.enabled ?? false;
                  return (
                    <div className="avbridge-device-row" key={id}>
                      <div className="avbridge-device-head">
                        <label className="checkbox">
                          <input
                            type="checkbox"
                            checked={enabled}
                            onChange={(event) =>
                              toggleDevice(connection.id, id, event.target.checked, found)
                            }
                          />
                          <strong>{id}</strong>
                        </label>
                        <span className="muted">
                          {device?.modelDescription ||
                            found?.modelDescription ||
                            deviceStatus?.modelDescription ||
                            "Unknown device type"}
                        </span>
                        <span className={`badge ${deviceStatus?.deviceConnected ? "live" : ""}`}>
                          {deviceStatus?.deviceConnected
                            ? "Connected"
                            : deviceStatus?.connected
                              ? "Device offline"
                              : "Disconnected"}
                        </span>
                        {device && (
                          <button
                            type="button"
                            className="button ghost small"
                            onClick={() => removeDevice(connection.id, id)}
                          >
                            Remove
                          </button>
                        )}
                      </div>
                      {enabled && device && (
                        <div className="avbridge-device-body">
                          {device.model === "v1hd" && (
                            <p className="muted">
                              V-1HD banks, transformer controls and output fade appear on the Live
                              page.
                            </p>
                          )}
                          {device.model === "x32" && (
                            <X32SliderEditor
                              device={device}
                              update={(patch) => updateDevice(connection.id, device.id, patch)}
                            />
                          )}
                          {device.model === "generic" && (
                            <GenericDeviceEditor
                              device={device}
                              status={deviceStatus}
                              update={(patch) => updateDevice(connection.id, device.id, patch)}
                            />
                          )}
                          {!["v1hd", "x32", "generic"].includes(device.model) && (
                            <p className="muted">
                              This device type has no editable configuration yet.
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </article>
        );
      })}

      <div className="mqtt-save-row">
        <SaveButton
          label="Save AV Bridge"
          savingLabel="Saving…"
          onClick={() => void save()}
          changes={changes}
          saving={saving}
          title="Save AV-WS-Bridge connections, devices and mappings"
        />
      </div>
    </section>
  );
}
