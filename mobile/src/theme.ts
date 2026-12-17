import * as SecureStore from "expo-secure-store";
import React, { createContext, useContext, useEffect, useState } from "react";

export type MobileThemeId =
  | "codex"
  | "obsidian"
  | "tokyo-night"
  | "catppuccin"
  | "nord"
  | "paper";

export interface ThemePalette {
  id: MobileThemeId;
  name: string;
  mode: "dark" | "light";
  bg: string;
  bgCard: string;
  bgElevated: string;
  bgInput: string;
  bgBubble: string;
  bgCode: string;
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
}

export const MOBILE_THEMES: Record<MobileThemeId, ThemePalette> = {
  codex: {
    id: "codex",
    name: "Codex Minimal",
    mode: "dark",
    bg: "#09090b",
    bgCard: "#0f1012",
    bgElevated: "#151619",
    bgInput: "#131417",
    bgBubble: "#18181b",
    bgCode: "#111215",
    border: "rgba(255, 255, 255, 0.062)",
    borderStrong: "rgba(255, 255, 255, 0.13)",
    text: "#f1f1f3",
    textSoft: "#b3b4bc",
    textMuted: "#787a84",
    textDim: "#4e505a",
    accent: "#f4f4f5",
    accentText: "#09090b",
    accentBg: "rgba(255, 255, 255, 0.075)",
    accentBorder: "rgba(255, 255, 255, 0.2)",
    ok: "#34d399",
    okBg: "rgba(52, 211, 153, 0.12)",
    warn: "#fbbf24",
    warnBg: "rgba(251, 191, 36, 0.12)",
    err: "#f87171",
    errBg: "rgba(248, 113, 113, 0.12)",
  },
  obsidian: {
    id: "obsidian",
    name: "Obsidian",
    mode: "dark",
    bg: "#09090b",
    bgCard: "#0f1012",
    bgElevated: "#151619",
    bgInput: "#131417",
    bgBubble: "#18181b",
    bgCode: "#111215",
    border: "rgba(255, 255, 255, 0.062)",
    borderStrong: "rgba(255, 255, 255, 0.13)",
    text: "#f0f1f4",
    textSoft: "#b2b5be",
    textMuted: "#767a84",
    textDim: "#4c505a",
    accent: "#7dd3fc",
    accentText: "#09090b",
    accentBg: "rgba(125, 211, 252, 0.1)",
    accentBorder: "rgba(125, 211, 252, 0.28)",
    ok: "#34d399",
    okBg: "rgba(52, 211, 153, 0.12)",
    warn: "#fbbf24",
    warnBg: "rgba(251, 191, 36, 0.12)",
    err: "#fb7185",
    errBg: "rgba(251, 113, 133, 0.12)",
  },
  "tokyo-night": {
    id: "tokyo-night",
    name: "Tokyo Night",
    mode: "dark",
    bg: "#13141c",
    bgCard: "#1a1b26",
    bgElevated: "#222436",
    bgInput: "#161722",
    bgBubble: "#24283b",
    bgCode: "#15161e",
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
  },
  catppuccin: {
    id: "catppuccin",
    name: "Catppuccin",
    mode: "dark",
    bg: "#11111b",
    bgCard: "#181825",
    bgElevated: "#1e1e2e",
    bgInput: "#151521",
    bgBubble: "#262637",
    bgCode: "#14141f",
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
  },
  nord: {
    id: "nord",
    name: "Nordic Frost",
    mode: "dark",
    bg: "#242933",
    bgCard: "#2e3440",
    bgElevated: "#3b4252",
    bgInput: "#292e39",
    bgBubble: "#3b4252",
    bgCode: "#262b36",
    border: "rgba(236, 239, 244, 0.1)",
    borderStrong: "rgba(236, 239, 244, 0.2)",
    text: "#eceff4",
    textSoft: "#d8dee9",
    textMuted: "#9aa5b8",
    textDim: "#687387",
    accent: "#88c0d0",
    accentText: "#1f242d",
    accentBg: "rgba(136, 192, 208, 0.15)",
    accentBorder: "rgba(136, 192, 208, 0.35)",
    ok: "#a3be8c",
    okBg: "rgba(163, 190, 140, 0.14)",
    warn: "#ebcb8b",
    warnBg: "rgba(235, 203, 139, 0.14)",
    err: "#bf616a",
    errBg: "rgba(191, 97, 106, 0.16)",
  },
  paper: {
    id: "paper",
    name: "Daylight Paper",
    mode: "light",
    bg: "#f5f5f7",
    bgCard: "#ffffff",
    bgElevated: "#eef0f4",
    bgInput: "#ffffff",
    bgBubble: "#e9ecf2",
    bgCode: "#f1f3f7",
    border: "rgba(15, 23, 42, 0.09)",
    borderStrong: "rgba(15, 23, 42, 0.18)",
    text: "#111318",
    textSoft: "#334155",
    textMuted: "#64748b",
    textDim: "#94a3b8",
    accent: "#111318",
    accentText: "#ffffff",
    accentBg: "rgba(17, 19, 24, 0.08)",
    accentBorder: "rgba(17, 19, 24, 0.22)",
    ok: "#059669",
    okBg: "rgba(5, 150, 105, 0.1)",
    warn: "#d97706",
    warnBg: "rgba(217, 119, 6, 0.1)",
    err: "#dc2626",
    errBg: "rgba(220, 38, 38, 0.1)",
  },
};

export const MOBILE_THEME_LIST: ThemePalette[] = [
  MOBILE_THEMES.codex,
  MOBILE_THEMES.obsidian,
  MOBILE_THEMES["tokyo-night"],
  MOBILE_THEMES.catppuccin,
  MOBILE_THEMES.nord,
  MOBILE_THEMES.paper,
];

export const COLORS: ThemePalette = MOBILE_THEMES.codex;

const THEME_KEY = "trackr.mobile.theme.v1";

interface ThemeCtxValue {
  theme: ThemePalette;
  themeId: MobileThemeId;
  setThemeId: (id: MobileThemeId) => void;
}

const ThemeCtx = createContext<ThemeCtxValue>({
  theme: MOBILE_THEMES.codex,
  themeId: "codex",
  setThemeId: () => {},
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [themeId, setThemeIdState] = useState<MobileThemeId>("codex");

  useEffect(() => {
    void SecureStore.getItemAsync(THEME_KEY)
      .then((saved) => {
        if (saved && saved in MOBILE_THEMES) {
          setThemeIdState(saved as MobileThemeId);
        }
      })
      .catch(() => {});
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
