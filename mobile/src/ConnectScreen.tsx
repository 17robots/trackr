import { CameraView, useCameraPermissions } from "expo-camera";
import * as Haptics from "expo-haptics";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { openSafeExternalUrl, trackrApi } from "./api";
import {
  extractVaultFromUrl,
  isCleartextHttpUrl,
  normalizeServerUrl,
  parseTrackrQr,
  pickReachableServerUrl,
  serverDisplayName,
} from "./hosts";
import {
  IconCheck,
  IconCheckSquare,
  IconChevronDown,
  IconChevronRight,
  IconDatabase,
  IconExternalLink,
  IconFileText,
  IconLock,
  IconQrCode,
  IconRefresh,
  IconServer,
  IconSquare,
  IconSun,
  IconTrash,
  IconX,
} from "./Icons";
import { MOBILE_THEME_LIST, MONO_FONT_FAMILY, useTheme } from "./theme";
import type { PublicAuthProvider, SavedServer, ServerMeta, ServerVault } from "./types";

interface ConnectScreenProps {
  servers: SavedServer[];
  activeServerId: string | null;
  connected: boolean;
  reauthServer?: SavedServer | null;
  onSelectServer: (server: SavedServer) => void;
  onServerSaved: (server: SavedServer) => void;
  onRemoveServer: (serverId: string) => void;
  onServerUrlUpdated: (serverId: string, url: string) => void;
  onStartLocalVault?: () => void;
  onClose?: () => void;
}

type ConnectStage = "url" | "auth" | "vault";
type AuthKind = "account" | "token" | "setup";
type AccountSubMode = "signin" | "register" | "forgot" | "reset";

