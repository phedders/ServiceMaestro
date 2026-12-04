import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError } from "../api";
import { useAdapters } from "../adapters";

export default function MixerMaestroPage() {
  const { mixerMaestroUrl } = useAdapters();
  const [token, setToken] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [error, setError] = useState("");
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  const embed = useMemo(() => {
    if (!mixerMaestroUrl) return null;
    try {
      const url = new URL(mixerMaestroUrl, window.location.origin);
      url.searchParams.set("embed", "1");
      return { url: url.toString(), origin: url.origin };
    } catch {
      return null;
    }
  }, [mixerMaestroUrl]);

  const refresh = useCallback(async () => {
    try {
      const result = await api.mixerMaestroAssertion();
      setToken(result.token);
      setExpiresAt(result.expiresAt);
      setError("");
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message
          : "Could not authorise with Mixer Maestro";
      setError(message);
    }
  }, []);

  useEffect(() => {
    if (!embed) return;
    void refresh();
    const timer = window.setInterval(() => void refresh(), 20_000);
    return () => window.clearInterval(timer);
  }, [embed, refresh]);

  const sendAssertion = useCallback(() => {
    const target = iframeRef.current?.contentWindow;
    if (!token || !embed || !target) return;
    target.postMessage({ type: "mixer-maestro:auth", token }, embed.origin);
  }, [embed, token]);

  const openExternal = useCallback(() => {
    if (!token || !embed) return;
    const url = new URL(embed.url);
    url.searchParams.set("token", token);
    window.open(url.toString(), "_blank", "noopener,noreferrer");
  }, [embed, token]);

  useEffect(() => {
    sendAssertion();
  }, [sendAssertion]);

  if (!mixerMaestroUrl) {
    return (
      <section className="panel">
        <h1>Mixer Maestro</h1>
        <p className="muted">
          Set <code>SM_MIXER_MAESTRO_URL</code> to the Mixer Maestro base URL to embed it here.
        </p>
      </section>
    );
  }

  if (!embed) {
    return (
      <section className="panel">
        <h1>Mixer Maestro</h1>
        <p className="banner error">Invalid Mixer Maestro URL: {mixerMaestroUrl}</p>
      </section>
    );
  }

  if (window.location.protocol === "https:" && embed.origin.startsWith("http:")) {
    return (
      <section className="panel">
        <h1>Mixer Maestro</h1>
        <p className="banner error">
          The embedded Mixer Maestro URL uses HTTP while Service Maestro is HTTPS, so the
          browser will block the iframe. Use an HTTPS Mixer Maestro URL for the final
          deployment.
        </p>
        <p className="hint">
          For testing, open Mixer Maestro in a new tab. The short-lived assertion is passed
          in the URL and exchanged for a session there.
        </p>
        <div className="button-row">
          <button type="button" className="button primary" onClick={openExternal} disabled={!token}>
            Open Mixer Maestro in a new tab
          </button>
        </div>
      </section>
    );
  }

  return (
    <div className="mixer-maestro-page">
      <div className="panel-heading">
        <div>
          <h1>Mixer Maestro</h1>
          <p className="muted">
            Embedded mixer workspace. Authentication is passed from Service Maestro as a
            short-lived assertion.
          </p>
        </div>
        <span className={`badge ${token ? "live" : ""}`}>
          {token ? "authorised" : "waiting"}
        </span>
      </div>
      {error && <p className="banner error">{error}</p>}
      {expiresAt && (
        <p className="hint">
          Assertion valid until {new Date(expiresAt).toLocaleTimeString()}. If the iframe is
          blocked by the browser, open it in a new tab.
        </p>
      )}
      <div className="button-row">
        <button type="button" className="button ghost small" onClick={openExternal} disabled={!token}>
          Open in new tab
        </button>
      </div>
      <iframe
        ref={iframeRef}
        className="mixer-maestro-frame"
        src={embed.url}
        title="Mixer Maestro"
        onLoad={sendAssertion}
        allow="fullscreen"
      />
    </div>
  );
}
