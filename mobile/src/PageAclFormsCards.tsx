import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { trackrApi, vaultApiBase } from "./api";
import { IconCopy, IconLock, IconPlus, IconShare, IconTrash } from "./Icons";
import { useTheme } from "./theme";
import type { PageBlock, SavedServer, TrackrNode } from "./types";

type AclRole = "none" | "view" | "edit" | "owner";

interface AclRule {
  workspace_id: number;
  node_id: number;
  username: string;
  role: AclRole;
  updated_at: string;
}

const ACL_ROLE_LABELS: Record<AclRole, string> = {
  view: "Can view",
  edit: "Can edit",
  owner: "Owner",
  none: "No access",
};

export function MobilePageAclCard({
  server,
  wsId,
  page,
  canManage,
  onNotify,
}: {
  server: SavedServer;
  wsId: number;
  page: TrackrNode;
  canManage: boolean;
  onNotify?: (msg: string) => void;
}) {
  const { theme } = useTheme();
  const [rules, setRules] = useState<AclRule[]>([]);
  const [loading, setLoading] = useState(false);
  const [username, setUsername] = useState("");
  const [role, setRole] = useState<AclRole>("view");
  const [busy, setBusy] = useState(false);

  const loadRules = useCallback(async () => {
    setLoading(true);
    try {
      const res = await trackrApi.listPageAcl(server, wsId, page.id);
      setRules(res.rules ?? []);
    } catch {
      // ignore offline
    } finally {
      setLoading(false);
    }
  }, [server, wsId, page.id]);

  useEffect(() => {
    void loadRules();
  }, [loadRules]);

  const isRestricted = rules.some((r) => r.username === "*" && r.role === "none");

  const executeToggleRestrict = async () => {
    if (!canManage || busy) return;
    setBusy(true);
    try {
      if (isRestricted) {
        const res = await trackrApi.deletePageAclRule(server, wsId, page.id, "*");
        setRules(res.rules ?? []);
        onNotify?.("Access restriction removed");
      } else {
        const res = await trackrApi.setPageAclRule(server, wsId, page.id, "*", "none");
        setRules(res.rules ?? []);
        onNotify?.("Limited to listed people & owners");
      }
    } catch (e) {
      onNotify?.(e instanceof Error ? e.message : "Failed to update page access");
    } finally {
      setBusy(false);
    }
  };

  const toggleRestrict = () => {
    if (!canManage || busy) return;
    if (isRestricted) {
      Alert.alert(
        "Remove Subtree Restriction?",
        "Allow workspace members to read this page and its sub-pages using default permissions?",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Remove Restriction",
            style: "destructive",
            onPress: () => {
              void executeToggleRestrict();
            },
          },
        ],
      );
      return;
    }
    void executeToggleRestrict();
  };

  const addRule = async () => {
    const clean = username.trim();
    if (!clean || !canManage || busy) return;
    setBusy(true);
    try {
      const res = await trackrApi.setPageAclRule(server, wsId, page.id, clean, role);
      setRules(res.rules ?? []);
      setUsername("");
      onNotify?.(`Granted ${role} to ${clean}`);
    } catch (e) {
      onNotify?.(e instanceof Error ? e.message : "Failed to save rule");
    } finally {
      setBusy(false);
    }
  };

  const executeRemoveRule = async (u: string) => {
    if (!canManage || busy) return;
    setBusy(true);
    try {
      const res = await trackrApi.deletePageAclRule(server, wsId, page.id, u);
      setRules(res.rules ?? []);
      onNotify?.(`Removed access rule for ${u === "*" ? "everyone" : `@${u}`}`);
    } catch (e) {
      onNotify?.(e instanceof Error ? e.message : "Failed to remove access rule");
    } finally {
      setBusy(false);
    }
  };

  const removeRule = (u: string) => {
    if (!canManage || busy) return;
    const isWildcard = u === "*";
    Alert.alert(
      isWildcard ? "Remove Subtree Restriction?" : "Remove Access Rule?",
      isWildcard
        ? "Removing this restriction lets workspace members view this page and its sub-pages using default permissions."
        : `Remove custom access for @${u} on this page?`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove",
          style: "destructive",
          onPress: () => {
            void executeRemoveRule(u);
          },
        },
      ],
    );
  };

  return (
    <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
      <View style={styles.rowBetween}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
          <IconLock size={14} color={theme.accent} />
          <Text style={[styles.cardTitle, { color: theme.text }]}>Page & Sub-page Access</Text>
        </View>
        {canManage && (
          <Pressable
            disabled={busy}
            onPress={toggleRestrict}
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.smallBtn,
              {
                backgroundColor: isRestricted ? theme.accentBg : theme.bgInput,
                borderColor: isRestricted ? theme.accentBorder : theme.border,
                opacity: busy ? 0.5 : pressed ? 0.72 : 1,
              },
            ]}
          >
            <Text
              style={[
                styles.smallBtnTxt,
                { color: isRestricted ? theme.accent : theme.textSoft },
              ]}
            >
              {isRestricted ? "Restricted" : "Limit Access"}
            </Text>
          </Pressable>
        )}
      </View>

      <Text style={[styles.hint, { color: theme.textMuted }]}>
        Limit who can view this page and its sub-pages to specific people.
      </Text>

      {loading && rules.length === 0 ? (
        <ActivityIndicator size="small" color={theme.accent} />
      ) : rules.length > 0 ? (
        <View style={{ gap: 6 }}>
          {rules.map((r) => (
            <View
              key={r.username}
              style={[styles.ruleRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
            >
              <Text style={[styles.ruleUser, { color: theme.text }]}>
                {r.username === "*" ? "Everyone else" : `@${r.username}`}
              </Text>
              <View style={styles.rowGap}>
                <Text style={[styles.ruleLevel, { color: theme.accent }]}>
                  {ACL_ROLE_LABELS[r.role] ?? r.role}
                </Text>
                {canManage && (
                  <Pressable
                    onPress={() => removeRule(r.username)}
                    hitSlop={10}
                    accessibilityRole="button"
                    accessibilityLabel={`Remove access rule for ${r.username}`}
                    style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
                  >
                    <IconTrash size={14} color={theme.textMuted} />
                  </Pressable>
                )}
              </View>
            </View>
          ))}
        </View>
      ) : (
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          Uses parent page or workspace default access.
        </Text>
      )}

      {canManage && (
        <View style={{ gap: 8, marginTop: 4 }}>
          <View style={styles.rowGap}>
            <TextInput
              value={username}
              onChangeText={setUsername}
              placeholder="Username"
              placeholderTextColor={theme.textMuted}
              autoCapitalize="none"
              style={[
                styles.input,
                { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
              ]}
            />
            <Pressable
              disabled={busy || !username.trim()}
              onPress={() => void addRule()}
              accessibilityRole="button"
              accessibilityLabel="Add access rule"
              style={({ pressed }) => [
                styles.addBtn,
                {
                  backgroundColor: theme.accent,
                  opacity: busy || !username.trim() ? 0.5 : pressed ? 0.8 : 1,
                },
              ]}
            >
              <IconPlus size={14} color={theme.accentText} />
            </Pressable>
          </View>
          <View style={styles.rowGap}>
            {(["view", "edit", "owner", "none"] as const).map((lvl) => (
              <Pressable
                key={lvl}
                onPress={() => setRole(lvl)}
                accessibilityRole="button"
                style={({ pressed }) => [
                  styles.pill,
                  {
                    backgroundColor: role === lvl ? theme.accentBg : theme.bgInput,
                    borderColor: role === lvl ? theme.accentBorder : theme.border,
                    opacity: pressed ? 0.72 : 1,
                  },
                ]}
              >
                <Text style={{ fontSize: 12, color: role === lvl ? theme.accent : theme.textSoft }}>
                  {ACL_ROLE_LABELS[lvl]}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      )}
    </View>
  );
}

interface PublicFormItem {
  token: string;
  workspace_id: number;
  block_id: number;
  title: string;
  description: string;
  submit_label: string;
  success_message: string;
  enabled: boolean;
  expires_at: string;
  submissions_count: number;
  path: string;
}

export function MobilePublicFormsCard({
  server,
  wsId,
  page,
  collectionBlocks,
  canEdit,
  onNotify,
}: {
  server: SavedServer;
  wsId: number;
  page: TrackrNode;
  collectionBlocks: PageBlock[];
  canEdit: boolean;
  onNotify?: (msg: string) => void;
}) {
  const { theme } = useTheme();
  const [forms, setForms] = useState<PublicFormItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState(page.title ? `${page.title} Intake` : "Public Intake Form");
  const [selectedBlockId, setSelectedBlockId] = useState<number>(collectionBlocks[0]?.id ?? 0);

  const blockIdsKey = collectionBlocks.map((b) => b.id).join(",");

  useEffect(() => {
    setTitle(page.title ? `${page.title} Intake` : "Public Intake Form");
    setSelectedBlockId((prev) =>
      collectionBlocks.some((b) => b.id === prev) ? prev : (collectionBlocks[0]?.id ?? 0),
    );
  }, [page.id, page.title, blockIdsKey]);

  const loadForms = useCallback(async () => {
    if (collectionBlocks.length === 0) {
      setForms([]);
      return;
    }
    const idSet = new Set(blockIdsKey.split(",").map(Number).filter(Boolean));
    setLoading(true);
    try {
      const res = await trackrApi.listPublicForms(server, wsId);
      setForms((res.forms ?? []).filter((f) => idSet.has(f.block_id)));
    } catch {
      // ignore offline
    } finally {
      setLoading(false);
    }
  }, [server, wsId, blockIdsKey]);

  useEffect(() => {
    void loadForms();
  }, [loadForms]);

  if (collectionBlocks.length === 0) return null;

  const fullUrl = (path: string) => `${vaultApiBase(server).replace(/\/+$/, "")}${path}`;
  const targetBlock =
    collectionBlocks.find((b) => b.id === selectedBlockId) ?? collectionBlocks[0];
  const existingForTarget = forms.find((f) => f.block_id === targetBlock?.id);

  const saveForm = async () => {
    if (!canEdit || busy || !targetBlock) return;
    setBusy(true);
    try {
      await trackrApi.upsertPublicForm(server, wsId, targetBlock.id, {
        title: title.trim() || "Public Form",
        enabled: true,
      });
      onNotify?.(existingForTarget ? "Updated public intake form" : "Created public intake form");
      await loadForms();
    } catch (e) {
      onNotify?.(e instanceof Error ? e.message : "Could not save form");
    } finally {
      setBusy(false);
    }
  };

  const toggleForm = async (form: PublicFormItem, next: boolean) => {
    try {
      await trackrApi.upsertPublicForm(server, wsId, form.block_id, { enabled: next });
      setForms((prev) => prev.map((f) => (f.block_id === form.block_id ? { ...f, enabled: next } : f)));
    } catch (e) {
      onNotify?.(e instanceof Error ? e.message : "Could not update form status");
    }
  };

  const executeDeleteForm = async (blockId: number) => {
    try {
      await trackrApi.deletePublicForm(server, wsId, blockId);
      setForms((prev) => prev.filter((f) => f.block_id !== blockId));
      onNotify?.("Deleted intake form");
    } catch (e) {
      onNotify?.(e instanceof Error ? e.message : "Could not delete form");
    }
  };

  const deleteForm = (form: PublicFormItem) => {
    Alert.alert(
      "Delete Public Form?",
      `Delete "${form.title}"? Existing submissions remain in your collection, but the public intake link (${form.path}) will stop working immediately.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete Form",
          style: "destructive",
          onPress: () => {
            void executeDeleteForm(form.block_id);
          },
        },
      ],
    );
  };

  return (
    <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border, marginTop: 12 }]}>
      <Text style={[styles.cardTitle, { color: theme.text }]}>Public Intake Forms</Text>
      <Text style={[styles.hint, { color: theme.textMuted }]}>
        Share a public link so anyone can submit new items directly into this collection.
      </Text>

      {loading && forms.length === 0 ? (
        <ActivityIndicator size="small" color={theme.accent} />
      ) : (
        forms.map((f) => {
          const url = fullUrl(f.path);
          return (
            <View
              key={f.token}
              style={[styles.formCard, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
            >
              <View style={styles.rowBetween}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.ruleUser, { color: theme.text }]} numberOfLines={1}>
                    {f.title}
                  </Text>
                  <Text style={[styles.hint, { color: theme.textMuted }]} numberOfLines={1}>
                    {f.submissions_count} submissions · {f.path}
                  </Text>
                </View>
                <Switch
                  value={f.enabled}
                  disabled={!canEdit}
                  onValueChange={(v) => void toggleForm(f, v)}
                  trackColor={{ false: theme.borderStrong, true: theme.accent }}
                  thumbColor="#ffffff"
                  ios_backgroundColor={theme.borderStrong}
                />
              </View>
              <View style={styles.rowGap}>
                <Pressable
                  onPress={() => {
                    void Haptics.selectionAsync();
                    void Clipboard.setStringAsync(url);
                    onNotify?.("Copied intake link");
                  }}
                  accessibilityRole="button"
                  style={({ pressed }) => [
                    styles.smallBtn,
                    { borderColor: theme.border, opacity: pressed ? 0.72 : 1 },
                  ]}
                >
                  <IconCopy size={12} color={theme.textSoft} />
                  <Text style={[styles.smallBtnTxt, { color: theme.textSoft }]}>Copy URL</Text>
                </Pressable>
                <Pressable
                  onPress={() => void Share.share({ message: url, url })}
                  accessibilityRole="button"
                  style={({ pressed }) => [
                    styles.smallBtn,
                    { borderColor: theme.border, opacity: pressed ? 0.72 : 1 },
                  ]}
                >
                  <IconShare size={12} color={theme.textSoft} />
                  <Text style={[styles.smallBtnTxt, { color: theme.textSoft }]}>Share</Text>
                </Pressable>
                {canEdit && (
                  <Pressable
                    onPress={() => deleteForm(f)}
                    accessibilityRole="button"
                    accessibilityLabel={`Delete intake form ${f.title}`}
                    style={({ pressed }) => [
                      styles.smallBtn,
                      {
                        borderColor: theme.border,
                        marginLeft: "auto",
                        opacity: pressed ? 0.72 : 1,
                      },
                    ]}
                  >
                    <IconTrash size={12} color={theme.err} />
                  </Pressable>
                )}
              </View>
            </View>
          );
        })
      )}

      {canEdit && (
        <View style={{ gap: 8 }}>
          {collectionBlocks.length > 1 && (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {collectionBlocks.map((b, idx) => {
                const active = b.id === targetBlock?.id;
                const label = `Collection ${idx + 1} (#${b.id})`;
                return (
                  <Pressable
                    key={b.id}
                    onPress={() => setSelectedBlockId(b.id)}
                    accessibilityRole="button"
                    style={({ pressed }) => [
                      styles.pill,
                      {
                        backgroundColor: active ? theme.accentBg : theme.bgInput,
                        borderColor: active ? theme.accentBorder : theme.border,
                        opacity: pressed ? 0.72 : 1,
                      },
                    ]}
                  >
                    <Text style={{ fontSize: 11.5, color: active ? theme.accent : theme.textSoft }}>
                      {label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}
          <View style={styles.rowGap}>
            <TextInput
              value={title}
              onChangeText={setTitle}
              placeholder="Form title"
              placeholderTextColor={theme.textMuted}
              style={[
                styles.input,
                { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
              ]}
            />
            <Pressable
              disabled={busy}
              onPress={() => void saveForm()}
              accessibilityRole="button"
              accessibilityLabel={existingForTarget ? "Update public intake form" : "Create public intake form"}
              style={({ pressed }) => [
                styles.addBtn,
                { backgroundColor: theme.accent, opacity: busy ? 0.5 : pressed ? 0.8 : 1 },
              ]}
            >
              <IconPlus size={14} color={theme.accentText} />
            </Pressable>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
    gap: 8,
  },
  cardTitle: {
    fontSize: 14,
    fontWeight: "700",
  },
  hint: {
    fontSize: 12,
    lineHeight: 17,
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  rowGap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  ruleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  ruleUser: {
    fontSize: 13,
    fontWeight: "600",
  },
  ruleLevel: {
    fontSize: 12,
    fontWeight: "600",
    textTransform: "uppercase",
  },
  formCard: {
    padding: 10,
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  input: {
    flex: 1,
    height: 36,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    fontSize: 13,
  },
  addBtn: {
    width: 36,
    height: 36,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  smallBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
  },
  smallBtnTxt: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  pill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
