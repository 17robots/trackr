import type { WorkspaceBootstrapResponse } from "./api";
import type { ServerMeta } from "./servers";
import type { CapacitorGlobal } from "./app/nativeBridge";

export interface BootBootstrapCache {
  url: string;
  wsId: number | undefined;
  includeBodies: "1" | "0" | "auto";
  data: WorkspaceBootstrapResponse;
}

declare global {
  const __TRACKR_APP_VERSION__: string | undefined;

  interface Window {
    __trackrBootMeta?: ServerMeta;
    __trackrBootBootstrap?: BootBootstrapCache;
    __trackrNoPwHooksInstalled?: boolean;
    Capacitor?: CapacitorGlobal;
  }
}

export {};
