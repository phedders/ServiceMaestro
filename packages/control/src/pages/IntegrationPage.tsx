import type { IntegrationId } from "@sm/shared";
import { IntegrationControls } from "../components/IntegrationControls";

export default function IntegrationPage({
  integration,
  notify,
}: {
  integration: IntegrationId;
  notify: (text: string, kind?: "info" | "error") => void;
}) {
  return (
    <div className="config-page integration-page">
      <IntegrationControls integration={integration} notify={notify} />
    </div>
  );
}
