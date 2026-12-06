import { useEffect, useState } from "react";
import type {
  ObsSceneList,
  ObsSettings,
  ObsSettingsInput,
  ObsStatus,
} from "@sm/shared";
import { useAdapters } from "../adapters";
import { api, ApiError } from "../api";
import { IntegrationPlacementPicker } from "./IntegrationPlacementPicker";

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
  const { modes, refresh } = useAdapters();
  const [form, setForm] = useState<ObsSettingsInput | null>(null);
  const [saved, setSaved] = useState<ObsSettings | null>(null);
  const [status, setStatus] = useState<ObsStatus | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [dragCommandId, setDragCommandId] = useState<string | null>(null);
  const [sceneList, setSceneList] = useState<ObsSceneList | null>(null);
  const [sceneToAdd, setSceneToAdd] = useState("");
  const [loadingScenes, setLoadingScenes] = useState(false);
  const [scenesError, setScenesError] = useState("");

  function apply(settings: ObsSettings, nextStatus?: ObsStatus) {
    setSaved(settings);
    setForm(toInput(settings));
    if (nextStatus) setStatus(nextStatus);
  }

  async function loadScenes(host = form?.host ?? "") {
    if (!host.trim()) {
      setSceneList(null);
      setScenesError("");
      return;
    }
    setLoadingScenes(true);
    setScenesError("");
    try {
      const result = await api.obsScenes();
      setSceneList(result.sceneList);
      setStatus(result.status);
      setSceneToAdd((current) => current || result.sceneList.scenes[0] || "");
    } catch (error) {
      setSceneList(null);
      setScenesError(
        error instanceof ApiError ? error.message : "Could not read the OBS scene list",
      );
    } finally {
      setLoadingScenes(false);
    }
  }

  useEffect(() => {
    api
      .obsSettings()
      .then((result) => {
        apply(result.settings, result.status);
        void loadScenes(result.settings.host);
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
                action: "command",
                sceneName: null,
                group: "",
                confirm: "never",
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
                action: "command",
                sceneName: null,
                group: "",
                confirm: "never",
              },
            ],
          }
        : current,
    );
  }

  function addScene(sceneName = sceneToAdd) {
    const name = sceneName.trim();
    if (!name) return;
    setForm((current) =>
      current
        ? {
            ...current,
            commands: [
              ...current.commands,
              {
                id: `obs-${crypto.randomUUID()}`,
                enabled: true,
                label: name,
                command: JSON.stringify({ action: "select-scene", sceneName: name }, null, 2),
                placement: "obs",
                action: "scene",
                sceneName: name,
                group: "",
                confirm: "never",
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
      void refresh();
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

  const definedGroups = Array.from(
    new Set(
      (form?.commands ?? [])
        .map((command) => command.group?.trim() ?? "")
        .filter(Boolean),
    ),
  ).sort((a, b) => a.localeCompare(b));

  if (!form) {
    return (
      <section className="panel obs-settings-panel" id="settings-obs">
        <p className="muted">Loading OBS settings…</p>
      </section>
    );
  }

  const dirty = saved ? JSON.stringify(toInput(saved)) !== JSON.stringify(form) : true;

  return (
    <section className="panel obs-settings-panel" id="settings-obs">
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

      <IntegrationPlacementPicker
        value={form.placements}
        onChange={(placements) => update({ placements })}
      />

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
        <p className="hint obs-source-live-hint">
          When enabled, the OBS source selector appears with the OBS controls on the Live page,
          listing <code>current</code>, <code>interact</code> and the browser sources found in OBS.
        </p>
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
      <div className="obs-scene-add">
        <label>
          Add scene button
          <select
            value={sceneToAdd}
            onChange={(event) => setSceneToAdd(event.target.value)}
            disabled={loadingScenes || !sceneList?.scenes.length}
          >
            {!sceneList?.scenes.length && <option value="">No scenes loaded</option>}
            {sceneList?.scenes.map((scene) => (
              <option key={scene} value={scene}>
                {scene}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="button primary small"
          onClick={() => addScene()}
          disabled={!sceneToAdd.trim()}
          title="Add a button for the selected OBS scene"
        >
          + Add scene
        </button>
        <button
          type="button"
          className="button ghost small"
          onClick={() => void loadScenes()}
          disabled={loadingScenes || !form.host.trim()}
          title="Read the scene list from OBS"
        >
          {loadingScenes ? "Loading…" : "Refresh scenes"}
        </button>
        {sceneList && (
          <span className="hint">
            {sceneList.studioMode
              ? "Studio Mode is on: scene buttons set the preview scene."
              : "Studio Mode is off: scene buttons switch the program scene directly."}
          </span>
        )}
        {scenesError && <span className="hint danger-text">{scenesError}</span>}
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
              <label className="obs-command-group">
                UI Group
                <input
                  value={command.group}
                  list="obs-command-groups"
                  onChange={(event) =>
                    updateCommand(command.id, { group: event.target.value })
                  }
                  placeholder="Optional group"
                  title="Optional group title used to keep related OBS buttons together"
                />
              </label>
              <label className="obs-command-confirm">
                Verify
                <select
                  value={command.confirm}
                  onChange={(event) =>
                    updateCommand(command.id, {
                      confirm: event.target.value as ObsSettingsInput["commands"][number]["confirm"],
                    })
                  }
                  title="Ask for confirmation before sending this button"
                >
                  <option value="never">Never</option>
                  <option value="on">When turning on</option>
                  <option value="off">When turning off</option>
                  <option value="always">Always</option>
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
            {command.action === "scene" ? (
              <label>
                Scene
                <select
                  value={command.sceneName ?? ""}
                  onChange={(event) => {
                    const sceneName = event.target.value;
                    updateCommand(command.id, {
                      sceneName,
                      command: JSON.stringify(
                        { action: "select-scene", sceneName },
                        null,
                        2,
                      ),
                    });
                  }}
                >
                  {command.sceneName &&
                    !sceneList?.scenes.includes(command.sceneName) && (
                      <option value={command.sceneName}>
                        {command.sceneName} (not in current list)
                      </option>
                    )}
                  {sceneList?.scenes.map((scene) => (
                    <option key={scene} value={scene}>
                      {scene}
                    </option>
                  ))}
                </select>
                <span className="hint">
                  Studio Mode sets preview; otherwise the program scene changes directly.
                </span>
              </label>
            ) : (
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
            )}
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
        <datalist id="obs-command-groups">
          {definedGroups.map((group) => (
            <option key={group} value={group} />
          ))}
        </datalist>
      </div>
    </section>
  );
}
