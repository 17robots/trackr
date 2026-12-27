import type { ServerMeta } from "./servers";
import type { CapacitorGlobal } from "./app/nativeBridge";

declare global {
  const __TRACKR_APP_VERSION__: string | undefined;

  interface Window {
    __trackrBootMeta?: ServerMeta;
    __trackrNoPwHooksInstalled?: boolean;
    Capacitor?: CapacitorGlobal;
  }
}

export {};
