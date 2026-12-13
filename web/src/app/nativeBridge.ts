// Zero-dependency runtime bridge for Trackr's native iOS/Android Capacitor wrapper.
// Safely no-ops in regular desktop/mobile browsers with zero bundle overhead.

interface CapacitorPluginMap {
  StatusBar?: {
    setStyle?: (opts: { style: "DARK" | "LIGHT" }) => Promise<void>;
    setBackgroundColor?: (opts: { color: string }) => Promise<void>;
  };
  Haptics?: {
    impact?: (opts: { style: "LIGHT" | "MEDIUM" | "HEAVY" }) => Promise<void>;
    selectionChanged?: () => Promise<void>;
  };
  Keyboard?: {
    addListener?: (
      eventName: "keyboardWillShow" | "keyboardWillHide",
      cb: (info?: { keyboardHeight?: number }) => void,
    ) => Promise<{ remove: () => Promise<void> }>;
  };
  App?: {
    addListener?: (
      eventName: "appUrlOpen" | "backButton",
      cb: (data?: { url?: string; canGoBack?: boolean }) => void,
    ) => Promise<{ remove: () => Promise<void> }>;
  };
}

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: CapacitorPluginMap;
}

function getCapacitor(): CapacitorGlobal | null {
  if (typeof window === "undefined") return null;
  const cap = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  return cap && typeof cap === "object" ? cap : null;
}

export function isNativeMobileApp(): boolean {
  const cap = getCapacitor();
  return Boolean(cap?.isNativePlatform?.());
}

export function syncNativeStatusBar(bgHex: string, isDark: boolean): void {
  const sb = getCapacitor()?.Plugins?.StatusBar;
  if (!sb) return;
  void sb.setStyle?.({ style: isDark ? "DARK" : "LIGHT" })?.catch(() => {});
  void sb.setBackgroundColor?.({ color: bgHex })?.catch(() => {});
}

export function triggerHaptic(kind: "light" | "medium" | "selection" = "light"): void {
  const h = getCapacitor()?.Plugins?.Haptics;
  if (h) {
    if (kind === "selection" && h.selectionChanged) {
      void h.selectionChanged().catch(() => {});
    } else if (h.impact) {
      void h.impact({ style: kind === "medium" ? "MEDIUM" : "LIGHT" }).catch(() => {});
    }
    return;
  }
  // Subtle fallback on Android web browsers when supported
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    try {
      navigator.vibrate(kind === "medium" ? 14 : 8);
    } catch {
      // ignore
    }
  }
}

export type NativeDeepLinkAction =
  | { kind: "daily" }
  | { kind: "search" }
  | { kind: "capture"; title: string; body: string }
  | null;

/** Parses `trackr://daily`, `trackr://search`, or `trackr://capture?title=...&url=...&body=...`. */
export function parseNativeDeepLink(rawUrl: string): NativeDeepLinkAction {
  const trimmed = rawUrl.trim();
  if (!trimmed.toLowerCase().startsWith("trackr://")) return null;
  const rest = trimmed.slice("trackr://".length);
  const qIdx = rest.indexOf("?");
  const route = (qIdx >= 0 ? rest.slice(0, qIdx) : rest).replace(/^\/+|\/+$/g, "").toLowerCase();
  if (route === "daily") return { kind: "daily" };
  if (route === "search") return { kind: "search" };
  if (route === "capture") {
    const params = new URLSearchParams(qIdx >= 0 ? rest.slice(qIdx + 1) : "");
    const title = (params.get("title") ?? "").trim();
    const url = (params.get("url") ?? "").trim();
    const text = (params.get("body") ?? params.get("text") ?? "").trim();
    const body = url ? (text ? `Source: ${url}\n\n${text}` : `Source: ${url}`) : text;
    return { kind: "capture", title, body };
  }
  return null;
}

export function initNativeBridge(opts: {
  onDeepLink: (action: Exclude<NativeDeepLinkAction, null>) => void;
  onHardwareBack: () => boolean;
}): () => void {
  const cap = getCapacitor();
  if (!cap?.isNativePlatform?.()) return () => {};
  document.documentElement.classList.add("trackr-native-mobile");

  const removers: Array<Promise<{ remove: () => Promise<void> }>> = [];
  const kb = cap.Plugins?.Keyboard;
  if (kb?.addListener) {
    removers.push(
      kb.addListener("keyboardWillShow", (info) => {
        const h = Math.max(0, Math.round(info?.keyboardHeight ?? 0));
        document.documentElement.style.setProperty("--kb-height", `${h}px`);
        document.documentElement.classList.add("mobile-keyboard-open");
      }),
    );
    removers.push(
      kb.addListener("keyboardWillHide", () => {
        document.documentElement.style.setProperty("--kb-height", "0px");
        document.documentElement.classList.remove("mobile-keyboard-open");
      }),
    );
  }

  const appPlugin = cap.Plugins?.App;
  if (appPlugin?.addListener) {
    removers.push(
      appPlugin.addListener("appUrlOpen", (data) => {
        const parsed = parseNativeDeepLink(data?.url ?? "");
        if (parsed) opts.onDeepLink(parsed);
      }),
    );
    removers.push(
      appPlugin.addListener("backButton", () => {
        opts.onHardwareBack();
      }),
    );
  }

  return () => {
    document.documentElement.classList.remove("trackr-native-mobile");
    for (const p of removers) {
      void p.then((h) => h.remove()).catch(() => {});
    }
  };
}
