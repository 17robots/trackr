import { CameraView, useCameraPermissions } from "expo-camera";
import * as Haptics from "expo-haptics";
import React, { useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { trackrApi } from "./api";
import {
  extractVaultFromUrl,
  normalizeServerUrl,
  parseTrackrQr,
  pickReachableServerUrl,
  serverDisplayName,
} from "./hosts";
import {
  IconCheck,
  IconDatabase,
  IconLock,
  IconQrCode,
  IconRefresh,
  IconServer,
  IconTrash,
  IconX,
} from "./Icons";
import { MOBILE_THEME_LIST, useTheme } from "./theme";
import type { SavedServer, ServerMeta, ServerVault } from "./types";

interface ConnectScreenProps {
  servers: SavedServer[];
  activeServerId: string | null;
  connected: boolean;
  onSelectServer: (server: SavedServer) => void;
  onServerSaved: (server: SavedServer) => void;
  onRemoveServer: (serverId: string) => void;
  onServerUrlUpdated: (serverId: string, url: string) => void;
  onClose?: () => void;
}

type ConnectStage = "url" | "auth" | "vault";
type AuthKind = "account" | "token" | "setup";

export function ConnectScreen({
  servers,
  activeServerId,
  connected,
  onSelectServer,
  onServerSaved,
  onRemoveServer,
  onServerUrlUpdated,
  onClose,
}: ConnectScreenProps) {
  const { theme, themeId, setThemeId } = useTheme();
  const [permission, requestPermission] = useCameraPermissions();
  const [scanning, setScanning] = useState(false);
  const [scannedLock, setScannedLock] = useState(false);

  const [stage, setStage] = useState<ConnectStage>("url");
  const [primaryUrl, setPrimaryUrl] = useState("https://arch-desktop.tail341698.ts.net");
  const [fallbackUrl, setFallbackUrl] = useState("");
  const [label, setLabel] = useState("");

  // Discovered server state during connect flow
  const [resolvedUrl, setResolvedUrl] = useState("");
  const [candidateUrls, setCandidateUrls] = useState<string[]>([]);
  const [probedMeta, setProbedMeta] = useState<ServerMeta | null>(null);
  const [authKind, setAuthKind] = useState<AuthKind>("account");
  const [preferredVault, setPreferredVault] = useState("");

  // Auth form fields
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [setupCode, setSetupCode] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const [authToken, setAuthToken] = useState("");
  const [signedInUser, setSignedInUser] = useState("");
  const [availableVaults, setAvailableVaults] = useState<ServerVault[]>([]);

  const [busy, setBusy] = useState(false);
  const [probingId, setProbingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState("");
  const [infoMsg, setInfoMsg] = useState("");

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
    const id = `${normalizeServerUrl(url).replace(/^https?:\/\//, "")}-${Date.now().toString(36)}`;
    const saved: SavedServer = {
      id,
      name: label.trim() || serverDisplayName(url),
      activeUrl: url,
      urls: Array.from(new Set([url, ...urls].map(normalizeServerUrl).filter(Boolean))),
      mode: isMultiVault ? "vaults" : "single",
      activeVault: isMultiVault ? chosenVault?.name ?? vaults[0]?.name ?? "" : "",
      activeVaultTitle: isMultiVault
        ? chosenVault?.title ?? chosenVault?.name ?? vaults[0]?.title ?? "Vault"
        : meta.workspaces?.[0]?.name ?? serverDisplayName(url),
      vaults,
      token,
      username: userName,
      addedAt: Date.now(),
    };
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
      if (hintName && !label.trim()) setLabel(hintName);
      setPreferredVault(hintVault);
      setInfoMsg(`Reachable in ${latencyMs}ms`);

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

      // Single-vault server: check whether token auth is required
      if (meta.auth && meta.auth !== "none" && !initialToken) {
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
      setErrorMsg("Enter a Trackr server URL (Tailscale HTTPS or LAN IP).");
      return;
    }
    const urls = [cleanPrimary];
    const cleanFallback = normalizeServerUrl(fallbackUrl);
    if (cleanFallback) urls.push(cleanFallback);
    const hintVault = extractVaultFromUrl(primaryUrl);
    await inspectAndAdvance(urls, accessToken.trim(), hintVault);
  };

  const handleSignIn = async () => {
    if (!resolvedUrl || !probedMeta) return;
    setBusy(true);
    setErrorMsg("");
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
      setErrorMsg(err instanceof Error ? err.message : "Sign-in failed");
    } finally {
      setBusy(false);
    }
  };

  const openScanner = async () => {
    setErrorMsg("");
    if (!permission?.granted) {
      const res = await requestPermission();
      if (!res.granted) {
        setErrorMsg("Camera permission is needed to scan a QR code.");
        return;
      }
    }
    setScannedLock(false);
    setScanning(true);
  };

  const handleBarcodeScanned = async ({ data }: { data: string }) => {
    if (scannedLock || busy) return;
    const parsed = parseTrackrQr(data);
    if (!parsed) return;
    setScannedLock(true);
    setScanning(false);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setPrimaryUrl(parsed.urls[0]);
    if (parsed.urls[1]) setFallbackUrl(parsed.urls[1]);
    if (parsed.token) setAccessToken(parsed.token);
    await inspectAndAdvance(parsed.urls, parsed.token ?? "", parsed.vault ?? "", parsed.name ?? "");
  };

  const handlePingServer = async (srv: SavedServer) => {
    setProbingId(srv.id);
    setErrorMsg("");
    try {
      const best = await pickReachableServerUrl(srv.urls, srv.token || undefined);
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

  if (scanning) {
    return (
      <View style={styles.scannerWrap}>
        <CameraView
          style={StyleSheet.absoluteFill}
          barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
          onBarcodeScanned={(ev) => void handleBarcodeScanned(ev)}
        />
        <View style={styles.scannerOverlay}>
          <Text style={styles.scannerTitle}>Scan Trackr Server QR</Text>
          <View style={styles.scannerBox} />
          <Pressable style={styles.scannerCancel} onPress={() => setScanning(false)}>
            <Text style={styles.scannerCancelTxt}>Cancel</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={[styles.wrap, { backgroundColor: theme.bg }]}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <View style={[styles.topHead, { borderBottomColor: theme.border }]}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <IconServer size={18} color={theme.accent} />
          <Text style={[styles.topTitle, { color: theme.text }]}>Connect to Trackr</Text>
        </View>
        {onClose ? (
          <Pressable onPress={onClose} hitSlop={10}>
            <Text style={[styles.doneTxt, { color: theme.accent }]}>Done</Text>
          </Pressable>
        ) : null}
      </View>

      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        {/* Saved Servers */}
        {servers.length > 0 && (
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
                      onPress={() => onRemoveServer(srv.id)}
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
              ? "ADD TRACKR SERVER"
              : stage === "auth"
                ? "SIGN IN"
                : "CHOOSE VAULT"}
          </Text>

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
                  Connect to your self-hosted Trackr server over Tailscale HTTPS or local Wi-Fi.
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
                    placeholder="https://arch-desktop.tail341698.ts.net"
                    placeholderTextColor={theme.textDim}
                    value={primaryUrl}
                    onChangeText={setPrimaryUrl}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="url"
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
                  />
                </View>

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
                  <Pressable onPress={() => setStage("url")} hitSlop={8}>
                    <IconX size={16} color={theme.textMuted} />
                  </Pressable>
                </View>

                {/* Mode switcher: Account vs Token */}
                {authKind !== "setup" && (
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
                      onPress={() => setAuthKind("account")}
                    >
                      <Text
                        style={[
                          styles.segTxt,
                          { color: authKind === "account" ? theme.text : theme.textMuted },
                        ]}
                      >
                        Username &amp; Password
                      </Text>
                    </Pressable>
                    <Pressable
                      style={[
                        styles.segBtn,
                        authKind === "token" && { backgroundColor: theme.bgCard },
                      ]}
                      onPress={() => setAuthKind("token")}
                    >
                      <Text
                        style={[
                          styles.segTxt,
                          { color: authKind === "token" ? theme.text : theme.textMuted },
                        ]}
                      >
                        Bearer Token
                      </Text>
                    </Pressable>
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
                  />
                ) : (
                  <>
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
                    />
                    <TextInput
                      style={[
                        styles.input,
                        {
                          backgroundColor: theme.bgInput,
                          borderColor: theme.border,
                          color: theme.text,
                        },
                      ]}
                      placeholder="Password"
                      placeholderTextColor={theme.textDim}
                      value={password}
                      onChangeText={setPassword}
                      secureTextEntry
                      onSubmitEditing={() => void handleSignIn()}
                    />
                  </>
                )}

                <Pressable
                  style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
                  onPress={() => void handleSignIn()}
                  disabled={busy}
                >
                  {busy ? (
                    <ActivityIndicator size="small" color={theme.accentText} />
                  ) : (
                    <Text style={[styles.primaryTxt, { color: theme.accentText }]}>
                      {authKind === "setup" ? "Create Admin & Connect" : "Sign In"}
                    </Text>
                  )}
                </Pressable>
              </>
            )}

            {stage === "vault" && probedMeta && (
              <>
                <View style={styles.stageHeader}>
                  <Text style={[styles.helperTxt, { color: theme.textSoft, flex: 1 }]}>
                    {signedInUser ? `Signed in as ${signedInUser}. ` : ""}Select a vault to open:
                  </Text>
                  <Pressable onPress={() => setStage("url")} hitSlop={8}>
                    <IconX size={16} color={theme.textMuted} />
                  </Pressable>
                </View>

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
              </>
            )}

            {errorMsg ? (
              <Text style={[styles.errTxt, { color: theme.err }]}>{errorMsg}</Text>
            ) : null}
            {infoMsg ? (
              <Text style={[styles.infoTxt, { color: theme.ok }]}>{infoMsg}</Text>
            ) : null}
          </View>
        </View>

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
  scroll: { padding: 14, gap: 18, paddingBottom: 40 },
  section: { gap: 7 },
  sectionLabel: {
    fontSize: 11,
    fontWeight: "600",
    letterSpacing: 0.7,
    paddingHorizontal: 2,
  },
  card: { borderRadius: 13, borderWidth: 1, overflow: "hidden" },
  hostRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  hostName: { fontSize: 14, fontWeight: "600" },
  hostUrl: { fontSize: 11.5, fontFamily: "monospace", marginTop: 1 },
  smallBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  helperTxt: { fontSize: 13, lineHeight: 19 },
  fieldLabel: { fontSize: 11.5, fontWeight: "600" },
  input: {
    height: 40,
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 13.5,
  },
  primaryBtn: {
    height: 42,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryTxt: { fontSize: 14.5, fontWeight: "600" },
  outlineBtn: {
    height: 40,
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
  stageUrl: { fontSize: 13, fontFamily: "monospace", fontWeight: "600" },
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
  vaultSlug: { fontSize: 11.5, fontFamily: "monospace", marginTop: 2 },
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
