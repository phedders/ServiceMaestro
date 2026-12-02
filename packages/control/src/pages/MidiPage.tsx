import { useEffect, useState } from "react";
import {
  MIDI_MAPPING_EVENT_TYPES,
  type MidiDeviceInfo,
  type MidiEvent,
  type MidiMapping,
  type MidiMatchValue,
  type MidiSettings,
  type MidiSettingsInput,
  type MidiStatus,
} from "@sm/shared";
import { useAdapters } from "../adapters";
import { api, ApiError } from "../api";
import { IntegrationPlacementPicker } from "../components/IntegrationPlacementPicker";
import { MidiMatchField } from "../components/MidiMatchField";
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

function newMapping(event?: MidiEvent): MidiMapping {
  const eventLabel = event?.chordName
    ? `Chord: ${event.chordName}`
    : event
      ? `${event.type}${event.channel ? ` ch ${event.channel}` : ""}${
          event.number !== undefined ? ` #${event.number}` : ""
        }`
      : "New mapping";
  return {
    id: newId("midi"),
    enabled: true,
    label: eventLabel,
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

function eventSummary(event: {
  type: string;
  channel?: MidiMatchValue;
  number?: MidiMatchValue;
  value?: MidiMatchValue;
  chordName?: string;
}): string {
  if (event.type === "chord") return event.chordName ?? "Chord";
  const parts: string[] = [event.type];
  if (typeof event.channel === "number") parts.push(`ch ${event.channel}`);
  else if (event.channel === "none") parts.push("ch none");
  if (typeof event.number === "number") parts.push(`#${event.number}`);
  else if (event.number === "none") parts.push("#none");
  if (typeof event.value === "number") parts.push(`value ${event.value}`);
  else if (event.value === "none") parts.push("value none");
  return parts.join(" · ");
}

