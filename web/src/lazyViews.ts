// Views loaded on first use that both workspace panes can show.

import { lazy } from "solid-js";

export const GraphModal = lazy(() => import("./modals/GraphModal"), {
  export: "GraphModal",
});
export const VaultHealthModal = lazy(() => import("./modals/VaultHealthModal"), {
  export: "VaultHealthModal",
});
export const ContainerSettingsView = lazy(() => import("./ContainerSettingsView"), {
  export: "ContainerSettingsView",
});
