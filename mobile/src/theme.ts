import { Directory, File, Paths } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import * as RN from "react-native";

export type ConcreteMobileThemeId =
  | "dark"
  | "light"
  | "paper"
  | "graphite"
  | "nordic"
  | "tokyo-night"
  | "catppuccin"
  | "rosepine";

export type MobileThemeId = "system" | ConcreteMobileThemeId;

const IS_IOS = RN.Platform?.OS === "ios";
export const MONO_FONT_FAMILY = IS_IOS ? "Menlo" : "monospace";
export const SERIF_FONT_FAMILY = IS_IOS ? "Georgia" : "serif";

export function getEditorFontFamily(font: MobileEditorFont): string | undefined {
  if (font === "serif") return SERIF_FONT_FAMILY;
  if (font === "mono") return MONO_FONT_FAMILY;
  return undefined;
}

export function scaledFont(base: number, scaleFactor: number): number {
  return Math.round(base * scaleFactor * 10) / 10;
}

export type MobileUiScale = "compact" | "comfortable" | "spacious";
export type MobileEditorFont = "sans" | "serif" | "mono";
export type MobileLineHeight = "compact" | "normal" | "relaxed";
export type MobileSidebarSort = "manual" | "alpha" | "recent";

export const UI_SCALE_FACTOR: Record<MobileUiScale, number> = {
  compact: 0.92,
  comfortable: 1.0,
  spacious: 1.1,
};

export const EDITOR_LINE_HEIGHT_MULT: Record<MobileLineHeight, number> = {
  compact: 1.4,
  normal: 1.6,
  relaxed: 1.82,
};