export default function MidiPage({
  notify,
}: {
  notify: (text: string, kind?: "info" | "error") => void;
}) {
  const { modes, refresh } = useAdapters();
  const [settings, setSettings] = useState<MidiSettings | null>(null);
  const [savedSettings, setSavedSettings] = useState<MidiSettings | null>(null);
  const [status, setStatus] = useState<MidiStatus | null>(null);
  const [devices, setDevices] = useState<MidiDeviceInfo[]>([]);
  const [token, setToken] = useState("");
  const [clearToken, setClearToken] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [discovering, setDiscovering] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const result = await api.midiSettings();
      setSettings(result.settings);
      setSavedSettings(result.settings);
      setStatus(result.status);
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not load MIDI controller settings",
        "error",
      );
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
        .midiStatus()
        .then((result) => setStatus(result.status))
        .catch(() => undefined);
    }, 1_500);
    return () => window.clearInterval(timer);
  }, []);

  function update(patch: Partial<MidiSettings>) {
    setSettings((current) => (current ? { ...current, ...patch } : current));
  }

  function updateMapping(id: string, patch: Partial<MidiMapping>) {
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

  async function save(): Promise<boolean> {
    if (!settings) return false;
    setSaving(true);
    try {
      const input: MidiSettingsInput = {
        bridgeUrl: settings.bridgeUrl.trim(),
        deviceId: settings.deviceId.trim(),
        mappings: settings.mappings,
        placements: settings.placements,
        ...(token ? { token } : {}),
        ...(clearToken ? { clearToken: true } : {}),
      };
      const result = await api.saveMidiSettings(input);
      setSettings(result.settings);
      setSavedSettings(result.settings);
      setStatus(result.status);
      setToken("");
      setClearToken(false);
      notify("MIDI controller settings saved");
      void refresh();
      return true;
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not save MIDI controller settings",
        "error",
      );
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function discover() {
    if (!settings) return;
    setDiscovering(true);
    try {
      const dirty =
        !savedSettings ||
        savedSettings.bridgeUrl !== settings.bridgeUrl.trim() ||
        savedSettings.deviceId !== settings.deviceId.trim() ||
        Boolean(token || clearToken);
      if (dirty && !(await save())) return;
      const result = await api.discoverMidiDevices();
      setDevices(result.devices);
      if (result.devices.length) {
        const preferred =
          result.devices.find((device) => device.model === "generic") ??
          result.devices[0];
        const current = settings.deviceId.trim();
        if (!current || !result.devices.some((device) => device.id === current)) {
          update({ deviceId: preferred.id });
        }
      }
      notify(
        result.devices.length
          ? `Found ${result.devices.length} bridge device(s)`
          : "No bridge devices found",
      );
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not discover MIDI devices",
        "error",
      );
    } finally {
      setDiscovering(false);
    }
  }

  if (loading) return <p className="panel">Loading MIDI controller settings…</p>;
  if (!settings) {
    return (
      <section className="panel">
        <p className="muted">Could not load MIDI controller settings.</p>
        <button className="button" onClick={() => void load()}>
          Retry
        </button>
      </section>
    );
  }

  const changes = savedSettings
    ? changeList([
        { label: "Bridge URL", before: savedSettings.bridgeUrl, after: settings.bridgeUrl },
        { label: "Device", before: savedSettings.deviceId, after: settings.deviceId },
        { label: "Event mappings", before: savedSettings.mappings, after: settings.mappings },
        {
          label: "Show in",
          before: savedSettings.placements,
          after: settings.placements,
        },
        {
          label: "Bridge token",
          changed: Boolean(token || clearToken),
          detail: clearToken
            ? "The stored token will be cleared"
            : token
              ? "A new token will be stored"
              : undefined,
          hideValues: true,
        },
      ])
    : [];

  const recentEvents = [...(status?.events ?? [])].reverse().slice(0, 60);

  return (
    <div className="config-page midi-page">
      <p className="hint">
        The MIDI controller adapter connects to an AV-WS-Bridge generic MIDI controller, such as the M-VAVE Chocolate.
        Every MIDI event is shown here and can be mapped to a Service Maestro API endpoint. Chord
        events are generated when additional buttons are pressed before the first button is released.
      </p>
      <p className="hint">
        Adapter mode: <strong>{modes.midi}</strong>.{" "}
        {modes.midi === "shared"
          ? "Bridge URL, device and mappings follow the team shared settings; the bridge token remains local."
          : "This server uses its own bridge URL, device and mappings."}
      </p>

      <IntegrationPlacementPicker
        value={settings.placements}
        onChange={(placements) => update({ placements })}
      />

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Bridge and controller</h2>
            <p className="muted">
              The bridge URL is the HTTP base of AV-WS-Bridge, for example{" "}
              <code>http://client-room-pc:9123</code>. Discovery reads the bridge&apos;s{" "}
              <code>/devices</code> endpoint.
            </p>
          </div>
          <span
            className={`badge ${status?.connected ? "live" : status?.configured ? "rehearsal" : ""}`}
          >
            {status?.connected
              ? status.deviceConnected
                ? "connected"
                : "device offline"
              : status?.configured
                ? "disconnected"
                : "not configured"}
          </span>
        </div>
        <div className="mqtt-connection-grid">
          <label>
            Bridge URL
            <input
              value={settings.bridgeUrl}
              onChange={(event) => update({ bridgeUrl: event.target.value })}
              placeholder="http://client-room-pc:9123"
            />
          </label>
          <label>
            Device ID
            <input
              list="midi-device-options"
              value={settings.deviceId}
              onChange={(event) => update({ deviceId: event.target.value })}
              placeholder="generic"
            />
            <datalist id="midi-device-options">
              {devices.map((device) => (
                <option key={device.id} value={device.id}>
                  {device.modelDescription}
                </option>
              ))}
            </datalist>
          </label>
          <label>
            Bridge token
            <input
              type="password"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              placeholder={settings.hasToken ? "Leave blank to keep current" : "Optional"}
              autoComplete="new-password"
            />
          </label>
          <label className="checkbox mqtt-clear-password">
            <input
              type="checkbox"
              checked={clearToken}
              onChange={(event) => setClearToken(event.target.checked)}
              disabled={!settings.hasToken}
            />
            Remove saved token
          </label>
        </div>
        <div className="button-row">
          <button
            type="button"
            className="button ghost"
            onClick={() => void discover()}
            disabled={discovering || !settings.bridgeUrl.trim()}
          >
            {discovering ? "Discovering…" : "Discover devices"}
          </button>
        </div>
        {devices.length > 0 && (
          <div className="midi-device-list">
            {devices.map((device) => (
              <div className={`midi-device ${device.connected ? "connected" : ""}`} key={device.id}>
                <div>
                  <strong>{device.id}</strong>
                  <span className="muted">
                    {device.modelDescription} · {device.midiSource || "MIDI source unknown"}
                  </span>
                </div>
                <span className="badge">{device.connected ? "connected" : "offline"}</span>
                <button
                  type="button"
                  className="button ghost small"
                  onClick={() => update({ deviceId: device.id })}
                >
                  Use
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="config-kv avbridge-status-grid">
          <div>
            <span>Device connection</span>
            <strong>{status?.deviceConnected ? "Connected" : "Offline"}</strong>
          </div>
          <div>
            <span>Model</span>
            <strong>{status?.device?.modelDescription ?? status?.device?.model ?? "—"}</strong>
          </div>
          <div>
            <span>MIDI source</span>
            <code>{status?.device?.midiSource ?? "—"}</code>
          </div>
          <div>
            <span>Last event</span>
            <strong>{status?.lastEventAt ? compactDateTime(status.lastEventAt) : "—"}</strong>
          </div>
        </div>
        {status?.lastError && <p className="banner error">{status.lastError}</p>}
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Discovered events</h2>
            <p className="muted">
              Press footswitches or combinations to populate this list. Chords show their ordered
              button names. Use <strong>Map</strong> to create an API mapping from an event.
            </p>
          </div>
          <span className="badge">{status?.events.length ?? 0} recent</span>
        </div>
        {recentEvents.length === 0 ? (
          <p className="muted">No MIDI events received yet.</p>
        ) : (
          <div className="mqtt-table-wrap">
            <table className="mqtt-table midi-event-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Event</th>
                  <th>Channel</th>
                  <th>Number</th>
                  <th>Value</th>
                  <th>Chord</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {recentEvents.map((event, index) => (
                  <tr key={`${event.timestamp ?? ""}-${event.sequence ?? index}-${index}`}>
                    <td>{event.timestamp ? compactDateTime(event.timestamp) : "—"}</td>
                    <td>
                      <strong>{event.type}</strong>
                    </td>
                    <td>{event.channel ?? "—"}</td>
                    <td>{event.number ?? "—"}</td>
                    <td>{event.value ?? "—"}</td>
                    <td>
                      {event.type === "chord"
                        ? event.chordName ?? event.chord?.join(" + ")
                        : "—"}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="button ghost small"
                        onClick={() =>
                          setSettings((current) =>
                            current
                              ? { ...current, mappings: [...current.mappings, newMapping(event)] }
                              : current,
                          )
                        }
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
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Event mappings</h2>
            <p className="muted">
              Each channel, number and value can match <strong>Any</strong>,{" "}
              <strong>No value</strong> (the event must not include that field), or an exact
              number. 0 is a real MIDI value. A chord mapping can match by its ordered chord name.
              Mappings call protected Service Maestro API endpoints with an internal admin
              session; authentication, user, integration and system settings routes are blocked.
            </p>
          </div>
          <button
            type="button"
            className="button ghost"
            onClick={() =>
              setSettings((current) =>
                current
                  ? { ...current, mappings: [...current.mappings, newMapping()] }
                  : current,
              )
            }
          >
            Add mapping
          </button>
        </div>
        {settings.mappings.length === 0 ? (
          <p className="muted">No mappings yet. Use Map on a discovered event or add one manually.</p>
        ) : (
          <div className="mqtt-control-list">
            {settings.mappings.map((mapping) => (
              <article className="mqtt-control-editor" key={mapping.id}>
                <div className="mqtt-control-editor-head">
                  <div>
                    <strong>{mapping.label || "Untitled mapping"}</strong>
                    <span className="muted">
                      {eventSummary({
                        type: mapping.eventType,
                        channel: mapping.channel,
                        number: mapping.number,
                        value: mapping.value,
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
                      setSettings((current) =>
                        current
                          ? {
                              ...current,
                              mappings: current.mappings.filter((entry) => entry.id !== mapping.id),
                            }
                          : current,
                      )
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
                  <MidiMatchField
                    label="Channel"
                    min={1}
                    max={16}
                    value={mapping.channel}
                    onChange={(channel) => updateMapping(mapping.id, { channel })}
                  />
                  <MidiMatchField
                    label="Number"
                    min={0}
                    max={16383}
                    value={mapping.number}
                    onChange={(number) => updateMapping(mapping.id, { number })}
                  />
                  <MidiMatchField
                    label="Value"
                    min={0}
                    max={16383}
                    value={mapping.value}
                    onChange={(value) => updateMapping(mapping.id, { value })}
                  />
                  <label>
                    Chord name
                    <input
                      value={mapping.chordName ?? ""}
                      onChange={(event) =>
                        updateMapping(mapping.id, {
                          chordName: event.target.value.trim() || null,
                        })
                      }
                      placeholder="Any chord"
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
                <p className="muted">
                  Placeholders: <code>{"{{event}}"}</code>, <code>{"{{type}}"}</code>,{" "}
                  <code>{"{{channel}}"}</code>, <code>{"{{number}}"}</code>,{" "}
                  <code>{"{{value}}"}</code>, <code>{"{{chord}}"}</code>,{" "}
                  <code>{"{{chordName}}"}</code>, <code>{"{{raw}}"}</code>.
                </p>
              </article>
            ))}
          </div>
        )}
        <div className="mqtt-save-row">
          <SaveButton
            label="Save MIDI controller"
            savingLabel="Saving…"
            onClick={() => void save()}
            changes={changes}
            saving={saving}
            title="Save bridge, device and mapping settings"
          />
        </div>
      </section>
    </div>
  );
}
