import { Directory, File, Paths } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import React, { createContext, useContext, useEffect, useState } from "react";

export type MobileThemeId =
  | "notion"
  | "notion-light"
  | "paper"
  | "graphite"
  | "nordic"
  | "tokyo-night"
  | "catppuccin"
  | "rosepine";

export type MobileUiScale = "compact" | "comfortable" | "spacious";

export const UI_SCALE_FACTOR: Record<MobileUiScale, number> = {
  compact: 0.92,
  comfortable: 1.0,
  spacious: 1.1,
};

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
  paper: {
    id: "paper",
    name: "Warm Paper",
    mode: "light",
    bg: "#fbf7ef",
    sidebar: "#f3ede1",
    surface: "#fdfaf3",
    surfaceHover: "rgba(68, 56, 38, 0.055)",
    bgCard: "#fdfaf3",
    bgElevated: "#f4ede0",
    bgInput: "rgba(68, 56, 38, 0.045)",
    bgBubble: "#f1e9da",
    bgCode: "#f1e9da",
    pillBg: "rgba(68, 56, 38, 0.08)",
    rowSep: "rgba(68, 56, 38, 0.08)",
    border: "rgba(68, 56, 38, 0.12)",
    borderStrong: "rgba(68, 56, 38, 0.22)",
    text: "#2c2418",
    textSoft: "rgba(44, 36, 24, 0.74)",
    textMuted: "rgba(44, 36, 24, 0.52)",
    textDim: "rgba(44, 36, 24, 0.36)",
    accent: "#b45309",
    accentText: "#ffffff",
    accentBg: "rgba(180, 83, 9, 0.11)",
    accentBorder: "rgba(180, 83, 9, 0.34)",
    ok: "#15803d",
    okBg: "rgba(21, 128, 61, 0.12)",
    warn: "#b45309",
    warnBg: "rgba(180, 83, 9, 0.12)",
    err: "#b91c1c",
    errBg: "rgba(185, 28, 28, 0.12)",
    backdrop: "rgba(28, 22, 14, 0.38)",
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
  rosepine: {
    id: "rosepine",
    name: "Rosé Pine",
    mode: "dark",
    bg: "#191724",
    sidebar: "#1f1d2e",
    surface: "#1f1d2e",
    surfaceHover: "rgba(224, 222, 244, 0.06)",
    bgCard: "#1f1d2e",
    bgElevated: "#26233a",
    bgInput: "#1c1a2a",
    bgBubble: "#26233a",
    bgCode: "#171522",
    pillBg: "rgba(224, 222, 244, 0.08)",
    rowSep: "rgba(224, 222, 244, 0.07)",
    border: "rgba(224, 222, 244, 0.1)",
    borderStrong: "rgba(224, 222, 244, 0.2)",
    text: "#e0def4",
    textSoft: "#c4a7e7",
    textMuted: "#908caa",
    textDim: "#6e6a86",
    accent: "#ebbcba",
    accentText: "#191724",
    accentBg: "rgba(235, 188, 186, 0.15)",
    accentBorder: "rgba(235, 188, 186, 0.38)",
    ok: "#9ccfd8",
    okBg: "rgba(156, 207, 216, 0.14)",
    warn: "#f6c177",
    warnBg: "rgba(246, 193, 119, 0.14)",
    err: "#eb6f92",
    errBg: "rgba(235, 111, 146, 0.14)",
    backdrop: "rgba(15, 13, 22, 0.72)",
  },
};

export const MOBILE_THEME_LIST: ThemePalette[] = [
  MOBILE_THEMES.notion,
  MOBILE_THEMES["notion-light"],
  MOBILE_THEMES.paper,
  MOBILE_THEMES.graphite,
  MOBILE_THEMES.nordic,
  MOBILE_THEMES["tokyo-night"],
  MOBILE_THEMES.catppuccin,
  MOBILE_THEMES.rosepine,
];

export const COLORS: ThemePalette = MOBILE_THEMES.notion;

const LEGACY_THEME_KEY = "trackr.mobile.theme.v2";
const LEGACY_THEME_V1 = "trackr.mobile.theme.v1";

function prefsFile(): File {
  const dir = new Directory(Paths.document, "trackr-meta");
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return new File(dir, "ui_prefs_v1.json");
}

function resolveThemeId(raw: string | null | undefined): MobileThemeId {
  if (!raw) return "notion";
  if (raw in MOBILE_THEMES) return raw as MobileThemeId;
  if (raw === "nord") return "nordic";
  if (raw === "rose-pine") return "rosepine";
  return "notion";
}

function resolveUiScale(raw: string | null | undefined): MobileUiScale {
  if (raw === "compact" || raw === "spacious") return raw;
  return "comfortable";
}

interface ThemeCtxValue {
  theme: ThemePalette;
  themeId: MobileThemeId;
  setThemeId: (id: MobileThemeId) => void;
  uiScale: MobileUiScale;
  scaleFactor: number;
  setUiScale: (scale: MobileUiScale) => void;
}

const ThemeCtx = createContext<ThemeCtxValue>({
  theme: MOBILE_THEMES.notion,
  themeId: "notion",
  setThemeId: () => {},
  uiScale: "comfortable",
  scaleFactor: 1.0,
  setUiScale: () => {},
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [themeId, setThemeIdState] = useState<MobileThemeId>("notion");
  const [uiScale, setUiScaleState] = useState<MobileUiScale>("comfortable");

  useEffect(() => {
    void (async () => {
      try {
        const f = prefsFile();
        if (f.exists) {
          const parsed = JSON.parse(await f.text()) as { themeId?: string; uiScale?: string };
          if (parsed?.themeId) setThemeIdState(resolveThemeId(parsed.themeId));
          if (parsed?.uiScale) setUiScaleState(resolveUiScale(parsed.uiScale));
          return;
        }
        const savedV2 = await SecureStore.getItemAsync(LEGACY_THEME_KEY).catch(() => null);
        const savedLegacy = savedV2 ?? (await SecureStore.getItemAsync(LEGACY_THEME_V1).catch(() => null));
        if (savedLegacy) {
          const resolved = resolveThemeId(savedLegacy);
          setThemeIdState(resolved);
          try {
            f.write(JSON.stringify({ themeId: resolved, uiScale: "comfortable" }));
          } catch {
            // ignore
          }
        }
      } catch {
        // ignore storage errors
      }
    })();
  }, []);

  const persist = (nextTheme: MobileThemeId, nextScale: MobileUiScale) => {
    try {
      prefsFile().write(JSON.stringify({ themeId: nextTheme, uiScale: nextScale }));
    } catch {
      // ignore
    }
  };

  const setThemeId = (id: MobileThemeId) => {
    setThemeIdState(id);
    persist(id, uiScale);
  };

  const setUiScale = (scale: MobileUiScale) => {
    setUiScaleState(scale);
    persist(themeId, scale);
  };

  return React.createElement(
    ThemeCtx.Provider,
    {
      value: {
        theme: MOBILE_THEMES[themeId],
        themeId,
        setThemeId,
        uiScale,
        scaleFactor: UI_SCALE_FACTOR[uiScale],
        setUiScale,
      },
    },
    children,
  );
}

export function useTheme(): ThemeCtxValue {
  return useContext(ThemeCtx);
}
