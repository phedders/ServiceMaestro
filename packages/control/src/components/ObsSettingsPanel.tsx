import { useEffect, useState } from "react";
import type { ObsSettings, ObsSettingsInput, ObsStatus } from "@sm/shared";
import { useAdapters } from "../adapters";
import { api, ApiError } from "../api";

function toInput(settings: ObsSettings): ObsSettingsInput {
  const { hasPassword: _hasPassword, ...rest } = settings;
  return { ...rest, password: "", clearPassword: false };
}

const NEW_COMMAND = JSON.stringify(
  {
    vendorName: "obs-browser-hid",
    requestType: "SendKey",
    requestData: { sourceName: "current", key: "Space" },
  },
  null,
  2,
);

export function ObsSettingsPanel({
  notify,
}: {
  notify: (text: string, kind?: "info" | "error") => void;
}) {
  const { modes } = useAdapters();
  const [form, setForm] = useState<ObsSettingsInput | null>(null);
  const [saved, setSaved] = useState<ObsSettings | null>(null);
  const [status, setStatus] = useState<ObsStatus | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [sources, setSources] = useState<string[]>([]);
  const [loadingSources, setLoadingSources] = useState(false);
  const [sourcesError, setSourcesError] = useState("");
  const [dragCommandId, setDragCommandId] = useState<string | null>(null);

  function apply(settings: ObsSettings, nextStatus?: ObsStatus) {
    setSaved(settings);
    setForm(toInput(settings));
    if (nextStatus) setStatus(nextStatus);
  }

  async function loadSources(host = form?.host ?? "") {
    if (!host.trim()) {
      setSources([]);
      setSourcesError("");
      return;
    }
    setLoadingSources(true);
    setSourcesError("");
    try {
      const result = await api.obsSources();
      setSources(result.sources);
      setStatus(result.status);
    } catch (error) {
      setSources([]);
      setSourcesError(
        error instanceof ApiError
          ? error.message
          : "Could not read the OBS browser source list",
      );
    } finally {
      setLoadingSources(false);
    }
  }

  useEffect(() => {
    api
      .obsSettings()
      .then((result) => {
        apply(result.settings, result.status);
        void loadSources(result.settings.host);
      })
      .catch((error) =>
        notify(error instanceof ApiError ? error.message : "Could not load OBS settings", "error"),
      );
  }, []);

  function update(patch: Partial<ObsSettingsInput>) {
    setForm((current) => (current ? { ...current, ...patch } : current));
  }

  function updateCommand(id: string, patch: Partial<ObsSettingsInput["commands"][number]>) {
    setForm((current) =>
      current
        ? {
            ...current,
            commands: current.commands.map((command) =>
              command.id === id ? { ...command, ...patch } : command,
            ),
          }
        : current,
    );
  }

  function addCommand() {
    setForm((current) =>
      current
        ? {
            ...current,
            commands: [
              ...current.commands,
              {
                id: `obs-${crypto.randomUUID()}`,
                enabled: true,
                label: "New OBS command",
                command: NEW_COMMAND,
                placement: "obs",
              },
            ],
          }
        : current,
    );
  }

  function addExample(kind: "studio-transition" | "stream") {
    const example =
      kind === "stream"
        ? {
            label: "Start / stop stream",
            command: JSON.stringify(
              { requestType: "ToggleStream", requestData: {} },
              null,
              2,
            ),
          }
        : {
            label: "Studio transition",
            command: JSON.stringify(
              { requestType: "TriggerStudioModeTransition", requestData: {} },
              null,
              2,
            ),
          };
    setForm((current) =>
      current
        ? {
            ...current,
            commands: [
              ...current.commands,
              {
                id: `obs-${crypto.randomUUID()}`,
                enabled: true,
                label: example.label,
                command: example.command,
                placement: "obs",
              },
            ],
          }
        : current,
    );
  }

  function removeCommand(id: string) {
    setForm((current) =>
      current
        ? { ...current, commands: current.commands.filter((command) => command.id !== id) }
        : current,
    );
  }

  function moveCommand(id: string, targetId: string, after = false) {
    if (!id || id === targetId) return;
    setForm((current) => {
      if (!current) return current;
      const moved = current.commands.find((command) => command.id === id);
      if (!moved) return current;
      const commands = current.commands.filter((command) => command.id !== id);
      let index = commands.findIndex((command) => command.id === targetId);
      if (index < 0) index = commands.length;
      else if (after) index += 1;
      commands.splice(index, 0, moved);
      return { ...current, commands };
    });
  }

  async function save() {
    if (!form) return;
    setSaving(true);
    try {
      const result = await api.saveObsSettings({
        ...form,
        host: form.host.trim(),
        commands: form.commands.map((command) => ({
          ...command,
          label: command.label.trim() || "OBS command",
        })),
      });
      apply(result.settings, result.status);
      notify("OBS settings saved");
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not save OBS settings",
        "error",
      );
    } finally {
      setSaving(false);
    }
  }

  async function testConnection() {
    setTesting(true);
    try {
      const result = await api.testObsConnection();
      setStatus(result.status);
      notify(
        result.status.obsVersion
          ? `Connected to OBS ${result.status.obsVersion}`
          : "Connected to OBS",
      );
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not connect to OBS",
        "error",
      );
    } finally {
      setTesting(false);
    }
  }

  if (!form) {
    return (
      <section className="panel obs-settings-panel">
        <p className="muted">Loading OBS settings…</p>
      </section>
    );
  }

  const dirty = saved ? JSON.stringify(toInput(saved)) !== JSON.stringify(form) : true;

  return (
    <section className="panel obs-settings-panel">
      <div className="panel-heading">
        <div>
          <h2>OBS Control</h2>
          <p className="muted">
            Send page-previous/next keys and custom obs-websocket commands to OBS. The{" "}
            <code>obs-browser-hid</code> plugin supplies the <code>SendKey</code> vendor request.
          </p>
        </div>
        <span className={`badge ${status?.connected ? "live" : ""}`}>
          {status?.connected
            ? `Connected${status.obsVersion ? ` · OBS ${status.obsVersion}` : ""}`
            : status?.configured
              ? "Configured"
              : "Not configured"}
        </span>
      </div>

      <p className="hint">
        Adapter mode: <strong>{modes.obs}</strong>.{" "}
        {modes.obs === "shared"
          ? "Host, protocol, page instructions and command buttons follow the team shared settings; the OBS password remains local to this server."
          : "This server uses its own local OBS connection and controls."}
      </p>

      <div className="obs-settings-grid">
        <label>
          OBS host address
          <input
            value={form.host}
            onChange={(event) => update({ host: event.target.value })}
            placeholder="localhost:4455"
            title="OBS WebSocket host and port"
          />
        </label>
        <label>
          WebSocket protocol
          <select
            value={form.protocol}
            onChange={(event) =>
              update({ protocol: event.target.value as ObsSettingsInput["protocol"] })
            }
            title="obs-websocket v5 over ws:// or wss://"
          >
            <option value="ws">ws:// · obs-websocket v5</option>
            <option value="wss">wss:// · obs-websocket v5 over TLS</option>
          </select>
        </label>
        <label>
          WebSocket password
          <input
            type="password"
            value={form.password ?? ""}
            onChange={(event) => update({ password: event.target.value })}
            placeholder={saved?.hasPassword ? "Saved — leave blank to keep" : "Password"}
            autoComplete="new-password"
          />
        </label>
        <label className="checkbox obs-clear-password">
          <input
            type="checkbox"
            checked={form.clearPassword ?? false}
            onChange={(event) => update({ clearPassword: event.target.checked })}
            disabled={!saved?.hasPassword}
          />
          Remove saved password
        </label>
      </div>

      <div className="obs-page-commands">
        <label>
          Page Previous instruction
          <textarea
            className="obs-command-text"
            rows={6}
            value={form.pagePrevious}
            onChange={(event) => update({ pagePrevious: event.target.value })}
            spellCheck={false}
          />
        </label>
        <label>
          Page Next instruction
          <textarea
            className="obs-command-text"
            rows={6}
            value={form.pageNext}
            onChange={(event) => update({ pageNext: event.target.value })}
            spellCheck={false}
          />
        </label>
      </div>

      <div className="obs-source-override">
        <label className="checkbox">
          <input
            type="checkbox"
            checked={form.sourceNameOverride}
            onChange={(event) => update({ sourceNameOverride: event.target.checked })}
          />
          Override source name
        </label>
        <label className="obs-source-name">
          Source name
          <span className="obs-source-row">
            <select
              value={form.sourceName}
              onChange={(event) => update({ sourceName: event.target.value })}
              disabled={!form.sourceNameOverride}
              title="Replaces sourceName “current” in page-turn and custom commands"
            >
              <option value="current">current — first browser source in the program scene</option>
              <option value="interact">
                interact — browser source with an interact window open
              </option>
              {sources
                .filter((source) => !["current", "interact"].includes(source.toLowerCase()))
                .map((source) => (
                  <option key={source} value={source}>
                    {source}
                  </option>
                ))}
              {form.sourceName &&
                !["current", "interact", ...sources].some(
                  (source) => source.toLowerCase() === form.sourceName.toLowerCase(),
                ) && (
                  <option value={form.sourceName}>{form.sourceName} (not in current list)</option>
                )}
            </select>
            <button
              type="button"
              className="button ghost small"
              onClick={() => void loadSources()}
              disabled={loadingSources || !form.host.trim()}
              title="Read browser source names from OBS"
            >
              {loadingSources ? "Loading…" : "Refresh sources"}
            </button>
          </span>
          {sourcesError && <span className="hint danger-text">{sourcesError}</span>}
          {!sourcesError && sources.length > 0 && (
            <span className="hint">
              {sources.length} browser source{sources.length === 1 ? "" : "s"} found in OBS.
            </span>
          )}
        </label>
      </div>

      <div className="button-row obs-settings-actions">
        <button
          type="button"
          className="button"
          onClick={() => void testConnection()}
          disabled={testing || !form.host.trim()}
          title="Open the OBS WebSocket connection and request its version"
        >
          {testing ? "Testing…" : "Test connection"}
        </button>
        <button
          type="button"
          className="button primary"
          onClick={() => void save()}
          disabled={saving || !dirty}
          title="Save OBS connection and command settings"
        >
          {saving ? "Saving…" : "Save OBS settings"}
        </button>
      </div>
      {status?.lastError && <p className="banner error">{status.lastError}</p>}

      <div className="obs-command-heading">
        <div>
          <h3>Additional OBS commands</h3>
          <p className="muted">
            Enabled commands appear as buttons in a grid below the MQTT controls on the Live page.
          </p>
        </div>
        <div className="obs-example-actions">
          <span className="muted">Examples:</span>
          <button
            type="button"
            className="button ghost small"
            onClick={() => addExample("studio-transition")}
            title="Add a button that fires TriggerStudioModeTransition"
          >
            + Studio transition
          </button>
          <button
            type="button"
            className="button ghost small"
            onClick={() => addExample("stream")}
            title="Add a Start/Stop stream button; it turns red while OBS is streaming and asks before stopping"
          >
            + Stream start/stop
          </button>
          <button type="button" className="button ghost small" onClick={addCommand}>
            + Custom command
          </button>
        </div>
      </div>
      <div className="obs-command-list">
        {form.commands.map((command) => (
          <div
            className={`obs-command-editor ${
              dragCommandId === command.id ? "dragging" : ""
            }`.trim()}
            key={command.id}
            onDragOver={(event) => {
              if (dragCommandId) event.preventDefault();
            }}
            onDrop={(event) => {
              event.preventDefault();
              const id = event.dataTransfer.getData("text/plain") || dragCommandId;
              const rect = event.currentTarget.getBoundingClientRect();
              if (id) moveCommand(id, command.id, event.clientY > rect.top + rect.height / 2);
              setDragCommandId(null);
            }}
          >
            <div className="obs-command-editor-head">
              <button
                type="button"
                className="obs-drag-handle"
                draggable
                onDragStart={(event) => {
                  setDragCommandId(command.id);
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("text/plain", command.id);
                }}
                onDragEnd={() => setDragCommandId(null)}
                title={`Drag to reorder “${command.label}”`}
                aria-label={`Reorder ${command.label}`}
              >
                ⠿
              </button>
              <label className="obs-command-label">
                Button name
                <input
                  value={command.label}
                  onChange={(event) =>
                    updateCommand(command.id, { label: event.target.value })
                  }
                  maxLength={120}
                />
              </label>
              <label className="obs-command-placement">
                Show in
                <select
                  value={command.placement}
                  onChange={(event) =>
                    updateCommand(command.id, {
                      placement: event.target
                        .value as ObsSettingsInput["commands"][number]["placement"],
                    })
                  }
                >
                  <option value="obs">OBS controls</option>
                  <option value="transport">Transport</option>
                  <option value="both">Both</option>
                </select>
              </label>
              <label className="checkbox obs-command-enabled">
                <input
                  type="checkbox"
                  checked={command.enabled}
                  onChange={(event) =>
                    updateCommand(command.id, { enabled: event.target.checked })
                  }
                />
                Enabled
              </label>
              <button
                type="button"
                className="button ghost small danger-text obs-command-remove"
                onClick={() => removeCommand(command.id)}
                title={`Remove “${command.label}”`}
              >
                Remove
              </button>
            </div>
            <label>
              Command stanza
              <textarea
                className="obs-command-text"
                rows={4}
                value={command.command}
                onChange={(event) =>
                  updateCommand(command.id, { command: event.target.value })
                }
                spellCheck={false}
              />
            </label>
          </div>
        ))}
        {dragCommandId && (
          <div
            className="obs-command-drop-end"
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              const id = event.dataTransfer.getData("text/plain") || dragCommandId;
              if (id) moveCommand(id, "");
              setDragCommandId(null);
            }}
          >
            Drop here to move to the end
          </div>
        )}
        {!form.commands.length && (
          <p className="muted">No additional OBS commands configured.</p>
        )}
      </div>
    </section>
  );
}
