import { useEffect, useState } from "react";
import type { V1HdSettings, V1HdSettingsInput, V1HdStatus } from "@sm/shared";
import { useAdapters } from "../adapters";
import { api, ApiError } from "../api";

function toInput(settings: V1HdSettings): V1HdSettingsInput {
  const { hasToken: _hasToken, ...rest } = settings;
  return { ...rest, token: "", clearToken: false };
}

export function V1HdSettingsPanel({
  notify,
}: {
  notify: (text: string, kind?: "info" | "error") => void;
}) {
  const { modes } = useAdapters();
  const [form, setForm] = useState<V1HdSettingsInput | null>(null);
  const [saved, setSaved] = useState<V1HdSettings | null>(null);
  const [status, setStatus] = useState<V1HdStatus | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  function apply(settings: V1HdSettings, nextStatus?: V1HdStatus) {
    setSaved(settings);
    setForm(toInput(settings));
    if (nextStatus) setStatus(nextStatus);
  }

  useEffect(() => {
    api
      .v1hdSettings()
      .then((result) => apply(result.settings, result.status))
      .catch((error) =>
        notify(
          error instanceof ApiError ? error.message : "Could not load V-1HD settings",
          "error",
        ),
      );
  }, []);

  function update(patch: Partial<V1HdSettingsInput>) {
    setForm((current) => (current ? { ...current, ...patch } : current));
  }

  async function save() {
    if (!form) return;
    setSaving(true);
    try {
      const result = await api.saveV1HdSettings({
        ...form,
        url: form.url.trim(),
      });
      apply(result.settings, result.status);
      notify("Vision Mixer Bridge settings saved");
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not save V-1HD settings",
        "error",
      );
    } finally {
      setSaving(false);
    }
  }

  async function testConnection() {
    setTesting(true);
    try {
      const result = await api.testV1HdConnection();
      setStatus(result.status);
      notify(
        result.status.connected
          ? "Connected to the Vision Mixer Bridge"
          : "Vision Mixer Bridge did not report a connection",
      );
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not connect to the Vision Mixer Bridge",
        "error",
      );
    } finally {
      setTesting(false);
    }
  }

  if (!form) {
    return (
      <section className="panel v1hd-settings-panel" id="settings-v1hd">
        <p className="muted">Loading V-1HD settings…</p>
      </section>
    );
  }

  const dirty = saved ? JSON.stringify(toInput(saved)) !== JSON.stringify(form) : true;

  return (
    <section className="panel v1hd-settings-panel" id="settings-v1hd">
      <div className="panel-heading">
        <div>
          <h2>Roland V-1HD</h2>
          <p className="muted">
            Connect to the local Vision Mixer Bridge WebSocket. The bridge talks to the mixer over MIDI;
            this server can run in another room.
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
        Adapter mode: <strong>{modes.v1hd}</strong>.{" "}
        {modes.v1hd === "shared"
          ? "The bridge URL follows the team shared settings; the token remains local."
          : "This server uses its own local bridge URL and token."}
      </p>

      <div className="v1hd-settings-grid">
        <label>
          Bridge WebSocket URL
          <input
            value={form.url}
            onChange={(event) => update({ url: event.target.value })}
            placeholder="ws://client-room-pc:9123/ws"
            title="WebSocket URL exposed by the Vision Mixer Bridge"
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
        <div className="config-kv v1hd-status-grid">
          <div>
            <span>Model</span>
            <strong>{status.modelDescription ?? status.model ?? "—"}</strong>
          </div>
          <div>
            <span>MIDI source</span>
            <code>{status.midiSource ?? "Not connected"}</code>
          </div>
          <div>
            <span>MIDI channel</span>
            <strong>{status.midiChannel ?? "—"}</strong>
          </div>
          <div>
            <span>Bank A input</span>
            <strong>{status.state.inputA || "—"}</strong>
          </div>
          <div>
            <span>Bank B input</span>
            <strong>{status.state.inputB || "—"}</strong>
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
          {saving ? "Saving…" : "Save V-1HD settings"}
        </button>
      </div>
      {status?.lastError && <p className="banner error">{status.lastError}</p>}
    </section>
  );
}
