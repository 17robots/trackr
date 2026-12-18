import * as SecureStore from "expo-secure-store";
import React, { createContext, useContext, useEffect, useState } from "react";

export type MobileThemeId =
  | "notion"
  | "notion-light"
  | "graphite"
  | "nordic"
  | "tokyo-night"
  | "catppuccin";

export interface ThemePalette {
  id: MobileThemeId;
  name: string;
  mode: "dark" | "light";
  bg: string;
  sidebar: string;
  surface: string;
  surfaceHover: string;
  bgCard: string;
  bgElevated: string;
  bgInput: string;
  bgBubble: string;
  bgCode: string;
  pillBg: string;
  rowSep: string;
  border: string;
  borderStrong: string;
  text: string;
  textSoft: string;
  textMuted: string;
  textDim: string;
  accent: string;
  accentText: string;
  accentBg: string;
  accentBorder: string;
  ok: string;
  okBg: string;
  warn: string;
  warnBg: string;
  err: string;
  errBg: string;
  backdrop: string;
}

export const MOBILE_THEMES: Record<MobileThemeId, ThemePalette> = {
  notion: {
    id: "notion",
    name: "Notion Dark",
    mode: "dark",
    bg: "#191919",
    sidebar: "#202020",
    surface: "#202020",
    surfaceHover: "rgba(255, 255, 255, 0.055)",
    bgCard: "#202020",
    bgElevated: "#262626",
    bgInput: "rgba(255, 255, 255, 0.055)",
    bgBubble: "#262626",
    bgCode: "rgba(255, 255, 255, 0.05)",
    pillBg: "rgba(255, 255, 255, 0.075)",
    rowSep: "rgba(255, 255, 255, 0.06)",
    border: "rgba(255, 255, 255, 0.085)",
    borderStrong: "rgba(255, 255, 255, 0.15)",
    text: "rgba(255, 255, 255, 0.88)",
    textSoft: "rgba(255, 255, 255, 0.68)",
    textMuted: "rgba(255, 255, 255, 0.44)",
    textDim: "rgba(255, 255, 255, 0.3)",
    accent: "#2383e2",
    accentText: "#ffffff",
    accentBg: "rgba(35, 131, 226, 0.17)",
    accentBorder: "rgba(35, 131, 226, 0.42)",
    ok: "#4dab7a",
    okBg: "rgba(77, 171, 122, 0.15)",
    warn: "#e09f5a",
    warnBg: "rgba(224, 159, 90, 0.15)",
    err: "#e06c75",
    errBg: "rgba(224, 108, 117, 0.15)",
    backdrop: "rgba(15, 15, 15, 0.68)",
  },
  "notion-light": {
    id: "notion-light",
    name: "Notion Light",
    mode: "light",
    bg: "#ffffff",
    sidebar: "#f7f7f5",
    surface: "#ffffff",
    surfaceHover: "rgba(55, 53, 47, 0.05)",
    bgCard: "#ffffff",
    bgElevated: "#f7f6f3",
    bgInput: "rgba(55, 53, 47, 0.035)",
    bgBubble: "#f7f6f3",
    bgCode: "#f7f6f3",
    pillBg: "rgba(55, 53, 47, 0.07)",
    rowSep: "rgba(55, 53, 47, 0.07)",
    border: "rgba(55, 53, 47, 0.1)",
    borderStrong: "rgba(55, 53, 47, 0.18)",
    text: "#37352f",
    textSoft: "rgba(55, 53, 47, 0.72)",
    textMuted: "rgba(55, 53, 47, 0.5)",
    textDim: "rgba(55, 53, 47, 0.34)",
    accent: "#2383e2",
    accentText: "#ffffff",
    accentBg: "rgba(35, 131, 226, 0.1)",
    accentBorder: "rgba(35, 131, 226, 0.35)",
    ok: "#0f7b6c",
    okBg: "rgba(15, 123, 108, 0.12)",
    warn: "#c4683b",
    warnBg: "rgba(196, 104, 59, 0.12)",
    err: "#e03e3e",
    errBg: "rgba(224, 62, 62, 0.12)",
    backdrop: "rgba(15, 15, 15, 0.36)",
  },
  graphite: {
    id: "graphite",
    name: "Graphite",
    mode: "dark",
    bg: "#111110",
    sidebar: "#161513",
    surface: "#1b1a18",
    surfaceHover: "rgba(255, 248, 236, 0.048)",
    bgCard: "#1b1a18",
    bgElevated: "#24221f",
    bgInput: "rgba(255, 248, 236, 0.058)",
    bgBubble: "#24221f",
    bgCode: "rgba(255, 248, 236, 0.045)",
    pillBg: "rgba(255, 248, 236, 0.058)",
    rowSep: "rgba(255, 246, 232, 0.045)",
    border: "rgba(255, 246, 232, 0.075)",
    borderStrong: "rgba(255, 246, 232, 0.145)",
    text: "#f2efe9",
    textSoft: "#c4bdb2",
    textMuted: "#868075",
    textDim: "#5d5850",
    accent: "#e09f5a",
    accentText: "#19130c",
    accentBg: "rgba(224, 159, 90, 0.14)",
    accentBorder: "rgba(224, 159, 90, 0.34)",
    ok: "#6bc48c",
    okBg: "rgba(107, 196, 140, 0.14)",
    warn: "#e09f5a",
    warnBg: "rgba(224, 159, 90, 0.14)",
    err: "#e47c7c",
    errBg: "rgba(228, 124, 124, 0.14)",
    backdrop: "rgba(8, 7, 6, 0.72)",
  },
  nordic: {
    id: "nordic",
    name: "Nordic",
    mode: "dark",
    bg: "#0d1114",
    sidebar: "#11161a",
    surface: "#151c20",
    surfaceHover: "rgba(235, 248, 244, 0.045)",
    bgCard: "#151c20",
    bgElevated: "#1d262c",
    bgInput: "rgba(235, 248, 244, 0.055)",
    bgBubble: "#1d262c",
    bgCode: "rgba(235, 248, 244, 0.045)",
    pillBg: "rgba(235, 248, 244, 0.055)",
    rowSep: "rgba(235, 248, 244, 0.045)",
    border: "rgba(235, 248, 244, 0.072)",
    borderStrong: "rgba(235, 248, 244, 0.14)",
    text: "#ecf3f0",
    textSoft: "#b3c4be",
    textMuted: "#748882",
    textDim: "#52635e",
    accent: "#5ec99a",
    accentText: "#0a1812",
    accentBg: "rgba(94, 201, 154, 0.14)",
    accentBorder: "rgba(94, 201, 154, 0.34)",
    ok: "#5ec99a",
    okBg: "rgba(94, 201, 154, 0.14)",
    warn: "#e3b868",
    warnBg: "rgba(227, 184, 104, 0.14)",
    err: "#e47d7d",
    errBg: "rgba(228, 125, 125, 0.14)",
    backdrop: "rgba(6, 9, 11, 0.72)",
  },
  "tokyo-night": {
    id: "tokyo-night",
    name: "Tokyo Night",
    mode: "dark",
    bg: "#13141c",
    sidebar: "#171822",
    surface: "#1a1b26",
    surfaceHover: "rgba(154, 165, 206, 0.07)",
    bgCard: "#1a1b26",
    bgElevated: "#222436",
    bgInput: "#161722",
    bgBubble: "#24283b",
    bgCode: "#15161e",
    pillBg: "rgba(154, 165, 206, 0.09)",
    rowSep: "rgba(154, 165, 206, 0.08)",
    border: "rgba(154, 165, 206, 0.12)",
    borderStrong: "rgba(154, 165, 206, 0.24)",
    text: "#c0caf5",
    textSoft: "#a9b1d6",
    textMuted: "#7982a9",
    textDim: "#565f89",
    accent: "#7aa2f7",
    accentText: "#0f111a",
    accentBg: "rgba(122, 162, 247, 0.15)",
    accentBorder: "rgba(122, 162, 247, 0.36)",
    ok: "#9ece6a",
    okBg: "rgba(158, 206, 106, 0.12)",
    warn: "#e0af68",
    warnBg: "rgba(224, 175, 104, 0.12)",
    err: "#f7768e",
    errBg: "rgba(247, 118, 142, 0.12)",
    backdrop: "rgba(10, 11, 18, 0.7)",
  },
  catppuccin: {
    id: "catppuccin",
    name: "Catppuccin",
    mode: "dark",
    bg: "#11111b",
    sidebar: "#161622",
    surface: "#181825",
    surfaceHover: "rgba(205, 214, 244, 0.06)",
    bgCard: "#181825",
    bgElevated: "#1e1e2e",
    bgInput: "#151521",
    bgBubble: "#262637",
    bgCode: "#14141f",
    pillBg: "rgba(205, 214, 244, 0.08)",
    rowSep: "rgba(205, 214, 244, 0.06)",
    border: "rgba(205, 214, 244, 0.09)",
    borderStrong: "rgba(205, 214, 244, 0.18)",
    text: "#cdd6f4",
    textSoft: "#bac2de",
    textMuted: "#7f849c",
    textDim: "#585b70",
    accent: "#cba6f7",
    accentText: "#11111b",
    accentBg: "rgba(203, 166, 247, 0.14)",
    accentBorder: "rgba(203, 166, 247, 0.34)",
    ok: "#a6e3a1",
    okBg: "rgba(166, 227, 161, 0.12)",
    warn: "#f9e2af",
    warnBg: "rgba(249, 226, 175, 0.12)",
    err: "#f38ba8",
    errBg: "rgba(243, 139, 168, 0.12)",
    backdrop: "rgba(10, 10, 18, 0.72)",
  },
};

