import type { IntegrationId } from "@sm/shared";
import { AvBridgeControls } from "./AvBridgeControls";
import { MidiControls } from "./MidiControls";
import { MqttControls } from "./MqttControls";
import { ObsControls } from "./ObsControls";
import { X32Controls } from "./X32Controls";

export function IntegrationControls({
  integration,
  notify,
}: {
  integration: IntegrationId;
  notify: (text: string, kind?: "info" | "error") => void;
}) {
  switch (integration) {
    case "mqtt":
      return <MqttControls placement="live" notify={notify} />;
    case "obs":
      return <ObsControls notify={notify} />;
    case "x32":
      return <X32Controls notify={notify} />;
    case "avBridge":
      return <AvBridgeControls notify={notify} />;
    case "midi":
      return <MidiControls />;
  }
}
