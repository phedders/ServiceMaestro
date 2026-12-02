import { useEffect, useState } from "react";
import type { X32Settings, X32SettingsInput, X32Status } from "@sm/shared";
import { useAdapters } from "../adapters";
import { api, ApiError } from "../api";
import { IntegrationPlacementPicker } from "./IntegrationPlacementPicker";

function toInput(settings: X32Settings): X32SettingsInput {
  const { hasToken: _hasToken, ...rest } = settings;
  return { ...rest, token: "", clearToken: false };
}

export function X32SettingsPanel({
  notify,
}: {
  notify: (text: string, kind?: "info" | "error") => void;
}) {
  const { modes, refresh } = useAdapters();
  const [form, setForm] = useState<X32SettingsInput | null>(null);
  const [saved, setSaved] = useState<X32Settings | null>(null);
  const [status, setStatus] = useState<X32Status | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  function apply(settings: X32Settings, nextStatus?: X32Status) {
    setSaved(settings);
    setForm(toInput(settings));
    if (nextStatus) setStatus(nextStatus);
  }

  useEffect(() => {
    api
      .x32Settings()
      .then((result) => apply(result.settings, result.status))
      .catch((error) =>
        notify(
          error instanceof ApiError ? error.message : "Could not load X32 settings",
          "error",
        ),
      );
  }, []);

  function update(patch: Partial<X32SettingsInput>) {
    setForm((current) => (current ? { ...current, ...patch } : current));
  }

  async function save() {
    if (!form) return;
    setSaving(true);
    try {
      const result = await api.saveX32Settings({
        ...form,
        url: form.url.trim(),
      });
      apply(result.settings, result.status);
      notify("X32 settings saved");
      void refresh();
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not save X32 settings",
        "error",
      );
    } finally {
      setSaving(false);
    }
  }

  async function testConnection() {
    setTesting(true);
    try {
      const result = await api.testX32Connection();
      setStatus(result.status);
      notify(
        result.status.connected
          ? "Connected to the AV-WS-Bridge"
          : "AV-WS-Bridge did not report a connection",
      );
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not connect to the AV-WS-Bridge",
        "error",
      );
    } finally {
      setTesting(false);
    }
  }

  if (!form) {
    return (
      <section className="panel avbridge-settings-panel" id="settings-x32">
        <p className="muted">Loading X32 settings…</p>
      </section>
    );
  }

  const dirty = saved ? JSON.stringify(toInput(saved)) !== JSON.stringify(form) : true;

  return (
    <section className="panel avbridge-settings-panel" id="settings-x32">
      <div className="panel-heading">
        <div>
          <h2>Behringer X32 audio desk</h2>
          <p className="muted">
            Connect to an AV-WS-Bridge x32 device endpoint such as <code>/ws/x32</code>. Fader, mute
            and pan changes made on the desk are monitored over MIDI; Live page sliders can control
            selected channels, DCAs and matrices.
          </p>
        </div>
        <span className={`badge ${status?.connected ? "live" : ""}`}>
          {status?.connected
            ? "Connected"
            : status?.configured
              ? "Configured"
              : "Not configured"}
        </span>
      </div>

      <p className="hint">
        Adapter mode: <strong>{modes.x32}</strong>.{" "}
        {modes.x32 === "shared"
          ? "The bridge URL follows the team shared settings; the token remains local."
          : "This server uses its own local bridge URL and token."}
      </p>

      <IntegrationPlacementPicker
        value={form.placements}
        onChange={(placements) => update({ placements })}
      />

      <div className="avbridge-settings-grid">
        <label>
          Bridge WebSocket URL
          <input
            value={form.url}
            onChange={(event) => update({ url: event.target.value })}
            placeholder="ws://client-room-pc:9123/ws/x32"
            title="WebSocket URL exposed by the AV-WS-Bridge X32 instance"
          />
        </label>
        <label>
          Bridge token
          <input
            type="password"
            value={form.token ?? ""}
            onChange={(event) => update({ token: event.target.value })}
            placeholder={saved?.hasToken ? "Saved — leave blank to keep" : "Optional"}
            autoComplete="new-password"
          />
        </label>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={form.clearToken ?? false}
            onChange={(event) => update({ clearToken: event.target.checked })}
            disabled={!saved?.hasToken}
          />
          Remove saved token
        </label>
      </div>

      {status && (
        <div className="config-kv avbridge-status-grid">
          <div>
            <span>Model</span>
            <strong>{status.modelDescription ?? status.model ?? "—"}</strong>
          </div>
          <div>
            <span>MIDI source</span>
            <code>{status.midiSource ?? "Not connected"}</code>
          </div>
          <div>
            <span>Faders</span>
            <strong>{Object.keys(status.state.faders).length}</strong>
          </div>
          <div>
            <span>Mutes</span>
            <strong>{Object.keys(status.state.mutes).length}</strong>
          </div>
          <div>
            <span>Pans</span>
            <strong>{Object.keys(status.state.pans).length}</strong>
          </div>
        </div>
      )}

      <div className="button-row">
        <button
          type="button"
          className="button"
          onClick={() => void testConnection()}
          disabled={testing || !form.url.trim()}
        >
          {testing ? "Testing…" : "Test connection"}
        </button>
        <button
          type="button"
          className="button primary"
          onClick={() => void save()}
          disabled={saving || !dirty}
        >
          {saving ? "Saving…" : "Save X32 settings"}
        </button>
      </div>
      {status?.lastError && <p className="banner error">{status.lastError}</p>}
    </section>
  );
}
