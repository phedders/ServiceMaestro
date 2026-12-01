import { createContext, useContext, type ReactNode } from "react";
import type { IntegrationSettings } from "@sm/shared";

export interface AdapterAvailability {
  songSelectEnabled: boolean;
  churchSuiteEnabled: boolean;
  mqttEnabled: boolean;
  obsEnabled: boolean;
  avBridgeEnabled: boolean;
  x32Enabled: boolean;
  modes: IntegrationSettings;
  refresh: () => Promise<void>;
}

const AdapterContext = createContext<AdapterAvailability>({
  songSelectEnabled: false,
  churchSuiteEnabled: false,
  mqttEnabled: false,
  obsEnabled: false,
  avBridgeEnabled: false,
  x32Enabled: false,
  modes: {
    songSelect: "off",
    churchSuite: "off",
    mqtt: "off",
    obs: "off",
    avBridge: "off",
    x32: "off",
  },
  refresh: async () => undefined,
});

export function AdapterProvider({
  value,
  children,
}: {
  value: AdapterAvailability;
  children: ReactNode;
}) {
  return <AdapterContext.Provider value={value}>{children}</AdapterContext.Provider>;
}

export function useAdapters(): AdapterAvailability {
  return useContext(AdapterContext);
}