export interface ThemePalette {
  id: ConcreteMobileThemeId;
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

export const MOBILE_THEMES: Record<ConcreteMobileThemeId, ThemePalette> = {
  dark: {
    id: "dark",
    name: "Dark",
    mode: "dark",
    bg: "#1e1e1e",
    sidebar: "#181818",
    surface: "#1e1e1e",
    surfaceHover: "rgba(255, 255, 255, 0.048)",
    bgCard: "#232323",
    bgElevated: "#262626",
    bgInput: "rgba(255, 255, 255, 0.045)",
    bgBubble: "#242424",
    bgCode: "#242424",
    pillBg: "rgba(255, 255, 255, 0.065)",
    rowSep: "rgba(255, 255, 255, 0.055)",
    border: "rgba(255, 255, 255, 0.08)",
    borderStrong: "rgba(255, 255, 255, 0.14)",
    text: "rgba(255, 255, 255, 0.87)",
    textSoft: "rgba(255, 255, 255, 0.70)",
    textMuted: "rgba(255, 255, 255, 0.48)",
    textDim: "rgba(255, 255, 255, 0.32)",
    accent: "#7aa2e3",
    accentText: "#0d1526",
    accentBg: "rgba(122, 162, 227, 0.12)",
    accentBorder: "rgba(122, 162, 227, 0.28)",
    ok: "#4dab7a",
    okBg: "rgba(77, 171, 122, 0.14)",
    warn: "#e09f5a",
    warnBg: "rgba(224, 159, 90, 0.14)",
    err: "#e06c75",
    errBg: "rgba(224, 108, 117, 0.14)",
    backdrop: "rgba(12, 12, 12, 0.65)",
  },
  light: {
    id: "light",
    name: "Light",
    mode: "light",
    bg: "#ffffff",
    sidebar: "#f7f7f5",
    surface: "#ffffff",
    surfaceHover: "rgba(55, 53, 47, 0.05)",
    bgCard: "#ffffff",
    bgElevated: "#f7f6f3",
    bgInput: "rgba(55, 53, 47, 0.035)",
    bgBubble: "#ffffff",
    bgCode: "#f6f6f6",
    pillBg: "rgba(55, 53, 47, 0.07)",
    rowSep: "rgba(55, 53, 47, 0.07)",
    border: "rgba(55, 53, 47, 0.1)",
    borderStrong: "rgba(55, 53, 47, 0.18)",
    text: "#37352f",
    textSoft: "rgba(55, 53, 47, 0.82)",
    textMuted: "rgba(55, 53, 47, 0.72)",
    textDim: "rgba(55, 53, 47, 0.42)",
    accent: "#1a6ec7",
    accentText: "#ffffff",
    accentBg: "rgba(26, 110, 199, 0.1)",
    accentBorder: "rgba(26, 110, 199, 0.35)",
    ok: "#0f7b6c",
    okBg: "rgba(15, 123, 108, 0.12)",
    warn: "#c4683b",
    warnBg: "rgba(196, 104, 59, 0.12)",
    err: "#e03e3e",
    errBg: "rgba(224, 62, 62, 0.12)",
    backdrop: "rgba(15, 15, 15, 0.32)",
  },
  paper: {
    id: "paper",
    name: "Warm Paper",
    mode: "light",
    bg: "#f5f2eb",
    sidebar: "#ede9df",
    surface: "#fcfbf8",
    surfaceHover: "rgba(31, 28, 24, 0.045)",
    bgCard: "#fcfbf8",
    bgElevated: "#f2eee5",
    bgInput: "rgba(31, 28, 24, 0.035)",
    bgBubble: "#ffffff",
    bgCode: "rgba(31, 28, 24, 0.045)",
    pillBg: "rgba(31, 28, 24, 0.055)",
    rowSep: "rgba(31, 28, 24, 0.06)",
    border: "rgba(31, 28, 24, 0.09)",
    borderStrong: "rgba(31, 28, 24, 0.16)",
    text: "#201d19",
    textSoft: "#4e4941",
    textMuted: "#655f55",
    textDim: "rgba(32, 29, 25, 0.44)",
    accent: "#b5562a",
    accentText: "#ffffff",
    accentBg: "rgba(181, 86, 42, 0.11)",
    accentBorder: "rgba(181, 86, 42, 0.34)",
    ok: "#2f9660",
    okBg: "rgba(47, 150, 96, 0.12)",
    warn: "#b5562a",
    warnBg: "rgba(181, 86, 42, 0.12)",
    err: "#c64747",
    errBg: "rgba(198, 71, 71, 0.12)",
    backdrop: "rgba(25, 22, 18, 0.34)",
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
    bgBubble: "#252320",
    bgCode: "rgba(255, 248, 236, 0.045)",
    pillBg: "rgba(255, 248, 236, 0.058)",
    rowSep: "rgba(255, 246, 232, 0.045)",
    border: "rgba(255, 246, 232, 0.075)",
    borderStrong: "rgba(255, 246, 232, 0.145)",
    text: "#f2efe9",
    textSoft: "#c4bdb2",
    textMuted: "#968f83",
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
    bgBubble: "#1e282e",
    bgCode: "rgba(235, 248, 244, 0.045)",
    pillBg: "rgba(235, 248, 244, 0.055)",
    rowSep: "rgba(235, 248, 244, 0.045)",
    border: "rgba(235, 248, 244, 0.072)",
    borderStrong: "rgba(235, 248, 244, 0.14)",
    text: "#ecf3f0",
    textSoft: "#b3c4be",
    textMuted: "#8ca39c",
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
    bgInput: "rgba(154, 165, 206, 0.065)",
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
    bgInput: "rgba(205, 214, 244, 0.06)",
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
    bg: "#13111c",
    sidebar: "#181523",
    surface: "#1e1b2b",
    surfaceHover: "rgba(244, 236, 255, 0.048)",
    bgCard: "#1e1b2b",
    bgElevated: "#272338",
    bgInput: "rgba(244, 236, 255, 0.06)",
    bgBubble: "#29243a",
    bgCode: "rgba(244, 236, 255, 0.048)",
    pillBg: "rgba(244, 236, 255, 0.058)",
    rowSep: "rgba(244, 236, 255, 0.045)",
    border: "rgba(244, 236, 255, 0.075)",
    borderStrong: "rgba(244, 236, 255, 0.15)",
    text: "#efeaf6",
    textSoft: "#c0b7cf",
    textMuted: "#9a8fae",
    textDim: "#6f6582",
    accent: "#e49aa8",
    accentText: "#1b1116",
    accentBg: "rgba(228, 154, 168, 0.14)",
    accentBorder: "rgba(228, 154, 168, 0.36)",
    ok: "#7bc7b0",
    okBg: "rgba(123, 199, 176, 0.14)",
    warn: "#f6c177",
    warnBg: "rgba(246, 193, 119, 0.14)",
    err: "#eb7a8c",
    errBg: "rgba(235, 122, 140, 0.14)",
    backdrop: "rgba(9, 7, 15, 0.72)",
  },
};

export const MOBILE_THEME_LIST: ThemePalette[] = [
  MOBILE_THEMES.dark,
  MOBILE_THEMES.light,
  MOBILE_THEMES.paper,
  MOBILE_THEMES.graphite,
  MOBILE_THEMES.nordic,
  MOBILE_THEMES["tokyo-night"],
  MOBILE_THEMES.catppuccin,
  MOBILE_THEMES.rosepine,
];

const LEGACY_THEME_KEY = "trackr.mobile.theme.v2";
const LEGACY_THEME_V1 = "trackr.mobile.theme.v1";

function prefsFile(): File {
  const dir = new Directory(Paths.document, "trackr-meta");
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return new File(dir, "ui_prefs_v1.json");
}

function resolveThemeId(raw: string | null | undefined): MobileThemeId {
  if (!raw) return "system";
  if (raw === "system") return "system";
  if (raw in MOBILE_THEMES) return raw as ConcreteMobileThemeId;
  if (raw.endsWith("-light")) return "light";
  if (raw === "nord") return "nordic";
  if (raw === "rose-pine") return "rosepine";
  if (raw === "notion") return "dark";
  return "system";
}

export function resolveEffectiveTheme(
  themeId: MobileThemeId,
  colorScheme: "light" | "dark" | null | undefined,
): ThemePalette {
  if (themeId === "system") {
    return colorScheme === "light" ? MOBILE_THEMES.light : MOBILE_THEMES.dark;
  }
  return MOBILE_THEMES[themeId] ?? MOBILE_THEMES.dark;
}

function resolveUiScale(raw: string | null | undefined): MobileUiScale {
  if (raw === "compact" || raw === "spacious") return raw;
  return "comfortable";
}

function resolveEditorFont(raw: string | null | undefined): MobileEditorFont {
  if (raw === "serif" || raw === "mono") return raw;
  return "sans";
}

function resolveLineHeight(raw: string | null | undefined): MobileLineHeight {
  if (raw === "compact" || raw === "relaxed") return raw;
  return "normal";
}

function resolveSidebarSort(raw: string | null | undefined): MobileSidebarSort {
  if (raw === "alpha" || raw === "recent") return raw;
  return "manual";
}

interface ThemeCtxValue {
  theme: ThemePalette;
  themeId: MobileThemeId;
  setThemeId: (id: MobileThemeId) => void;
  uiScale: MobileUiScale;
  scaleFactor: number;
  setUiScale: (scale: MobileUiScale) => void;
  editorFont: MobileEditorFont;
  setEditorFont: (font: MobileEditorFont) => void;
  editorLineHeight: MobileLineHeight;
  lineHeightMult: number;
  setEditorLineHeight: (lh: MobileLineHeight) => void;
  sidebarSort: MobileSidebarSort;
  setSidebarSort: (sort: MobileSidebarSort) => void;
  dailyNotesEnabled: boolean;
  setDailyNotesEnabled: (enabled: boolean) => void;
}

const ThemeCtx = createContext<ThemeCtxValue>({
  theme: MOBILE_THEMES.dark,
  themeId: "dark",
  setThemeId: () => {},
  uiScale: "comfortable",
  scaleFactor: 1.0,
  setUiScale: () => {},
  editorFont: "sans",
  setEditorFont: () => {},
  editorLineHeight: "normal",
  lineHeightMult: 1.6,
  setEditorLineHeight: () => {},
  sidebarSort: "manual",
  setSidebarSort: () => {},
  dailyNotesEnabled: true,
  setDailyNotesEnabled: () => {},
});

interface InitialUiPrefs {
  themeId: MobileThemeId;
  uiScale: MobileUiScale;
  editorFont: MobileEditorFont;
  editorLineHeight: MobileLineHeight;
  sidebarSort: MobileSidebarSort;
  dailyNotesEnabled: boolean;
  found: boolean;
}

function readInitialUiPrefsSync(): InitialUiPrefs {
  try {
    const f = prefsFile();
    if (f.exists && typeof f.textSync === "function") {
      const parsed = JSON.parse(f.textSync()) as {
        themeId?: string;
        uiScale?: string;
        editorFont?: string;
        editorLineHeight?: string;
        sidebarSort?: string;
        dailyNotesEnabled?: boolean;
      };
      return {
        themeId: resolveThemeId(parsed?.themeId),
        uiScale: resolveUiScale(parsed?.uiScale),
        editorFont: resolveEditorFont(parsed?.editorFont),
        editorLineHeight: resolveLineHeight(parsed?.editorLineHeight),
        sidebarSort: resolveSidebarSort(parsed?.sidebarSort),
        dailyNotesEnabled: parsed?.dailyNotesEnabled !== false,
        found: true,
      };
    }
  } catch {
    // fall through to defaults / async legacy fallback
  }
  return {
    themeId: "system",
    uiScale: "comfortable",
    editorFont: "sans",
    editorLineHeight: "normal",
    sidebarSort: "manual",
    dailyNotesEnabled: true,
    found: false,
  };
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const systemColorScheme = typeof RN.useColorScheme === "function" ? RN.useColorScheme() : null;
  const initialPrefs = React.useRef(readInitialUiPrefsSync()).current;
  const [themeId, setThemeIdState] = useState<MobileThemeId>(initialPrefs.themeId);
  const [uiScale, setUiScaleState] = useState<MobileUiScale>(initialPrefs.uiScale);
  const [editorFont, setEditorFontState] = useState<MobileEditorFont>(initialPrefs.editorFont);
  const [editorLineHeight, setEditorLineHeightState] = useState<MobileLineHeight>(
    initialPrefs.editorLineHeight,
  );
  const [sidebarSort, setSidebarSortState] = useState<MobileSidebarSort>(initialPrefs.sidebarSort);
  const [dailyNotesEnabled, setDailyNotesEnabledState] = useState<boolean>(
    initialPrefs.dailyNotesEnabled,
  );

  useEffect(() => {
    if (initialPrefs.found) return;
    void (async () => {
      try {
        const f = prefsFile();
        if (f.exists) {
          const parsed = JSON.parse(await f.text()) as {
            themeId?: string;
            uiScale?: string;
            editorFont?: string;
            editorLineHeight?: string;
            sidebarSort?: string;
            dailyNotesEnabled?: boolean;
          };
          if (parsed?.themeId) setThemeIdState(resolveThemeId(parsed.themeId));
          if (parsed?.uiScale) setUiScaleState(resolveUiScale(parsed.uiScale));
          if (parsed?.editorFont) setEditorFontState(resolveEditorFont(parsed.editorFont));
          if (parsed?.editorLineHeight) {
            setEditorLineHeightState(resolveLineHeight(parsed.editorLineHeight));
          }
          if (parsed?.sidebarSort) setSidebarSortState(resolveSidebarSort(parsed.sidebarSort));
          if (typeof parsed?.dailyNotesEnabled === "boolean") {
            setDailyNotesEnabledState(parsed.dailyNotesEnabled);
          }
          return;
        }
        const savedV2 = await SecureStore.getItemAsync(LEGACY_THEME_KEY).catch(() => null);
        const savedLegacy = savedV2 ?? (await SecureStore.getItemAsync(LEGACY_THEME_V1).catch(() => null));
        if (savedLegacy) {
          const resolved = resolveThemeId(savedLegacy);
          setThemeIdState(resolved);
          try {
            f.write(
              JSON.stringify({
                themeId: resolved,
                uiScale: "comfortable",
                editorFont: "sans",
                editorLineHeight: "normal",
                sidebarSort: "manual",
                dailyNotesEnabled: true,
              }),
            );
          } catch {
            // ignore
          }
        }
      } catch {
        // ignore storage errors
      }
    })();
  }, [initialPrefs.found]);

  const persist = useCallback(
    (next: {
      themeId: MobileThemeId;
      uiScale: MobileUiScale;
      editorFont: MobileEditorFont;
      editorLineHeight: MobileLineHeight;
      sidebarSort: MobileSidebarSort;
      dailyNotesEnabled: boolean;
    }) => {
      try {
        prefsFile().write(JSON.stringify(next));
      } catch {
        // ignore
      }
    },
    [],
  );

  const setThemeId = useCallback(
    (id: MobileThemeId) => {
      setThemeIdState(id);
      persist({ themeId: id, uiScale, editorFont, editorLineHeight, sidebarSort, dailyNotesEnabled });
    },
    [persist, uiScale, editorFont, editorLineHeight, sidebarSort, dailyNotesEnabled],
  );

  const setUiScale = useCallback(
    (scale: MobileUiScale) => {
      setUiScaleState(scale);
      persist({ themeId, uiScale: scale, editorFont, editorLineHeight, sidebarSort, dailyNotesEnabled });
    },
    [persist, themeId, editorFont, editorLineHeight, sidebarSort, dailyNotesEnabled],
  );

  const setEditorFont = useCallback(
    (font: MobileEditorFont) => {
      setEditorFontState(font);
      persist({ themeId, uiScale, editorFont: font, editorLineHeight, sidebarSort, dailyNotesEnabled });
    },
    [persist, themeId, uiScale, editorLineHeight, sidebarSort, dailyNotesEnabled],
  );

  const setEditorLineHeight = useCallback(
    (lh: MobileLineHeight) => {
      setEditorLineHeightState(lh);
      persist({ themeId, uiScale, editorFont, editorLineHeight: lh, sidebarSort, dailyNotesEnabled });
    },
    [persist, themeId, uiScale, editorFont, sidebarSort, dailyNotesEnabled],
  );

  const setSidebarSort = useCallback(
    (sort: MobileSidebarSort) => {
      setSidebarSortState(sort);
      persist({ themeId, uiScale, editorFont, editorLineHeight, sidebarSort: sort, dailyNotesEnabled });
    },
    [persist, themeId, uiScale, editorFont, editorLineHeight, dailyNotesEnabled],
  );

  const setDailyNotesEnabled = useCallback(
    (enabled: boolean) => {
      setDailyNotesEnabledState(enabled);
      persist({ themeId, uiScale, editorFont, editorLineHeight, sidebarSort, dailyNotesEnabled: enabled });
    },
    [persist, themeId, uiScale, editorFont, editorLineHeight, sidebarSort],
  );

  const resolvedTheme = useMemo(
    () => resolveEffectiveTheme(themeId, systemColorScheme),
    [themeId, systemColorScheme],
  );

  const ctxValue = useMemo<ThemeCtxValue>(
    () => ({
      theme: resolvedTheme,
      themeId,
      setThemeId,
      uiScale,
      scaleFactor: UI_SCALE_FACTOR[uiScale],
      setUiScale,
      editorFont,
      setEditorFont,
      editorLineHeight,
      lineHeightMult: EDITOR_LINE_HEIGHT_MULT[editorLineHeight],
      setEditorLineHeight,
      sidebarSort,
      setSidebarSort,
      dailyNotesEnabled,
      setDailyNotesEnabled,
    }),
    [
      resolvedTheme,
      themeId,
      setThemeId,
      uiScale,
      setUiScale,
      editorFont,
      setEditorFont,
      editorLineHeight,
      setEditorLineHeight,
      sidebarSort,
      setSidebarSort,
      dailyNotesEnabled,
      setDailyNotesEnabled,
    ],
  );

  return React.createElement(ThemeCtx.Provider, { value: ctxValue }, children);
}

export function useTheme(): ThemeCtxValue {
  return useContext(ThemeCtx);
}

export type NamedStyles<T> = {
  [P in keyof T]: RN.ViewStyle | RN.TextStyle | RN.ImageStyle;
};

export function useThemedStyles<T extends NamedStyles<T>>(
  factory: (theme: ThemePalette) => T,
): Readonly<T> {
  const { theme } = useTheme();
  return useMemo(() => RN.StyleSheet.create(factory(theme)), [theme, factory]);
}
