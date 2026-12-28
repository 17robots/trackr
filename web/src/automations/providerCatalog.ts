import type { ConnectionResourceItem, ConnectionResources, IntegrationPackInfo } from "../api";
import {
  INPUT_KIND_CATALOG,
  OUTPUT_KIND_CATALOG,
  allInputKinds,
  allOutputKinds,
  extractOutputParamNames,
  fillOutputPreview,
  findInputKind,
  findOutputKind,
  inputKindsForProvider,
  outputKindsForProvider,
  resourceOptionsFor as sharedResourceOptionsFor,
  sampleParamsFor,
  syncIntegrationPacksToCatalog as sharedSyncIntegrationPacksToCatalog,
  type ProviderInputKind,
  type ProviderOutputKind,
  type StudioPropField,
  type StudioVariableSpec,
} from "../../../packages/shared/providerCatalog";

export {
  INPUT_KIND_CATALOG,
  OUTPUT_KIND_CATALOG,
  allInputKinds,
  allOutputKinds,
  extractOutputParamNames,
  fillOutputPreview,
  findInputKind,
  findOutputKind,
  inputKindsForProvider,
  outputKindsForProvider,
  sampleParamsFor,
  type ProviderInputKind,
  type ProviderOutputKind,
  type StudioPropField,
  type StudioVariableSpec,
};

export function syncIntegrationPacksToCatalog(packs: IntegrationPackInfo[]): void {
  sharedSyncIntegrationPacksToCatalog(packs);
}

export function resourceOptionsFor(
  resources: ConnectionResources | null | undefined,
  groupKey?: string,
): ConnectionResourceItem[] {
  return sharedResourceOptionsFor(resources, groupKey);
}
