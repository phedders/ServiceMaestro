import { useEffect, useState } from "react";
import type { MidiStatus } from "@sm/shared";
import { api } from "../api";
import { useAdapters } from "../adapters";

export function MidiControls() {
  const { midiEnabled } = useAdapters();
  const [status, setStatus] = useState<MidiStatus | null>(null);

  useEffect(() => {
    if (!midiEnabled) {
      setStatus(null);
      return;
    }
    let active = true;
    const refresh = () => {
      api
        .midiStatus()
        .then((result) => {
          if (active) setStatus(result.status);
        })
        .catch(() => undefined);
    };
    void refresh();
    const timer = window.setInterval(refresh, 2500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [midiEnabled]);

  if (!midiEnabled) return null;

  const events = [...(status?.events ?? [])].reverse().slice(0, 10);
  const connected = Boolean(status?.connected && status?.deviceConnected);

  return (
    <section className="panel wide-panel">
      <div className="panel-heading">
        <div>
          <h2>MIDI controller</h2>
          <p className="muted">
            {status?.device?.modelDescription ?? status?.device?.model ?? "No device selected"}
            {status?.device?.midiSource ? ` · ${status.device.midiSource}` : ""}
          </p>
        </div>
        <span className={`badge ${connected ? "live" : status?.configured ? "rehearsal" : ""}`}>
          {connected ? "connected" : status?.configured ? "disconnected" : "not configured"}
        </span>
      </div>
      {events.length === 0 ? (
        <p className="muted">No MIDI events received yet.</p>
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
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
