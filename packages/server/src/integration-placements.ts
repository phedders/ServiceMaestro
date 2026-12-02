import {
  DEFAULT_INTEGRATION_PLACEMENTS,
  type AdapterPlacements,
  type IntegrationId,
  type IntegrationPlacement,
} from "@sm/shared";
import { getAvBridgeSettings } from "./av-bridge-settings.js";
import { getMidiSettings } from "./midi-settings.js";
import { getMqttSettings } from "./mqtt-settings.js";
import { getObsSettings } from "./obs-settings.js";
import { getX32Settings } from "./x32-settings.js";

function normalize(value: IntegrationPlacement[] | undefined): IntegrationPlacement[] {
  return Array.isArray(value) ? [...new Set(value)] : [...DEFAULT_INTEGRATION_PLACEMENTS];
}

export function getAdapterPlacements(): AdapterPlacements {
  return {
    mqtt: normalize(getMqttSettings().placements),
    obs: normalize(getObsSettings().placements),
    x32: normalize(getX32Settings().placements),
    avBridge: normalize(getAvBridgeSettings().placements),
    midi: normalize(getMidiSettings().placements),
  };
}

export function getAdapterPlacement(
  adapter: IntegrationId,
): IntegrationPlacement[] {
  return getAdapterPlacements()[adapter];
}