export const MOBILE_THEME_LIST: ThemePalette[] = [
  MOBILE_THEMES.notion,
  MOBILE_THEMES["notion-light"],
  MOBILE_THEMES.graphite,
  MOBILE_THEMES.nordic,
  MOBILE_THEMES["tokyo-night"],
  MOBILE_THEMES.catppuccin,
];

export const COLORS: ThemePalette = MOBILE_THEMES.notion;

const THEME_KEY = "trackr.mobile.theme.v2";
const LEGACY_THEME_KEY = "trackr.mobile.theme.v1";

function resolveThemeId(raw: string | null): MobileThemeId {
  if (!raw) return "notion";
  if (raw in MOBILE_THEMES) return raw as MobileThemeId;
  if (raw === "nord") return "nordic";
  if (raw === "paper") return "notion-light";
  // Map old defaults ("codex", "obsidian") to Trackr's default Notion Dark
  return "notion";
}

interface ThemeCtxValue {
  theme: ThemePalette;
  themeId: MobileThemeId;
  setThemeId: (id: MobileThemeId) => void;
}

const ThemeCtx = createContext<ThemeCtxValue>({
  theme: MOBILE_THEMES.notion,
  themeId: "notion",
  setThemeId: () => {},
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [themeId, setThemeIdState] = useState<MobileThemeId>("notion");

  useEffect(() => {
    void (async () => {
      try {
        const savedV2 = await SecureStore.getItemAsync(THEME_KEY);
        if (savedV2) {
          setThemeIdState(resolveThemeId(savedV2));
          return;
        }
        const savedLegacy = await SecureStore.getItemAsync(LEGACY_THEME_KEY);
        if (savedLegacy) {
          setThemeIdState(resolveThemeId(savedLegacy));
        }
      } catch {
        // ignore storage errors
      }
    })();
  }, []);

  const setThemeId = (id: MobileThemeId) => {
    setThemeIdState(id);
    void SecureStore.setItemAsync(THEME_KEY, id).catch(() => {});
  };

  return React.createElement(
    ThemeCtx.Provider,
    { value: { theme: MOBILE_THEMES[themeId], themeId, setThemeId } },
    children,
  );
}

export function useTheme(): ThemeCtxValue {
  return useContext(ThemeCtx);
}
