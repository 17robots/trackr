import { lazy } from "solid-js";

// The one lazily loaded ObsidianEditor shared by the Layout canvas modules, so
// they all resolve the editor chunk through the same lazy component.
export const ObsidianEditor = lazy(() => import("../ObsidianEditor"), { export: "ObsidianEditor" });
