import type { MusiciansListenerStatus } from "@sm/shared";

type SyncMusiciansListener = () => Promise<MusiciansListenerStatus>;

let syncHandler: SyncMusiciansListener | null = null;
let status: MusiciansListenerStatus = {
  enabled: true,
  port: 8082,
  protocol: "https",
  running: false,
  error: null,
};

export function registerMusiciansListenerSync(handler: SyncMusiciansListener): void {
  syncHandler = handler;
}

export function musiciansListenerStatus(): MusiciansListenerStatus {
  return status;
}

export function setMusiciansListenerStatus(next: MusiciansListenerStatus): void {
  status = next;
}

export async function syncMusiciansListener(): Promise<MusiciansListenerStatus> {
  if (!syncHandler) return status;
  status = await syncHandler();
  return status;
}
