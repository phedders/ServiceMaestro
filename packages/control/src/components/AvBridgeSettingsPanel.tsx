import { useEffect, useState } from "react";
import type { AvBridgeSettings, AvBridgeSettingsInput, AvBridgeStatus } from "@sm/shared";
import { useAdapters } from "../adapters";
import { api, ApiError } from "../api";

function toInput(settings: AvBridgeSettings): AvBridgeSettingsInput {
  const { hasToken: _hasToken, ...rest } = settings;
  return { ...rest, token: "", clearToken: false };
}

export function AvBridgeSettingsPanel({
  notify,
}: {
  notify: (text: string, kind?: "info" | "error") => void;
}) {
  const { modes } = useAdapters();
  const [form, setForm] = useState<AvBridgeSettingsInput | null>(null);
  const [saved, setSaved] = useState<AvBridgeSettings | null>(null);
  const [status, setStatus] = useState<AvBridgeStatus | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  function apply(settings: AvBridgeSettings, nextStatus?: AvBridgeStatus) {
    setSaved(settings);
    setForm(toInput(settings));
    if (nextStatus) setStatus(nextStatus);
  }

  useEffect(() => {
    api
      .avBridgeSettings()
      .then((result) => apply(result.settings, result.status))
      .catch((error) =>
        notify(
          error instanceof ApiError ? error.message : "Could not load AV Bridge settings",
          "error",
        ),
      );
  }, []);

  function update(patch: Partial<AvBridgeSettingsInput>) {
    setForm((current) => (current ? { ...current, ...patch } : current));
  }

  async function save() {
    if (!form) return;
    setSaving(true);
    try {
      const result = await api.saveAvBridgeSettings({
        ...form,
        url: form.url.trim(),
      });
      apply(result.settings, result.status);
      notify("AV-WS-Bridge settings saved");
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not save AV Bridge settings",
        "error",
      );
    } finally {
      setSaving(false);
    }
  }

  async function testConnection() {
    setTesting(true);
    try {
      const result = await api.testAvBridgeConnection();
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
      <section className="panel avbridge-settings-panel" id="settings-av-bridge">
        <p className="muted">Loading AV Bridge settings…</p>
      </section>
    );
  }

  const dirty = saved ? JSON.stringify(toInput(saved)) !== JSON.stringify(form) : true;

  return (
    <section className="panel avbridge-settings-panel" id="settings-av-bridge">
      <div className="panel-heading">
        <div>
          <h2>AV Bridge</h2>
          <p className="muted">
            Connect to the AV-WS-Bridge WebSocket. The bridge talks to the mixer over MIDI;
            this server can run in another room. When one bridge hosts several devices, use its
            <code>/ws/v1hd</code> endpoint.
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
        Adapter mode: <strong>{modes.avBridge}</strong>.{" "}
        {modes.avBridge === "shared"
          ? "The bridge URL follows the team shared settings; the token remains local."
          : "This server uses its own local bridge URL and token."}
      </p>

      <div className="avbridge-settings-grid">
        <label>
          Bridge WebSocket URL
          <input
            value={form.url}
            onChange={(event) => update({ url: event.target.value })}
            placeholder="ws://client-room-pc:9123/ws/v1hd"
            title="WebSocket URL exposed by the AV-WS-Bridge"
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
          {saving ? "Saving…" : "Save AV Bridge settings"}
        </button>
      </div>
      {status?.lastError && <p className="banner error">{status.lastError}</p>}
    </section>
  );
}
