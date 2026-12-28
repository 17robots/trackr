import { lazy } from "solid-js";

// The one lazily loaded MarkdownEditor shared by the Layout canvas modules, so
// they all resolve the editor chunk through the same lazy component.
export const MarkdownEditor = lazy(() => import("../MarkdownEditor"), { export: "MarkdownEditor" });
