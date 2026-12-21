// How the app looks, kept per browser: the collapsed sidebar (Cmd+\), the
// theme and the display scale.

import { createSignal } from "solid-js";
import { isNarrowViewport } from "./mobile";
import {
  applyScale,
  applyTheme,
  loadSavedScale,
  loadSavedSidebarCollapsed,
  loadSavedTheme,
  SIDEBAR_STORAGE_KEY,
  type ScaleId,
  type ThemeId,
} from "../workspacePrefs";

export function createDisplayPrefs() {
  const [sidebarCollapsed, setSidebarCollapsedRaw] = createSignal(
    isNarrowViewport() ? true : loadSavedSidebarCollapsed(),
  );
  function setSidebarCollapsed(next: boolean) {
    setSidebarCollapsedRaw(next);
    if (isNarrowViewport()) return;
    try {
      localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? "1" : "0");
    } catch {
      // ignore
    }
  }
  const initialTheme = loadSavedTheme();
  const [theme, setTheme] = createSignal<ThemeId>(initialTheme);
  applyTheme(initialTheme);

  const initialScale = loadSavedScale();
  const [scale, setScale] = createSignal<ScaleId>(initialScale);
  applyScale(initialScale);

  function selectTheme(next: ThemeId) {
    setTheme(next);
    applyTheme(next);
  }

  function selectScale(next: ScaleId) {
    setScale(next);
    applyScale(next);
  }

  const [zenMode, setZenMode] = createSignal(false);
  function toggleZenMode() {
    setZenMode((prev) => !prev);
  }

  return {
    sidebarCollapsed,
    setSidebarCollapsed,
    zenMode,
    setZenMode,
    toggleZenMode,
    theme,
    selectTheme,
    scale,
    selectScale,
  };
}