export function ConnectScreen({
  servers,
  activeServerId,
  connected,
  reauthServer,
  onSelectServer,
  onServerSaved,
  onRemoveServer,
  onServerUrlUpdated,
  onStartLocalVault,
  onClose,
}: ConnectScreenProps) {
  const { theme, themeId, setThemeId } = useTheme();
  const insets = useSafeAreaInsets();
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const [permission, requestPermission] = useCameraPermissions();
  const [scanning, setScanning] = useState(false);
  const [scannedLock, setScannedLock] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [scanErrorMsg, setScanErrorMsg] = useState("");
  const [cameraDenied, setCameraDenied] = useState(false);

  const [stage, setStage] = useState<ConnectStage>("url");
  // MOB-SEC-06: No hardcoded personal Tailscale URL in initial state
  const [primaryUrl, setPrimaryUrl] = useState("");
  const [fallbackUrl, setFallbackUrl] = useState("");
  const [label, setLabel] = useState("");

  // Discovered server state during connect flow
  const [resolvedUrl, setResolvedUrl] = useState("");
  const [candidateUrls, setCandidateUrls] = useState<string[]>([]);
  const [probedMeta, setProbedMeta] = useState<ServerMeta | null>(null);
  const [authProviders, setAuthProviders] = useState<PublicAuthProvider[]>([]);
  const [showSsoPasswordFallback, setShowSsoPasswordFallback] = useState(false);
  const [authKind, setAuthKind] = useState<AuthKind>("account");
  const [accountMode, setAccountMode] = useState<AccountSubMode>("signin");
  const [preferredVault, setPreferredVault] = useState("");

  // Auth form fields
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [setupCode, setSetupCode] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const [authToken, setAuthToken] = useState("");
  const [signedInUser, setSignedInUser] = useState("");
  const [availableVaults, setAvailableVaults] = useState<ServerVault[]>([]);

  const [busy, setBusy] = useState(false);
  const [probingId, setProbingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState("");
  const [infoMsg, setInfoMsg] = useState("");
  const [demoOpen, setDemoOpen] = useState(false);
  const [demoTab, setDemoTab] = useState<"welcome" | "tasks" | "collection">("welcome");
  const [demoTasks, setDemoTasks] = useState([
    { id: "1", text: "Explore Trackr notes, backlinks, and collections", done: true },
    { id: "2", text: "Switch themes live from the palette below", done: false },
    { id: "3", text: "Run `trackr serve` or open Trackr Desktop to sync", done: false },
  ]);
  const [quickstartOpen, setQuickstartOpen] = useState(false);
  const [manualServerOpen, setManualServerOpen] = useState(Boolean(reauthServer) || servers.length > 0);
  const [advancedFieldsOpen, setAdvancedFieldsOpen] = useState(false);

  useEffect(() => {
    if (!reauthServer) return;
    const primary = reauthServer.activeUrl || reauthServer.urls[0] || "";
    setPrimaryUrl(primary);
    const extraFallback = (reauthServer.urls ?? []).find((u) => u !== reauthServer.activeUrl) ?? "";
    setFallbackUrl(extraFallback);
    setLabel(reauthServer.name || "");
    if (reauthServer.username) setUsername(reauthServer.username);
    if (reauthServer.activeVault) setPreferredVault(reauthServer.activeVault);
    // Auto-probe straight into the auth stage so re-authentication never strands the user on URL entry
    const urls = (reauthServer.urls ?? []).filter(Boolean);
    if (urls.length > 0) {
      void inspectAndAdvance(urls, "", reauthServer.activeVault || "", reauthServer.name || "");
    }
  }, [reauthServer?.id]);

  useEffect(() => {
    if (!scanning && !demoOpen && stage === "url") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (scanning) {
        setScanning(false);
        setScannedLock(false);
        setTorchOn(false);
        setScanErrorMsg("");
        return true;
      }
      if (demoOpen) {
        setDemoOpen(false);
        return true;
      }
      if (stage === "vault") {
        setStage("auth");
        return true;
      }
      if (stage === "auth") {
        clearSensitiveState();
        setStage("url");
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [scanning, demoOpen, stage]);

  const clearSensitiveState = () => {
    setPassword("");
    setAccessToken("");
    setAuthToken("");
    setSetupCode("");
    setResetToken("");
    setInviteCode("");
  };

  const handleClose = () => {
    clearSensitiveState();
    onClose?.();
  };

  const finalizeServer = (
    url: string,
    urls: string[],
    meta: ServerMeta,
    token: string,
    userName: string,
    vaults: ServerVault[],
    chosenVault: ServerVault | null,
  ) => {
    const isMultiVault = meta.mode === "vaults";
    const normUrl = normalizeServerUrl(url);
    const normUser = (userName || "").trim();
    const matchesAccount = (s: SavedServer): boolean => {
      if ((s.username ?? "").trim() !== normUser) return false;
      if (normalizeServerUrl(s.activeUrl) === normUrl) return true;
      return (s.urls ?? []).some((u) => normalizeServerUrl(u) === normUrl);
    };
    // Preserve existing serverId when re-authenticating into the same saved account
    // so queued offline mutations, favorites, recents, and workspace prefs are kept intact.
    const existingMatch =
      (reauthServer && matchesAccount(reauthServer) ? reauthServer : undefined) ??
      servers.find(matchesAccount);
    const id =
      existingMatch?.id ||
      `${normUrl.replace(/^https?:\/\//, "")}-${Date.now().toString(36)}`;
    const mergedUrls = Array.from(
      new Set(
        [url, ...urls, ...(existingMatch?.urls ?? [])].map(normalizeServerUrl).filter(Boolean),
      ),
    );
    const saved: SavedServer = {
      id,
      name: label.trim() || existingMatch?.name || serverDisplayName(url),
      activeUrl: url,
      urls: mergedUrls,
      mode: isMultiVault ? "vaults" : "single",
      activeVault: isMultiVault ? chosenVault?.name ?? vaults[0]?.name ?? "" : "",
      activeVaultTitle: isMultiVault
        ? chosenVault?.title ?? chosenVault?.name ?? vaults[0]?.title ?? "Vault"
        : meta.workspaces?.[0]?.name ?? serverDisplayName(url),
      vaults,
      token,
      username: userName,
      addedAt: existingMatch?.addedAt ?? Date.now(),
      ...(existingMatch?.allowCleartextFallback !== undefined
        ? { allowCleartextFallback: existingMatch.allowCleartextFallback }
        : {}),
    };
    clearSensitiveState();
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    onServerSaved(saved);
    onClose?.();
  };

  const inspectAndAdvance = async (
    urls: string[],
    initialToken = "",
    hintVault = "",
    hintName = "",
  ) => {
    setBusy(true);
    setErrorMsg("");
    setInfoMsg("Connecting to Trackr server...");
    try {
      const reachable = await pickReachableServerUrl(urls, initialToken || undefined);
      if (!reachable) {
        // Never retain an embedded QR token after a failed probe so it cannot leak to another server.
        setAccessToken("");
        setAuthToken("");
        setErrorMsg(
          "Could not reach server. Verify Tailscale or Wi-Fi and that Trackr is running.",
        );
        setInfoMsg("");
        return;
      }

      const { url, meta, latencyMs } = reachable;
      setResolvedUrl(url);
      setCandidateUrls(urls);
      setProbedMeta(meta);
      setShowSsoPasswordFallback(false);
      setAccountMode("signin");
      if (hintName && !label.trim()) setLabel(hintName);
      setPreferredVault(hintVault);
      setInfoMsg(`Reachable in ${latencyMs}ms`);

      // Discover enabled OIDC/SSO providers
      let providers: PublicAuthProvider[] = Array.isArray(meta.auth_providers)
        ? meta.auth_providers
        : [];
      if (providers.length === 0 && meta.accounts) {
        const pRes = await trackrApi.listAuthProviders(url).catch(() => ({ providers: [] }));
        if (Array.isArray(pRes.providers)) providers = pRes.providers;
      }
      setAuthProviders(providers);

      // Multi-vault server
      if (meta.mode === "vaults") {
        if (meta.setup_needed) {
          setAuthKind("setup");
          setStage("auth");
          return;
        }
        if (meta.accounts && !meta.user) {
          setAuthKind("account");
          setStage("auth");
          return;
        }
        const vaults = meta.vaults ?? [];
        const userName = meta.user?.username ?? "";
        setAuthToken(initialToken);
        setSignedInUser(userName);
        setAvailableVaults(vaults);

        if (vaults.length === 0) {
          setErrorMsg("Signed in, but this account has no accessible vaults on this server.");
          return;
        }
        const matched = hintVault ? vaults.find((v) => v.name === hintVault) : undefined;
        if (matched) {
          finalizeServer(url, urls, meta, initialToken, userName, vaults, matched);
          return;
        }
        if (vaults.length === 1) {
          finalizeServer(url, urls, meta, initialToken, userName, vaults, vaults[0]);
          return;
        }
        setStage("vault");
        return;
      }

      // Single-vault server: local loopback servers return auth === "local" and need no token.
      // Only prompt for a Bearer token when server explicitly requires token auth or returned a 401 probe.
      if (meta.authRequired || (meta.auth === "token" && !initialToken)) {
        if (meta.authRequired && initialToken) {
          setErrorMsg("Access token was rejected by the server. Enter a valid access token.");
        }
        setAuthKind("token");
        setStage("auth");
        return;
      }
      finalizeServer(url, urls, meta, initialToken, "", [], null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Connection failed");
      setInfoMsg("");
    } finally {
      setBusy(false);
    }
  };

  const handleProbeManual = async () => {
    const cleanPrimary = normalizeServerUrl(primaryUrl);
    if (!cleanPrimary) {
      setErrorMsg("Enter a Trackr server URL (HTTPS domain, Tailscale, or LAN IP).");
      return;
    }
    const urls = [cleanPrimary];
    const cleanFallback = normalizeServerUrl(fallbackUrl);
    if (cleanFallback) urls.push(cleanFallback);
    const hintVault = extractVaultFromUrl(primaryUrl);
    // Never forward a stale accessToken from an earlier QR/flow to a manually entered URL.
    setAccessToken("");
    await inspectAndAdvance(urls, "", hintVault);
  };

  const executeAuthSubmit = async () => {
    if (!resolvedUrl || !probedMeta) return;
    setBusy(true);
    setErrorMsg("");
    setInfoMsg("");
    try {
      let token = "";
      let userName = "";

      if (authKind === "token") {
        token = accessToken.trim();
        if (!token) {
          setErrorMsg("Paste a Trackr access token.");
          return;
        }
        const check = await trackrApi.fetchServerMeta(resolvedUrl, token);
        if (check.mode === "vaults") {
          const vaults = check.vaults ?? [];
          if (check.accounts && !check.user && vaults.length === 0) {
            setErrorMsg("Token was rejected by the server.");
            return;
          }
          userName = check.user?.username ?? "";
          setAuthToken(token);
          setSignedInUser(userName);
          setAvailableVaults(vaults);
          if (vaults.length === 0) {
            setErrorMsg("Signed in, but this account has no accessible vaults on this server.");
            return;
          }
          const matched = preferredVault
            ? vaults.find((v) => v.name === preferredVault)
            : undefined;
          if (matched) {
            finalizeServer(resolvedUrl, candidateUrls, check, token, userName, vaults, matched);
            return;
          }
          if (vaults.length === 1) {
            finalizeServer(resolvedUrl, candidateUrls, check, token, userName, vaults, vaults[0]);
            return;
          }
          setStage("vault");
          return;
        }
        finalizeServer(resolvedUrl, candidateUrls, check, token, "", [], null);
        return;
      }

      if (authKind === "setup") {
        if (!setupCode.trim() || !username.trim() || password.length < 8) {
          setErrorMsg("Enter setup code, username, and a password (8+ chars).");
          return;
        }
        const res = await trackrApi.setupFirstAdmin(resolvedUrl, setupCode, username, password);
        token = res.token;
        userName = res.user.username;
      } else if (accountMode === "forgot") {
        if (!username.trim()) {
          setErrorMsg("Enter your username to request a password reset.");
          return;
        }
        await trackrApi.forgotPassword(resolvedUrl, username);
        setInfoMsg("If an account with an email matches, a password reset link has been sent.");
        return;
      } else if (accountMode === "reset") {
        if (!resetToken.trim() || password.length < 8) {
          setErrorMsg("Enter your reset token and a new password (8+ chars).");
          return;
        }
        await trackrApi.resetPassword(resolvedUrl, resetToken, password);
        setResetToken("");
        setPassword("");
        setAccountMode("signin");
        setInfoMsg("Password updated! Sign in with your new password.");
        return;
      } else if (accountMode === "register") {
        if (!username.trim() || password.length < 8) {
          setErrorMsg("Enter a username and a password (8+ chars).");
          return;
        }
        if (probedMeta.registration !== "open" && !inviteCode.trim()) {
          setErrorMsg("An invite code is required to register on this server.");
          return;
        }
        const res = await trackrApi.registerAccount(resolvedUrl, username, password, inviteCode);
        token = res.token;
        userName = res.user?.username ?? username.trim();
      } else {
        if (!username.trim() || !password) {
          setErrorMsg("Enter your username and password.");
          return;
        }
        const res = await trackrApi.loginAccount(resolvedUrl, username, password);
        token = res.token;
        userName = res.user.username;
      }

      const freshMeta = await trackrApi.fetchServerMeta(resolvedUrl, token);
      const vaults = freshMeta.vaults ?? [];
      setProbedMeta(freshMeta);
      setAuthToken(token);
      setSignedInUser(userName);
      setAvailableVaults(vaults);

      if (vaults.length === 0) {
        setErrorMsg("Signed in, but no vaults were found for this account.");
        return;
      }
      const matched = preferredVault ? vaults.find((v) => v.name === preferredVault) : undefined;
      if (matched) {
        finalizeServer(resolvedUrl, candidateUrls, freshMeta, token, userName, vaults, matched);
        return;
      }
      if (vaults.length === 1) {
        finalizeServer(resolvedUrl, candidateUrls, freshMeta, token, userName, vaults, vaults[0]);
        return;
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setStage("vault");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setBusy(false);
    }
  };

  // MOB-SEC-05: Prompt confirmation before sending credentials over cleartext HTTP
  const handleSignIn = async () => {
    if (!resolvedUrl || !probedMeta) return;
    const sendsCredentials = authKind !== "account" || accountMode !== "forgot";
    if (isCleartextHttpUrl(resolvedUrl) && sendsCredentials) {
      Alert.alert(
        "Unencrypted HTTP Connection",
        `You are about to send credentials to ${resolvedUrl} over unencrypted HTTP. Only continue if this is a trusted private LAN or VPN.`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Continue over HTTP",
            style: "destructive",
            onPress: () => void executeAuthSubmit(),
          },
        ],
      );
      return;
    }
    await executeAuthSubmit();
  };

  const openScanner = async () => {
    setErrorMsg("");
    setCameraDenied(false);
    setScanErrorMsg("");
    if (!permission?.granted) {
      const res = await requestPermission();
      if (!res.granted) {
        setCameraDenied(true);
        setErrorMsg("Camera permission is needed to scan a QR code.");
        return;
      }
    }
    setScannedLock(false);
    setTorchOn(false);
    setScanning(true);
  };

  // MOB-SEC-05: Require explicit user confirmation on scanned QR payloads before connecting
  const handleBarcodeScanned = async ({ data }: { data: string }) => {
    if (scannedLock || busy) return;
    const parsed = parseTrackrQr(data);
    if (!parsed) {
      if (!scanErrorMsg) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        setScanErrorMsg("Not a Trackr server QR code — scan the QR shown in Trackr Settings.");
        setTimeout(() => setScanErrorMsg(""), 2200);
      }
      return;
    }
    setScannedLock(true);
    setScanning(false);
    setTorchOn(false);
    setScanErrorMsg("");
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);

    const summaryLines = [
      `Server: ${parsed.urls.join(", ")}`,
      parsed.vault ? `Vault: /v/${parsed.vault}` : null,
      parsed.token ? "Includes an embedded access token." : null,
      parsed.urls.some(isCleartextHttpUrl)
        ? "Warning: Includes an unencrypted http:// URL."
        : null,
    ].filter(Boolean);

    Alert.alert(
      "Connect to Scanned Server?",
      summaryLines.join("\n"),
      [
        {
          text: "Cancel",
          style: "cancel",
          onPress: () => setScannedLock(false),
        },
        {
          text: "Connect",
          onPress: () => {
            setPrimaryUrl(parsed.urls[0]);
            setFallbackUrl(parsed.urls[1] ?? "");
            setAccessToken(parsed.token ?? "");
            void inspectAndAdvance(
              parsed.urls,
              parsed.token ?? "",
              parsed.vault ?? "",
              parsed.name ?? "",
            );
          },
        },
      ],
    );
  };

  const handlePingServer = async (srv: SavedServer) => {
    setProbingId(srv.id);
    setErrorMsg("");
    try {
      const best = await pickReachableServerUrl(srv.urls, srv.token || undefined, {
        currentUrl: srv.activeUrl,
        allowHttpDowngrade: Boolean(srv.allowCleartextFallback),
      });
      if (!best) {
        setErrorMsg(`Could not reach ${srv.name} on Tailscale or LAN.`);
      } else {
        onServerUrlUpdated(srv.id, best.url);
        setInfoMsg(`${srv.name} reachable in ${best.latencyMs}ms`);
      }
    } finally {
      setProbingId(null);
    }
  };

  const canRegister =
    probedMeta?.registration === "open" || probedMeta?.registration === "invite";
  const passwordHiddenBySso =
    authKind === "account" &&
    accountMode === "signin" &&
    Boolean(probedMeta?.sso_only) &&
    authProviders.length > 0 &&
    !showSsoPasswordFallback;

  if (demoOpen) {
    const doneCount = demoTasks.filter((t) => t.done).length;
    return (
      <View style={[styles.wrap, { backgroundColor: theme.bg }]}>
        <View style={[styles.topHead, { borderBottomColor: theme.border }]}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <IconFileText size={18} color={theme.accent} />
            <Text style={[styles.topTitle, { color: theme.text }]}>Offline Demo Preview</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Exit Demo Preview and connect server"
            onPress={() => {
              void Haptics.selectionAsync();
              setDemoOpen(false);
            }}
            hitSlop={10}
          >
            <Text style={[styles.doneTxt, { color: theme.accent }]}>Connect Server</Text>
          </Pressable>
        </View>

        <View
          style={[
            styles.demoBanner,
            { backgroundColor: theme.accentBg, borderBottomColor: theme.accentBorder },
          ]}
        >
          <Text style={[styles.demoBannerTxt, { color: theme.text }]}>
            Local sandbox — changes here aren't synced. Tap "Connect Server" anytime.
          </Text>
        </View>

        <ScrollView contentContainerStyle={styles.scroll}>
          <View
            style={[
              styles.segmented,
              { backgroundColor: theme.bgCard, borderColor: theme.border },
            ]}
          >
            {(
              [
                { id: "welcome", label: "Welcome Note" },
                { id: "tasks", label: `Tasks (${doneCount}/${demoTasks.length})` },
                { id: "collection", label: "Projects" },
              ] as const
            ).map((t) => {
              const active = demoTab === t.id;
              return (
                <Pressable
                  key={t.id}
                  style={[
                    styles.segBtn,
                    active && { backgroundColor: theme.bgElevated },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setDemoTab(t.id);
                  }}
                >
                  <Text
                    style={{
                      fontSize: 12.5,
                      fontWeight: "600",
                      color: active ? theme.text : theme.textMuted,
                    }}
                  >
                    {t.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {demoTab === "welcome" && (
            <View
              style={[
                styles.card,
                { backgroundColor: theme.bgCard, borderColor: theme.border, padding: 16, gap: 10 },
              ]}
            >
              <Text style={{ fontSize: 20, fontWeight: "700", color: theme.text }}>
                Welcome to Trackr
              </Text>
              <Text style={{ fontSize: 14, lineHeight: 21, color: theme.textSoft }}>
                Trackr combines local-first Markdown notes, [[wikilinks]], typed collections,
                and offline-ready mobile sync — backed by a single `.trackr` SQLite file you own.
              </Text>
              <View
                style={{
                  borderRadius: 8,
                  padding: 12,
                  backgroundColor: theme.bgElevated,
                  borderWidth: 1,
                  borderColor: theme.border,
                  gap: 6,
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: "700", color: theme.accent }}>
                  HIGHLIGHTS
                </Text>
                <Text style={{ fontSize: 13, lineHeight: 19, color: theme.textSoft }}>
                  • Plain Markdown notes with checklists, callouts, and photo attachments{"\n"}
                  • 17 collection views: Table, Board, Calendar, Timeline, Tracker & Charts{"\n"}
                  • Offline queue so captures on the go sync automatically when reconnected
                </Text>
              </View>
            </View>
          )}

          {demoTab === "tasks" && (
            <View
              style={[
                styles.card,
                { backgroundColor: theme.bgCard, borderColor: theme.border, padding: 14, gap: 8 },
              ]}
            >
              <Text style={{ fontSize: 16, fontWeight: "700", color: theme.text }}>
                Getting Started Checklist
              </Text>
              {demoTasks.map((task) => (
                <Pressable
                  key={task.id}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: task.done }}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                    paddingVertical: 10,
                    paddingHorizontal: 10,
                    borderRadius: 8,
                    backgroundColor: theme.bgElevated,
                  }}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setDemoTasks((prev) =>
                      prev.map((x) => (x.id === task.id ? { ...x, done: !x.done } : x)),
                    );
                  }}
                >
                  {task.done ? (
                    <IconCheckSquare size={18} color={theme.ok} />
                  ) : (
                    <IconSquare size={18} color={theme.textMuted} />
                  )}
                  <Text
                    style={{
                      flex: 1,
                      fontSize: 14,
                      color: task.done ? theme.textMuted : theme.text,
                      textDecorationLine: task.done ? "line-through" : "none",
                    }}
                  >
                    {task.text}
                  </Text>
                </Pressable>
              ))}
            </View>
          )}

          {demoTab === "collection" && (
            <View
              style={[
                styles.card,
                { backgroundColor: theme.bgCard, borderColor: theme.border, padding: 14, gap: 10 },
              ]}
            >
              <Text style={{ fontSize: 16, fontWeight: "700", color: theme.text }}>
                Sample Collection · Projects
              </Text>
              {[
                { name: "Home Knowledge Base", status: "Active", tag: "Personal", tone: theme.ok },
                { name: "Q3 Product Launch", status: "In Progress", tag: "Work", tone: theme.accent },
                { name: "Reading & Research Log", status: "Ongoing", tag: "Notes", tone: theme.warn },
              ].map((row) => (
                <View
                  key={row.name}
                  style={{
                    padding: 12,
                    borderRadius: 8,
                    backgroundColor: theme.bgElevated,
                    borderWidth: 1,
                    borderColor: theme.border,
                    gap: 4,
                  }}
                >
                  <Text style={{ fontSize: 14.5, fontWeight: "600", color: theme.text }}>
                    {row.name}
                  </Text>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <Text style={{ fontSize: 12, fontWeight: "600", color: row.tone }}>
                      ● {row.status}
                    </Text>
                    <Text style={{ fontSize: 12, color: theme.textMuted }}>#{row.tag}</Text>
                  </View>
                </View>
              ))}
            </View>
          )}

          {/* Live Theme Switcher inside Demo Mode (matches Demo Task #2) */}
          <View style={styles.section}>
            <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>LIVE THEME PALETTE</Text>
            <View style={styles.themeGrid}>
              {MOBILE_THEME_LIST.map((t) => {
                const selected = t.id === themeId;
                return (
                  <Pressable
                    key={t.id}
                    accessibilityRole="button"
                    accessibilityLabel={`Preview ${t.name} theme`}
                    style={[
                      styles.themeTile,
                      {
                        backgroundColor: t.bgCard,
                        borderColor: selected ? theme.accent : theme.border,
                      },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setThemeId(t.id);
                    }}
                  >
                    <View style={styles.swatchRow}>
                      <View style={[styles.swatch, { backgroundColor: t.bg }]} />
                      <View style={[styles.swatch, { backgroundColor: t.accent }]} />
                      <View style={[styles.swatch, { backgroundColor: t.ok }]} />
                    </View>
                    <Text style={[styles.themeName, { color: t.text }]} numberOfLines={1}>
                      {t.name}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {onStartLocalVault && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Start a full local vault on this device"
              style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
              onPress={() => {
                void Haptics.selectionAsync();
                setDemoOpen(false);
                onStartLocalVault();
              }}
            >
              <Text style={[styles.primaryTxt, { color: theme.accentText }]}>
                Start Local Vault (No Server Needed)
              </Text>
            </Pressable>
          )}

          <Pressable
            style={[
              onStartLocalVault ? styles.outlineBtn : styles.primaryBtn,
              onStartLocalVault
                ? { borderColor: theme.borderStrong }
                : { backgroundColor: theme.accent },
            ]}
            onPress={() => {
              void Haptics.selectionAsync();
              setDemoOpen(false);
            }}
          >
            <Text
              style={[
                onStartLocalVault ? styles.outlineTxt : styles.primaryTxt,
                { color: onStartLocalVault ? theme.text : theme.accentText },
              ]}
            >
              Ready? Connect to Your Trackr Server
            </Text>
          </Pressable>
        </ScrollView>
      </View>
    );
  }

  if (scanning) {
    const boxSize = Math.max(150, Math.min(240, Math.round(Math.min(winWidth, winHeight) * 0.48)));
    return (
      <View style={styles.scannerWrap}>
        <CameraView
          style={StyleSheet.absoluteFill}
          enableTorch={torchOn}
          barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
          onBarcodeScanned={(ev) => void handleBarcodeScanned(ev)}
        />
        <View
          style={[
            styles.scannerOverlay,
            {
              paddingTop: Math.max(24, insets.top + 16),
              paddingBottom: Math.max(24, insets.bottom + 16),
              paddingLeft: Math.max(16, insets.left),
              paddingRight: Math.max(16, insets.right),
            },
          ]}
        >
          <Text style={styles.scannerTitle}>Scan Trackr Server QR</Text>
          <View style={[styles.scannerBox, { width: boxSize, height: boxSize }]} />
          {scanErrorMsg ? (
            <View
              style={{
                paddingHorizontal: 14,
                paddingVertical: 8,
                borderRadius: 10,
                backgroundColor: "rgba(220, 38, 38, 0.88)",
              }}
            >
              <Text style={{ color: "#fff", fontSize: 12.5, fontWeight: "600", textAlign: "center" }}>
                {scanErrorMsg}
              </Text>
            </View>
          ) : null}
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={torchOn ? "Turn off flashlight" : "Turn on flashlight"}
              style={[
                styles.scannerCancel,
                torchOn && { backgroundColor: "rgba(250, 204, 21, 0.3)" },
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                setTorchOn((v) => !v);
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <IconSun size={15} color="#fff" />
                <Text style={styles.scannerCancelTxt}>{torchOn ? "Torch On" : "Torch"}</Text>
              </View>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel QR scan"
              style={styles.scannerCancel}
              onPress={() => {
                setScanning(false);
                setScannedLock(false);
                setTorchOn(false);
                setScanErrorMsg("");
              }}
            >
              <Text style={styles.scannerCancelTxt}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={[styles.wrap, { backgroundColor: onClose ? "transparent" : theme.bg }]}
      behavior={Platform.OS === "ios" && !onClose ? "padding" : undefined}
    >
      <View style={[styles.topHead, { borderBottomColor: theme.border }]}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <IconServer size={18} color={theme.accent} />
          <Text style={[styles.topTitle, { color: theme.text }]}>Connect to Trackr</Text>
        </View>
        {onClose ? (
          <Pressable onPress={handleClose} hitSlop={10}>
            <Text style={[styles.doneTxt, { color: theme.accent }]}>Done</Text>
          </Pressable>
        ) : null}
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          {
            paddingLeft: Math.max(14, insets.left),
            paddingRight: Math.max(14, insets.right),
            maxWidth: winWidth >= 768 ? 560 : undefined,
            width: "100%",
            alignSelf: winWidth >= 768 ? "center" : undefined,
          },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        {/* Saved Servers (hidden while re-authenticating an expired server so tapping it can't abort re-auth) */}
        {servers.length > 0 && !reauthServer && (
          <View style={styles.section}>
            <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>SAVED SERVERS</Text>
            <View
              style={[
                styles.card,
                { backgroundColor: theme.bgCard, borderColor: theme.border },
              ]}
            >
              {servers.map((srv, idx) => {
                const active = srv.id === activeServerId;
                return (
                  <Pressable
                    key={srv.id}
                    style={[
                      styles.hostRow,
                      idx < servers.length - 1 && {
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: theme.border,
                      },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      onSelectServer(srv);
                      onClose?.();
                    }}
                  >
                    <View
                      style={[
                        styles.dot,
                        { backgroundColor: active && connected ? theme.ok : theme.textDim },
                      ]}
                    />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[styles.hostName, { color: theme.text }]} numberOfLines={1}>
                        {srv.name}
                        {srv.activeVaultTitle ? ` / ${srv.activeVaultTitle}` : ""}
                      </Text>
                      <Text style={[styles.hostUrl, { color: theme.textMuted }]} numberOfLines={1}>
                        {srv.activeUrl}
                      </Text>
                    </View>
                    <Pressable
                      style={[styles.smallBtn, { borderColor: theme.border }]}
                      onPress={() => void handlePingServer(srv)}
                    >
                      {probingId === srv.id ? (
                        <ActivityIndicator size="small" color={theme.textSoft} />
                      ) : (
                        <IconRefresh size={13} color={theme.textSoft} />
                      )}
                    </Pressable>
                    <Pressable
                      style={[styles.smallBtn, { borderColor: theme.border }]}
                      onPress={() => {
                        Alert.alert(
                          "Remove Server",
                          `Remove "${srv.name}"? This signs out of this server and deletes its offline cache and any unsynced local edits.`,
                          [
                            { text: "Cancel", style: "cancel" },
                            {
                              text: "Remove",
                              style: "destructive",
                              onPress: () => onRemoveServer(srv.id),
                            },
                          ],
                        );
                      }}
                    >
                      <IconTrash size={13} color={theme.err} />
                    </Pressable>
                  </Pressable>
                );
              })}
            </View>
          </View>
        )}

        {/* Connect Form */}
        <View style={styles.section}>
          <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>
            {stage === "url"
              ? !reauthServer && onStartLocalVault
                ? "GET STARTED"
                : "ADD TRACKR SERVER"
              : stage === "auth"
                ? authKind === "token"
                  ? "CONNECT WITH TOKEN"
                  : authKind === "setup"
                    ? "SERVER SETUP"
                    : accountMode === "register"
                      ? "CREATE ACCOUNT"
                      : accountMode === "forgot"
                        ? "FORGOT PASSWORD"
                        : accountMode === "reset"
                          ? "RESET PASSWORD"
                          : "SIGN IN"
                : "CHOOSE VAULT"}
          </Text>

          {stage === "url" && !reauthServer && onStartLocalVault && (
            <View style={{ gap: 10 }}>
              {/* Card 1: Start Locally (Offline) */}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Start Locally (Offline)"
                style={({ pressed }) => [
                  styles.choiceCard,
                  {
                    backgroundColor: theme.accentBg,
                    borderColor: theme.accentBorder,
                    opacity: pressed ? 0.84 : 1,
                  },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onStartLocalVault();
                }}
              >
                <View style={styles.choiceCardHead}>
                  <View
                    style={[
                      styles.choiceIconBadge,
                      { backgroundColor: theme.accent },
                    ]}
                  >
                    <IconDatabase size={18} color={theme.accentText} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[styles.choiceTitle, { color: theme.text }]}>
                      Start Locally (Offline)
                    </Text>
                    <Text style={[styles.choiceSub, { color: theme.textSoft }]}>
                      Private vault on this device — no server needed. Connect a server anytime later.
                    </Text>
                  </View>
                  <IconChevronRight size={16} color={theme.accent} />
                </View>
              </Pressable>

              {/* Card 2: Connect Server / Scan QR */}
              <View
                style={[
                  styles.choiceCard,
                  {
                    backgroundColor: theme.bgCard,
                    borderColor: theme.border,
                    gap: 11,
                  },
                ]}
              >
                <View style={styles.choiceCardHead}>
                  <View
                    style={[
                      styles.choiceIconBadge,
                      { backgroundColor: theme.bgElevated, borderWidth: 1, borderColor: theme.border },
                    ]}
                  >
                    <IconServer size={18} color={theme.text} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[styles.choiceTitle, { color: theme.text }]}>
                      Connect Server / Scan QR
                    </Text>
                    <Text style={[styles.choiceSub, { color: theme.textMuted }]}>
                      Sync with your self-hosted Trackr server over HTTPS, Tailscale, or Wi-Fi.
                    </Text>
                  </View>
                </View>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Scan QR Code to connect server"
                  style={[styles.primaryBtn, { backgroundColor: theme.accent, flexDirection: "row", gap: 8 }]}
                  onPress={() => void openScanner()}
                  disabled={busy}
                >
                  <IconQrCode size={16} color={theme.accentText} />
                  <Text style={[styles.primaryTxt, { color: theme.accentText }]}>Scan QR Code</Text>
                </Pressable>

                {cameraDenied && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Open device settings to enable camera"
                    style={[styles.outlineBtn, { borderColor: theme.warn }]}
                    onPress={() => void Linking.openSettings()}
                  >
                    <IconExternalLink size={14} color={theme.warn} />
                    <Text style={[styles.outlineTxt, { color: theme.warn }]}>
                      Open Settings for Camera
                    </Text>
                  </Pressable>
                )}

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Toggle Advanced / Manual Server fields"
                  style={styles.disclosureRow}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setManualServerOpen((v) => !v);
                  }}
                >
                  <Text style={[styles.disclosureTxt, { color: theme.textSoft }]}>
                    Advanced / Manual Server
                  </Text>
                  {manualServerOpen ? (
                    <IconChevronDown size={15} color={theme.textMuted} />
                  ) : (
                    <IconChevronRight size={15} color={theme.textMuted} />
                  )}
                </Pressable>

                {manualServerOpen && (
                  <View style={{ gap: 11, paddingTop: 2 }}>
                    <View style={{ gap: 6 }}>
                      <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Server URL</Text>
                      <TextInput
                        style={[
                          styles.input,
                          {
                            backgroundColor: theme.bgInput,
                            borderColor: theme.border,
                            color: theme.text,
                          },
                        ]}
                        placeholder="https://trackr.example.com"
                        placeholderTextColor={theme.textDim}
                        value={primaryUrl}
                        onChangeText={(text) => {
                          setPrimaryUrl(text);
                          setAccessToken("");
                        }}
                        autoCapitalize="none"
                        autoCorrect={false}
                        keyboardType="url"
                        keyboardAppearance={theme.mode}
                      />
                    </View>

                    <View style={{ gap: 6 }}>
                      <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                        LAN Fallback URL (optional)
                      </Text>
                      <TextInput
                        style={[
                          styles.input,
                          {
                            backgroundColor: theme.bgInput,
                            borderColor: theme.border,
                            color: theme.text,
                          },
                        ]}
                        placeholder="http://192.168.1.10:7331"
                        placeholderTextColor={theme.textDim}
                        value={fallbackUrl}
                        onChangeText={setFallbackUrl}
                        autoCapitalize="none"
                        autoCorrect={false}
                        keyboardType="url"
                        keyboardAppearance={theme.mode}
                      />
                    </View>

                    <View style={{ gap: 6 }}>
                      <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                        Label (optional)
                      </Text>
                      <TextInput
                        style={[
                          styles.input,
                          {
                            backgroundColor: theme.bgInput,
                            borderColor: theme.border,
                            color: theme.text,
                          },
                        ]}
                        placeholder="Home Server"
                        placeholderTextColor={theme.textDim}
                        value={label}
                        onChangeText={setLabel}
                        keyboardAppearance={theme.mode}
                      />
                    </View>

                    <Pressable
                      style={[styles.outlineBtn, { borderColor: theme.accentBorder, backgroundColor: theme.accentBg }]}
                      onPress={() => void handleProbeManual()}
                      disabled={busy}
                    >
                      {busy ? (
                        <ActivityIndicator size="small" color={theme.accent} />
                      ) : (
                        <Text style={[styles.outlineTxt, { color: theme.accent }]}>Continue</Text>
                      )}
                    </Pressable>
                  </View>
                )}

                {errorMsg ? (
                  <Text style={[styles.errTxt, { color: theme.err }]}>{errorMsg}</Text>
                ) : null}
                {infoMsg ? (
                  <Text style={[styles.infoTxt, { color: theme.ok }]}>{infoMsg}</Text>
                ) : null}
              </View>

              {!onClose && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Quick Interactive Tour"
                  style={[
                    styles.outlineBtn,
                    { borderColor: theme.border, backgroundColor: theme.bgCard },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setDemoOpen(true);
                  }}
                >
                  <IconFileText size={15} color={theme.textSoft} />
                  <Text style={[styles.outlineTxt, { color: theme.textSoft }]}>
                    Quick Interactive Tour
                  </Text>
                </Pressable>
              )}
            </View>
          )}

          {(stage !== "url" || Boolean(reauthServer) || !onStartLocalVault) && (
          <View
            style={[
              styles.card,
              {
                backgroundColor: theme.bgCard,
                borderColor: theme.border,
                padding: 14,
                gap: 11,
              },
            ]}
          >
            {stage === "url" && (
              <>
                <Text style={[styles.helperTxt, { color: theme.textSoft }]}>
                  Connect to your self-hosted Trackr server over HTTPS, Tailscale, or local Wi-Fi.
                </Text>

                <View style={{ gap: 6 }}>
                  <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Server URL</Text>
                  <TextInput
                    style={[
                      styles.input,
                      {
                        backgroundColor: theme.bgInput,
                        borderColor: theme.border,
                        color: theme.text,
                      },
                    ]}
                    placeholder="https://trackr.example.com"
                    placeholderTextColor={theme.textDim}
                    value={primaryUrl}
                    onChangeText={(text) => {
                      setPrimaryUrl(text);
                      setAccessToken("");
                    }}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="url"
                    keyboardAppearance={theme.mode}
                  />
                </View>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Toggle Advanced / Manual Server options"
                  style={styles.disclosureRow}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setAdvancedFieldsOpen((v) => !v);
                  }}
                >
                  <Text style={[styles.disclosureTxt, { color: theme.textSoft }]}>
                    Advanced / Manual Server
                  </Text>
                  {advancedFieldsOpen ? (
                    <IconChevronDown size={15} color={theme.textMuted} />
                  ) : (
                    <IconChevronRight size={15} color={theme.textMuted} />
                  )}
                </Pressable>

                {advancedFieldsOpen && (
                  <>
                    <View style={{ gap: 6 }}>
                      <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                        LAN Fallback URL (optional)
                      </Text>
                      <TextInput
                        style={[
                          styles.input,
                          {
                            backgroundColor: theme.bgInput,
                            borderColor: theme.border,
                            color: theme.text,
                          },
                        ]}
                        placeholder="http://192.168.1.10:7331"
                        placeholderTextColor={theme.textDim}
                        value={fallbackUrl}
                        onChangeText={setFallbackUrl}
                        autoCapitalize="none"
                        autoCorrect={false}
                        keyboardType="url"
                        keyboardAppearance={theme.mode}
                      />
                    </View>

                    <View style={{ gap: 6 }}>
                      <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                        Label (optional)
                      </Text>
                      <TextInput
                        style={[
                          styles.input,
                          {
                            backgroundColor: theme.bgInput,
                            borderColor: theme.border,
                            color: theme.text,
                          },
                        ]}
                        placeholder="Home Server"
                        placeholderTextColor={theme.textDim}
                        value={label}
                        onChangeText={setLabel}
                        keyboardAppearance={theme.mode}
                      />
                    </View>
                  </>
                )}

                <Pressable
                  style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
                  onPress={() => void handleProbeManual()}
                  disabled={busy}
                >
                  {busy ? (
                    <ActivityIndicator size="small" color={theme.accentText} />
                  ) : (
                    <Text style={[styles.primaryTxt, { color: theme.accentText }]}>Continue</Text>
                  )}
                </Pressable>

                <Pressable
                  style={[styles.outlineBtn, { borderColor: theme.borderStrong }]}
                  onPress={() => void openScanner()}
                  disabled={busy}
                >
                  <IconQrCode size={15} color={theme.text} />
                  <Text style={[styles.outlineTxt, { color: theme.text }]}>Scan QR Code</Text>
                </Pressable>

                {cameraDenied && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Open device settings to enable camera"
                    style={[styles.outlineBtn, { borderColor: theme.warn }]}
                    onPress={() => void Linking.openSettings()}
                  >
                    <IconExternalLink size={14} color={theme.warn} />
                    <Text style={[styles.outlineTxt, { color: theme.warn }]}>
                      Open Settings for Camera
                    </Text>
                  </Pressable>
                )}

                {!onClose && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Quick Interactive Tour"
                    style={[
                      styles.outlineBtn,
                      { borderColor: theme.border },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setDemoOpen(true);
                    }}
                  >
                    <IconFileText size={15} color={theme.textSoft} />
                    <Text style={[styles.outlineTxt, { color: theme.textSoft }]}>
                      Quick Interactive Tour
                    </Text>
                  </Pressable>
                )}
              </>
            )}

            {stage === "auth" && (
              <>
                <View style={styles.stageHeader}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
                    <IconLock size={15} color={theme.accent} />
                    <Text style={[styles.stageUrl, { color: theme.text }]} numberOfLines={1}>
                      {resolvedUrl}
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => {
                      clearSensitiveState();
                      setStage("url");
                    }}
                    hitSlop={8}
                  >
                    <IconX size={16} color={theme.textMuted} />
                  </Pressable>
                </View>

                {isCleartextHttpUrl(resolvedUrl) && (
                  <View
                    style={{
                      padding: 9,
                      borderRadius: 8,
                      backgroundColor: theme.warnBg,
                      borderWidth: 1,
                      borderColor: theme.warn,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: theme.warn, lineHeight: 17 }}>
                      Unencrypted HTTP connection — use HTTPS or Tailscale outside a private LAN.
                    </Text>
                  </View>
                )}

                {/* Mode switcher: Account vs Token (multi-vault / account servers only) */}
                {authKind !== "setup" && (probedMeta?.mode === "vaults" || probedMeta?.accounts) && (
                  <View
                    style={[
                      styles.segmented,
                      { backgroundColor: theme.bgElevated, borderColor: theme.border },
                    ]}
                  >
                    <Pressable
                      style={[
                        styles.segBtn,
                        authKind === "account" && { backgroundColor: theme.bgCard },
                      ]}
                      onPress={() => {
                        setErrorMsg("");
                        setInfoMsg("");
                        setAuthKind("account");
                      }}
                    >
                      <Text
                        style={[
                          styles.segTxt,
                          { color: authKind === "account" ? theme.text : theme.textMuted },
                        ]}
                      >
                        Account
                      </Text>
                    </Pressable>
                    <Pressable
                      style={[
                        styles.segBtn,
                        authKind === "token" && { backgroundColor: theme.bgCard },
                      ]}
                      onPress={() => {
                        setErrorMsg("");
                        setInfoMsg("");
                        setAccountMode("signin");
                        setAuthKind("token");
                      }}
                    >
                      <Text
                        style={[
                          styles.segTxt,
                          { color: authKind === "token" ? theme.text : theme.textMuted },
                        ]}
                      >
                        Bearer / API Token
                      </Text>
                    </Pressable>
                  </View>
                )}

                {/* Sign In vs Create Account tabs when registration is enabled */}
                {authKind === "account" &&
                  canRegister &&
                  (accountMode === "signin" || accountMode === "register") && (
                    <View
                      style={[
                        styles.segmented,
                        { backgroundColor: theme.bgElevated, borderColor: theme.border },
                      ]}
                    >
                      <Pressable
                        style={[
                          styles.segBtn,
                          accountMode === "signin" && { backgroundColor: theme.bgCard },
                        ]}
                        onPress={() => {
                          setErrorMsg("");
                          setAccountMode("signin");
                        }}
                      >
                        <Text
                          style={[
                            styles.segTxt,
                            { color: accountMode === "signin" ? theme.text : theme.textMuted },
                          ]}
                        >
                          Sign In
                        </Text>
                      </Pressable>
                      <Pressable
                        style={[
                          styles.segBtn,
                          accountMode === "register" && { backgroundColor: theme.bgCard },
                        ]}
                        onPress={() => {
                          setErrorMsg("");
                          setAccountMode("register");
                        }}
                      >
                        <Text
                          style={[
                            styles.segTxt,
                            { color: accountMode === "register" ? theme.text : theme.textMuted },
                          ]}
                        >
                          Create Account
                        </Text>
                      </Pressable>
                    </View>
                  )}

                {/* OIDC / SSO Providers */}
                {authKind === "account" &&
                  accountMode === "signin" &&
                  authProviders.length > 0 && (
                    <View style={{ gap: 8 }}>
                      {authProviders.map((prov) => (
                        <Pressable
                          key={prov.id}
                          style={[
                            styles.outlineBtn,
                            { borderColor: theme.accentBorder, backgroundColor: theme.accentBg },
                          ]}
                          onPress={() => {
                            const url = trackrApi.oidcStartUrl(resolvedUrl, prov.id);
                            void openSafeExternalUrl(url).then((ok) => {
                              if (ok) {
                                setInfoMsg(
                                  "Sign in with SSO in your browser, then copy an API key from Server Accounts or scan the mobile QR code to connect.",
                                );
                              } else {
                                setErrorMsg("Unable to open SSO login URL.");
                              }
                            });
                          }}
                        >
                          <IconExternalLink size={14} color={theme.accent} />
                          <Text style={[styles.outlineTxt, { color: theme.accent }]}>
                            Continue with {prov.label || prov.name || prov.id}
                          </Text>
                        </Pressable>
                      ))}
                      {probedMeta?.sso_only && !showSsoPasswordFallback && (
                        <Pressable onPress={() => setShowSsoPasswordFallback(true)}>
                          <Text
                            style={{
                              fontSize: 12,
                              color: theme.textMuted,
                              textAlign: "center",
                              paddingVertical: 4,
                            }}
                          >
                            Admin or local password sign-in
                          </Text>
                        </Pressable>
                      )}
                    </View>
                  )}

                {authKind === "setup" && (
                  <TextInput
                    style={[
                      styles.input,
                      {
                        backgroundColor: theme.bgInput,
                        borderColor: theme.border,
                        color: theme.text,
                      },
                    ]}
                    placeholder="Setup code from server terminal"
                    placeholderTextColor={theme.textDim}
                    value={setupCode}
                    onChangeText={setSetupCode}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardAppearance={theme.mode}
                  />
                )}

                {authKind === "token" ? (
                  <TextInput
                    style={[
                      styles.input,
                      {
                        backgroundColor: theme.bgInput,
                        borderColor: theme.border,
                        color: theme.text,
                      },
                    ]}
                    placeholder="trk_... or trs_..."
                    placeholderTextColor={theme.textDim}
                    value={accessToken}
                    onChangeText={setAccessToken}
                    autoCapitalize="none"
                    autoCorrect={false}
                    secureTextEntry
                    keyboardAppearance={theme.mode}
                  />
                ) : !passwordHiddenBySso ? (
                  <>
                    {accountMode === "register" && (
                      <TextInput
                        style={[
                          styles.input,
                          {
                            backgroundColor: theme.bgInput,
                            borderColor: theme.border,
                            color: theme.text,
                          },
                        ]}
                        placeholder={
                          probedMeta?.registration === "open"
                            ? "Invite code (optional)"
                            : "Invite code (required)"
                        }
                        placeholderTextColor={theme.textDim}
                        value={inviteCode}
                        onChangeText={setInviteCode}
                        autoCapitalize="none"
                        autoCorrect={false}
                        keyboardAppearance={theme.mode}
                      />
                    )}

                    {accountMode === "reset" ? (
                      <TextInput
                        style={[
                          styles.input,
                          {
                            backgroundColor: theme.bgInput,
                            borderColor: theme.border,
                            color: theme.text,
                          },
                        ]}
                        placeholder="Password reset token"
                        placeholderTextColor={theme.textDim}
                        value={resetToken}
                        onChangeText={setResetToken}
                        autoCapitalize="none"
                        autoCorrect={false}
                        keyboardAppearance={theme.mode}
                      />
                    ) : (
                      <TextInput
                        style={[
                          styles.input,
                          {
                            backgroundColor: theme.bgInput,
                            borderColor: theme.border,
                            color: theme.text,
                          },
                        ]}
                        placeholder="Username"
                        placeholderTextColor={theme.textDim}
                        value={username}
                        onChangeText={setUsername}
                        autoCapitalize="none"
                        autoCorrect={false}
                        keyboardAppearance={theme.mode}
                      />
                    )}

                    {accountMode !== "forgot" && (
                      <TextInput
                        style={[
                          styles.input,
                          {
                            backgroundColor: theme.bgInput,
                            borderColor: theme.border,
                            color: theme.text,
                          },
                        ]}
                        placeholder={
                          accountMode === "reset"
                            ? "New password (8+ chars)"
                            : accountMode === "register"
                              ? "Password (8+ chars)"
                              : "Password"
                        }
                        placeholderTextColor={theme.textDim}
                        value={password}
                        onChangeText={setPassword}
                        secureTextEntry
                        onSubmitEditing={() => void handleSignIn()}
                        keyboardAppearance={theme.mode}
                      />
                    )}
                  </>
                ) : null}

                {!passwordHiddenBySso && (
                  <Pressable
                    style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
                    onPress={() => void handleSignIn()}
                    disabled={busy}
                  >
                    {busy ? (
                      <ActivityIndicator size="small" color={theme.accentText} />
                    ) : (
                      <Text style={[styles.primaryTxt, { color: theme.accentText }]}>
                        {authKind === "setup"
                          ? "Create Admin & Connect"
                          : authKind === "token"
                            ? "Connect with Token"
                            : accountMode === "register"
                              ? "Create Account"
                              : accountMode === "forgot"
                                ? "Send Reset Email"
                                : accountMode === "reset"
                                  ? "Update Password"
                                  : "Sign In"}
                      </Text>
                    )}
                  </Pressable>
                )}

                {/* Forgot / Reset Password links */}
                {authKind === "account" && (
                  <View style={{ flexDirection: "row", justifyContent: "space-between", paddingTop: 2 }}>
                    {accountMode === "signin" ? (
                      <>
                        <Pressable
                          onPress={() => {
                            setErrorMsg("");
                            setInfoMsg("");
                            setAccountMode("forgot");
                          }}
                        >
                          <Text style={{ fontSize: 12, color: theme.textMuted }}>
                            Forgot password?
                          </Text>
                        </Pressable>
                        <Pressable
                          onPress={() => {
                            setErrorMsg("");
                            setInfoMsg("");
                            setAccountMode("reset");
                          }}
                        >
                          <Text style={{ fontSize: 12, color: theme.textMuted }}>
                            Have a reset token?
                          </Text>
                        </Pressable>
                      </>
                    ) : accountMode === "forgot" || accountMode === "reset" ? (
                      <Pressable
                        onPress={() => {
                          setErrorMsg("");
                          setInfoMsg("");
                          setAccountMode("signin");
                        }}
                      >
                        <Text style={{ fontSize: 12, color: theme.accent }}>
                          Back to Sign In
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                )}
              </>
            )}

            {stage === "vault" && probedMeta && (
              <>
                <View style={styles.stageHeader}>
                  <Text style={[styles.helperTxt, { color: theme.textSoft, flex: 1 }]}>
                    {signedInUser ? `Signed in as ${signedInUser}. ` : ""}
                    {availableVaults.length > 0
                      ? "Select a vault to open:"
                      : "No accessible vaults found."}
                  </Text>
                  <Pressable
                    onPress={() => {
                      clearSensitiveState();
                      setStage("url");
                    }}
                    hitSlop={8}
                  >
                    <IconX size={16} color={theme.textMuted} />
                  </Pressable>
                </View>

                {availableVaults.length === 0 ? (
                  <View style={{ gap: 10 }}>
                    <Text style={[styles.helperTxt, { color: theme.textMuted }]}>
                      This account has no accessible vaults on this server. Ask an admin to grant
                      vault access or create a vault, then try again.
                    </Text>
                    <Pressable
                      style={[styles.outlineBtn, { borderColor: theme.borderStrong }]}
                      onPress={() => {
                        clearSensitiveState();
                        setStage("url");
                      }}
                    >
                      <Text style={[styles.outlineTxt, { color: theme.text }]}>
                        Back to Server Setup
                      </Text>
                    </Pressable>
                  </View>
                ) : (
                  <View style={{ gap: 8 }}>
                    {availableVaults.map((v) => (
                      <Pressable
                        key={v.name}
                        style={[
                          styles.vaultTile,
                          { backgroundColor: theme.bgElevated, borderColor: theme.border },
                        ]}
                        onPress={() =>
                          finalizeServer(
                            resolvedUrl,
                            candidateUrls,
                            probedMeta,
                            authToken,
                            signedInUser,
                            availableVaults,
                            v,
                          )
                        }
                      >
                        <IconDatabase size={16} color={theme.accent} />
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.vaultName, { color: theme.text }]}>
                            {v.title || v.name}
                          </Text>
                          <Text style={[styles.vaultSlug, { color: theme.textMuted }]}>
                            /v/{v.name}
                            {v.role ? ` · ${v.role}` : ""}
                          </Text>
                        </View>
                        <IconCheck size={15} color={theme.textDim} />
                      </Pressable>
                    ))}
                  </View>
                )}
              </>
            )}

            {errorMsg ? (
              <Text style={[styles.errTxt, { color: theme.err }]}>{errorMsg}</Text>
            ) : null}
            {infoMsg ? (
              <Text style={[styles.infoTxt, { color: theme.ok }]}>{infoMsg}</Text>
            ) : null}
          </View>
          )}
        </View>

        {/* Self-Hosted Quickstart Guide */}
        {stage === "url" && (
          <View style={styles.section}>
            <Pressable
              accessibilityRole="button"
              onPress={() => setQuickstartOpen((v) => !v)}
              style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
            >
              <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>
                HOW TO CONNECT
              </Text>
              <Text style={{ fontSize: 11.5, fontWeight: "600", color: theme.accent }}>
                {quickstartOpen ? "Hide" : "Show guide"}
              </Text>
            </Pressable>
            {quickstartOpen && (
              <View
                style={[
                  styles.card,
                  { backgroundColor: theme.bgCard, borderColor: theme.border, padding: 14, gap: 8 },
                ]}
              >
                <Text style={[styles.helperTxt, { color: theme.textSoft }]}>
                  <Text style={{ fontWeight: "700", color: theme.text }}>1. Fastest (QR): </Text>
                  On Trackr Desktop or Web, open Settings → Mobile Sync and tap "Scan QR Code" above.
                </Text>
                <Text style={[styles.helperTxt, { color: theme.textSoft }]}>
                  <Text style={{ fontWeight: "700", color: theme.text }}>2. Local Wi-Fi / Tailscale: </Text>
                  Run{" "}
                  <Text style={{ fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace", color: theme.text }}>
                    trackr serve --host 0.0.0.0
                  </Text>{" "}
                  and enter your computer's Tailscale or LAN URL (e.g.{" "}
                  <Text style={{ fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace", color: theme.text }}>
                    http://192.168.1.10:7331
                  </Text>
                  ).
                </Text>
                <Text style={[styles.helperTxt, { color: theme.textSoft }]}>
                  <Text style={{ fontWeight: "700", color: theme.text }}>3. No server yet? </Text>
                  Tap "Start Locally (Offline)" or "Quick Interactive Tour" above to explore the mobile experience first.
                </Text>
              </View>
            )}
          </View>
        )}

        {/* Theme Picker */}
        <View style={styles.section}>
          <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>APPEARANCE</Text>
          <View style={styles.themeGrid}>
            {MOBILE_THEME_LIST.map((t) => {
              const selected = t.id === themeId;
              return (
                <Pressable
                  key={t.id}
                  style={[
                    styles.themeTile,
                    {
                      backgroundColor: t.bgCard,
                      borderColor: selected ? theme.accent : theme.border,
                    },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setThemeId(t.id);
                  }}
                >
                  <View style={styles.swatchRow}>
                    <View style={[styles.swatch, { backgroundColor: t.bg }]} />
                    <View style={[styles.swatch, { backgroundColor: t.accent }]} />
                    <View style={[styles.swatch, { backgroundColor: t.ok }]} />
                  </View>
                  <Text style={[styles.themeName, { color: t.text }]} numberOfLines={1}>
                    {t.name}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  topHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  topTitle: { fontSize: 16, fontWeight: "600" },
  doneTxt: { fontSize: 14.5, fontWeight: "600" },
  demoBanner: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  demoBannerTxt: { fontSize: 12, fontWeight: "500" },
  scroll: { padding: 14, gap: 18, paddingBottom: 40 },
  section: { gap: 7 },
  sectionLabel: {
    fontSize: 11,
    fontWeight: "600",
    letterSpacing: 0.7,
    paddingHorizontal: 2,
  },
  card: { borderRadius: 13, borderWidth: 1, overflow: "hidden" },
  choiceCard: {
    borderRadius: 13,
    borderWidth: 1,
    padding: 14,
  },
  choiceCardHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  choiceIconBadge: {
    width: 38,
    height: 38,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  choiceTitle: {
    fontSize: 15,
    fontWeight: "700",
  },
  choiceSub: {
    fontSize: 12.5,
    lineHeight: 18,
    marginTop: 2,
  },
  disclosureRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 40,
    paddingVertical: 6,
    paddingHorizontal: 2,
  },
  disclosureTxt: {
    fontSize: 13,
    fontWeight: "600",
  },
  hostRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  hostName: { fontSize: 14, fontWeight: "600" },
  hostUrl: { fontSize: 11.5, fontFamily: MONO_FONT_FAMILY, marginTop: 1 },
  smallBtn: {
    width: 34,
    height: 34,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  helperTxt: { fontSize: 13, lineHeight: 19 },
  fieldLabel: { fontSize: 11.5, fontWeight: "600" },
  input: {
    minHeight: 42,
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 13.5,
  },
  primaryBtn: {
    minHeight: 44,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryTxt: { fontSize: 14.5, fontWeight: "600" },
  outlineBtn: {
    minHeight: 42,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  outlineTxt: { fontSize: 13.5, fontWeight: "600" },
  stageHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  stageUrl: { fontSize: 13, fontFamily: MONO_FONT_FAMILY, fontWeight: "600" },
  segmented: {
    flexDirection: "row",
    padding: 3,
    borderRadius: 9,
    borderWidth: 1,
    gap: 4,
  },
  segBtn: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 7,
    alignItems: "center",
  },
  segTxt: { fontSize: 12.5, fontWeight: "600" },
  vaultTile: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
  },
  vaultName: { fontSize: 14.5, fontWeight: "600" },
  vaultSlug: { fontSize: 11.5, fontFamily: MONO_FONT_FAMILY, marginTop: 2 },
  errTxt: { fontSize: 12.5, lineHeight: 18 },
  infoTxt: { fontSize: 12.5, lineHeight: 18 },
  themeGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  themeTile: {
    width: "48.5%",
    borderRadius: 11,
    borderWidth: 1.5,
    padding: 10,
    gap: 8,
  },
  swatchRow: { flexDirection: "row", gap: 5 },
  swatch: { width: 14, height: 14, borderRadius: 7 },
  themeName: { fontSize: 12.5, fontWeight: "600" },
  scannerWrap: { flex: 1, backgroundColor: "#000" },
  scannerOverlay: {
    flex: 1,
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 64,
    backgroundColor: "rgba(0,0,0,0.35)",
  },
  scannerTitle: { color: "#fff", fontSize: 17, fontWeight: "600" },
  scannerBox: {
    width: 240,
    height: 240,
    borderRadius: 18,
    borderWidth: 2,
    borderColor: "#f4f4f5",
  },
  scannerCancel: {
    paddingHorizontal: 22,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.16)",
  },
  scannerCancelTxt: { color: "#fff", fontSize: 14, fontWeight: "600" },
});
