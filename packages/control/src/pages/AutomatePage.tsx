import { INTEGRATION_IDS, type IntegrationId } from "@sm/shared";
import { useAdapters } from "../adapters";
import { IntegrationControls } from "../components/IntegrationControls";

const LABELS: Record<IntegrationId, string> = {
  mqtt: "MQTT",
  obs: "OBS",
  x32: "X32 audio",
  avBridge: "AV-WS-Bridge",
  midi: "MIDI controller",
};

export default function AutomatePage({
  notify,
}: {
  notify: (text: string, kind?: "info" | "error") => void;
}) {
  const { modes, placements } = useAdapters();
  const sections = INTEGRATION_IDS.filter(
    (id) => modes[id] !== "off" && placements[id].includes("automate"),
  );

  if (!sections.length) {
    return (
      <section className="panel">
        <p className="muted">
          No integration controls are assigned to Automate. Choose <strong>Automate</strong> under
          an integration&apos;s <strong>Show in</strong> setting.
        </p>
      </section>
    );
  }

  return (
    <div className="config-page automate-page">
      <p className="hint">
        Controls from the integrations assigned to <strong>Automate</strong>.
      </p>
      {sections.map((integration) => (
        <div className="automate-section" key={integration}>
          <div className="automate-section-heading">{LABELS[integration]}</div>
          <IntegrationControls integration={integration} notify={notify} />
        </div>
      ))}
    </div>
  );
}
