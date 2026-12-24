import type { AiAskVaultInput, AiCompleteInput, AiProvidersResponse, AiResponse } from "./api";

export interface AiBridgeHandlers {
  listProviders: () => Promise<AiProvidersResponse>;
  complete: (input: AiCompleteInput) => Promise<AiResponse>;
  askVault: (input: AiAskVaultInput) => Promise<AiResponse>;
  openSettings: () => void;
}

let activeBridge: AiBridgeHandlers | null = null;

export function setAiBridge(handlers: AiBridgeHandlers | null): void {
  activeBridge = handlers;
}

export function getAiBridge(): AiBridgeHandlers | null {
  return activeBridge;
}
