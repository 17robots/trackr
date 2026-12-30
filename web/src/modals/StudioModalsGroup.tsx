import { createEffect, createSignal, lazy, Loading, onCleanup, Show } from "solid-js";
import { BUILTIN_TEMPLATES, type TrackrNode } from "../api";
import { useAppModals } from "./appModalsContext";

const AutomationEditorModal = lazy(() => import("../AutomationsView"), {
  export: "AutomationEditorModal",
});
const RunAutomationModal = lazy(() => import("../AutomationsView"), {
  export: "RunAutomationModal",
});
const RunReportModal = lazy(() => import("../ReportBuilderModal"), {
  export: "RunReportModal",
});
const AddBlockModal = lazy(() => import("./AddBlockModal"), {
  export: "AddBlockModal",
});
const AppSettingsModal = lazy(() => import("./AppSettingsModal"), {
  export: "AppSettingsModal",
});
const PublishSiteModal = lazy(() => import("./PublishSiteModal"), {
  export: "PublishSiteModal",
});
const BlockSettingsModal = lazy(() => import("./BlockSettingsModal"), {
  export: "BlockSettingsModal",
});
const BlueprintModal = lazy(() => import("./BlueprintModal"), {
  export: "BlueprintModal",
});
const ModelEditorModal = lazy(() => import("./ModelEditorModal"), {
  export: "ModelEditorModal",
});
const ModelsManagerModal = lazy(() => import("./ModelsManagerModal"), {
  export: "ModelsManagerModal",
});

export function StudioModalsGroup() {
  const { ctx, modelsManagerOpen, setModelsManagerOpen } = useAppModals();
  const {
    addBlockKind,
    addBlockHostId,
    addBlockScope,
    nodesById,
    treePages,
    workspaceCollections,
    automations,
    hostReports,
    setAddBlockKind,
    handleAddBlock,
    editBlockModal,
    currentPageId,
    setEditBlockModal,
    commitBlock,
    modelModal,
    settingsHostNode,
    formsByModelId,
    formsByModel,
    setModelModal,
    saveModelModal,
    handleDeleteModel,
    models,
    nodes,
    nonTemplateNodes,
    modalError,
    askConfirm,
    autoModal,
    automationPageOptions,
    automationCollections,
    autoActions,
    automationReports,
    automationPages,
    automationCollectionBlocks,
    automationFields,
    automationPreview,
    setAutoModal,
    rootPages,
    showToast,
    runAutoPrompt,
    workspace,
    connected,
    client,
    appSettingsOpen,
    appSettingsSection,
    setAppSettingsOpen,
    publishNodeId,
    setPublishNodeId,
    theme,
    scale,
    vimMode,
    vaults,
    activeUrl,
    serverWorkspaces,
    selectTheme,
    selectScale,
    setVimModeEnabled,
    setMirrorDir,
    setMirrorGitAuto,
    connectTo,
    addServer,
    removeServer,
    openAdminPortal,
    handleCreateWorkspace,
    handleRenameWorkspace,
    handleDeleteWorkspace,
    openBlueprint,
    setImportModalSource,
    setShortcutsOpen,
    rawNodes,
    runReportModal,
    allBlocks,
    formsForScope,
    setRunReportModal,
    setStudioRequest,
    openNode,
    setSettingsSection,
    setNodeSettingsId,
    blueprintModal,
    setBlueprintModal,
    currentPage,
    setNodes,
  } = ctx;

  const [autoRemoteSites, setAutoRemoteSites] = createSignal<number[]>([]);
  let autoPushTimer: ReturnType<typeof setTimeout> | undefined;
  let lastAutoPushWsId: number | null = null;
  let autoPushPrimed = false;

  async function refreshAutoRemoteSites() {
    const ws = workspace();
    if (!ws || !connected()) {
      setAutoRemoteSites([]);
      return;
    }
    try {
      const res = await client().listWorkspaceShares(ws.id);
      const ids = (res.sites ?? [])
        .filter(
          (s) =>
            s.shared &&
            s.auto_update !== false &&
            Boolean(s.remote_host_url) &&
            Boolean(s.has_remote_token) &&
            typeof s.node_id === "number",
        )
        .map((s) => s.node_id as number);
      setAutoRemoteSites(ids);
    } catch {
      setAutoRemoteSites([]);
    }
  }

  createEffect(
    () => [workspace()?.id ?? null, connected()] as const,
    ([wsId, isConn]) => {
      autoPushPrimed = false;
      if (wsId !== lastAutoPushWsId) {
        lastAutoPushWsId = wsId;
      }
      if (wsId && isConn) {
        void refreshAutoRemoteSites();
      } else {
        setAutoRemoteSites([]);
      }
    },
  );

  createEffect(
    () => rawNodes(),
    () => {
      const ids = autoRemoteSites();
      const ws = workspace();
      if (!ws || ids.length === 0) return;
      if (!autoPushPrimed) {
        autoPushPrimed = true;
        return;
      }
      if (autoPushTimer) clearTimeout(autoPushTimer);
      autoPushTimer = setTimeout(() => {
        for (const nid of autoRemoteSites()) {
          void client().pushPublishSite(ws.id, nid).catch(() => undefined);
        }
      }, 6000);
    },
  );

  onCleanup(() => {
    if (autoPushTimer) clearTimeout(autoPushTimer);
  });

  const publishModalPage = () => {
    const nid = publishNodeId();
    if (nid == null) return null;
    return rawNodes().find((n) => n.id === nid) ?? null;
  };

  return (
    <Loading fallback={null}>
      <Show when={addBlockKind()}>
        {(bk) => (
          <AddBlockModal
            initialKind={bk()}
            initialScope={addBlockScope() ?? undefined}
            models={models()}
            subPages={(() => {
              const hostId = addBlockHostId();
              const host = (hostId !== null ? nodesById().get(hostId) : null) ?? currentPage();
              return host ? treePages().filter((n) => n.parent_id === host.id) : [];
            })()}
            sourcePages={treePages()}
            allCollections={workspaceCollections()}
            automations={automations()}
            reports={hostReports()}
            starters={BUILTIN_TEMPLATES.filter((b) => b.view === "collection" && b.collection)}
            askConfirm={askConfirm}
            onClose={() => setAddBlockKind(null)}
            onAdd={handleAddBlock}
          />
        )}
      </Show>

      <Show when={editBlockModal()}>
        {(blk) => (
          <BlockSettingsModal
            block={blk()}
            workspaceId={workspace()?.id ?? null}
            apiBaseUrl={activeUrl()}
            client={client}
            onNotify={showToast}
            models={models()}
            docs={nonTemplateNodes().filter((n) => n.id !== blk().container_id)}
            allNodes={nodes()}
            sourcePages={treePages()}
            otherCollections={workspaceCollections(blk().id)}
            automations={automations()}
            reports={hostReports()}
            askConfirm={askConfirm}
            onClose={() => setEditBlockModal(null)}
            onSave={async (updated) => {
              setEditBlockModal(null);
              await commitBlock(updated);
            }}
          />
        )}
      </Show>

      <Show when={modelModal()}>
        {(mm) => (
          <ModelEditorModal
            initial={mm().initial}
            initialName={mm().initialName}
            autoAddField={mm().autoAddField}
            scopeNode={mm().scopeNode ?? settingsHostNode()}
            initialScopeNodeId={
              mm().initial
                ? (mm().initial!.scope_node_id ?? null)
                : (mm().scopeNode?.id ?? null)
            }
            initialForm={
              mm().initial
                ? (formsByModelId()[mm().initial!.id] ?? formsByModel()[mm().initial!.name])
                : undefined
            }
            existingModels={models()}
            allNodes={nodes()}
            error={modalError()}
            askConfirm={askConfirm}
            onClose={() => setModelModal(null)}
            onSave={(name, schemaDcf, scopeNodeId, fieldRenames) =>
              saveModelModal(mm, name, schemaDcf, scopeNodeId, fieldRenames)
            }
            onDelete={handleDeleteModel}
          />
        )}
      </Show>

      <Show when={modelsManagerOpen()}>
        <Loading fallback={null}>
          <ModelsManagerModal
            models={models()}
            formsByModel={ctx.formsByModel()}
            allNodes={nodes()}
            onClose={() => setModelsManagerOpen(false)}
            onNewModel={() => {
              ctx.setModalError("");
              setModelModal({ open: true, initial: null });
            }}
            onEditModel={(m) => {
              ctx.setModalError("");
              setModelModal({ open: true, initial: m });
            }}
            onBrowseModel={(modelName) => void ctx.openModelCollection(modelName)}
            onDeleteModel={handleDeleteModel}
          />
        </Loading>
      </Show>

      <Show when={autoModal()}>
        {(am) => (
          <Loading fallback={null}>
            <AutomationEditorModal
              initial={am().initial}
              initialDraft={am().initialDraft}
              hostContainerId={
                am().initial?.containerId ?? am().containerId ?? currentPageId() ?? rootPages()[0]?.id ?? 0
              }
              allNodes={nodes()}
              containers={automationPageOptions()}
              collections={automationCollections()}
              models={[...new Set(models().map((m) => m.name))].sort()}
              secrets={autoActions.secrets().map((x) => x.name)}
              connections={autoActions.connections().map((x) => x.name)}
              connectionInputs={autoActions.connectionInputs()}
              connectionOutputs={autoActions.connectionOutputs()}
              reports={automationReports()}
              pages={automationPages()}
              collectionBlocks={automationCollectionBlocks()}
              fields={automationFields()}
              preview={automationPreview}
              onClose={() => setAutoModal(null)}
              onSave={async (draft, existing) => {
                const saved = await autoActions.save(
                  draft,
                  existing,
                  am().containerId ?? currentPageId() ?? rootPages()[0]?.id ?? 0,
                );
                if (saved) showToast(`Saved “${saved.name}”`);
                return saved !== null;
              }}
              onNotify={showToast}
            />
          </Loading>
        )}
      </Show>

      <Show when={runAutoPrompt()}>
        {(auto) => (
          <Loading fallback={null}>
            <RunAutomationModal
              automation={auto()}
              itemCount={autoActions.runPromptItemCount()}
              reports={automationReports()}
              onClose={() => autoActions.closeRunPrompt()}
              onRun={(inputs) => autoActions.run(auto(), inputs)}
            />
          </Loading>
        )}
      </Show>

      <Show when={appSettingsOpen()}>
        <AppSettingsModal
          initialSection={appSettingsSection()}
          integrationPacks={autoActions.integrationPacks()}
          integrationsHubActions={autoActions.integrationsHubActions}
          onRefreshIntegrations={() => void autoActions.refreshIntegrations()}
          publishPanelProps={{
            onListShares: async () => {
              const ws = workspace();
              if (!ws) return [];
              const res = await client().listWorkspaceShares(ws.id);
              return res.sites ?? [];
            },
            onRevokeShare: async (nodeId) => {
              const ws = workspace();
              if (!ws) return;
              await client().revokePageShare(ws.id, nodeId);
            },
            onConfigureSite: (nodeId) => {
              setAppSettingsOpen(false);
              setPublishNodeId(nodeId);
            },
            publicUrlFor: (cfg) => client().publicSiteUrl(cfg),
            onToast: (msg) => showToast(msg),
          }}
          askConfirm={askConfirm}
          theme={theme()}
          scale={scale()}
          vimMode={vimMode()}
          vaults={vaults()}
          activeUrl={activeUrl()}
          connected={connected()}
          workspace={workspace()}
          serverWorkspaces={serverWorkspaces()}
          onClose={() => setAppSettingsOpen(false)}
          onSelectTheme={(id) => selectTheme(id)}
          onSelectScale={(s) => selectScale(s)}
          onSetVimMode={setVimModeEnabled}
          onSetMirrorDir={setMirrorDir}
          onSetMirrorGitAuto={setMirrorGitAuto}
          onConnectTo={(url, wsId) => void connectTo(url, wsId)}
          onAddServer={(label, url) => addServer(label, url)}
          onRemoveServer={(origin) => removeServer(origin)}
          onOpenAdminPortal={(origin, isAdmin) => openAdminPortal(origin, isAdmin)}
          onCreateWorkspace={(name) => void handleCreateWorkspace(name)}
          onRenameWorkspace={(ws, name) => void handleRenameWorkspace(ws, name)}
          onDeleteWorkspace={(ws) => void handleDeleteWorkspace(ws)}
          onExportBlueprint={() => void openBlueprint()}
          onExportMarkdownVault={() => {
            void import("../exporting").then(({ exportWorkspaceZip }) => {
              const count = exportWorkspaceZip(
                nonTemplateNodes(),
                workspace()?.name ?? "Trackr Vault",
              );
              showToast(`Exported ${count} Markdown files (.zip)`);
            });
          }}
          onListBackups={() => client().listBackups()}
          onGetRelayStatus={() => client().getRelayStatus()}
          onConnectRelay={async (input) => {
            const st = await client().connectRelay(input);
            showToast(
              input.mode === "join"
                ? `Joined encrypted vault ${st.vault_uid}`
                : `Encrypted Relay Sync enabled (${st.vault_uid})`,
            );
            return st;
          }}
          onSyncRelayNow={async () => {
            const st = await client().syncRelayNow();
            if (!st.last_error) showToast("Encrypted Relay sync complete");
            return st;
          }}
          onDisconnectRelay={async () => {
            const st = await client().disconnectRelay();
            showToast("Disconnected from Encrypted Relay");
            return st;
          }}
          onListRelayVaults={(input) => client().listRelayVaults(input).then((r) => r.vaults ?? [])}
          onListRelayDevices={() => client().listRelayDevices().then((r) => r.devices ?? [])}
          onRevokeRelayDevice={async (deviceId) => {
            await client().revokeRelayDevice(deviceId);
            showToast(`Revoked Relay device #${deviceId}`);
          }}
          onCompactRelay={async () => {
            const res = await client().compactRelaySnapshot();
            showToast(`Compacted encrypted snapshot (pruned ${res.pruned} old delta${res.pruned === 1 ? "" : "s"})`);
            return res;
          }}
          onOpenDirectRelay={async (input) => {
            const { connectDirectRelayFromBrowser } = await import("../app/relayLocalClient");
            const opened = await connectDirectRelayFromBrowser(input);
            addServer(`${opened.label} (Relay)`, opened.url);
            setAppSettingsOpen(false);
            await connectTo(opened.url);
            showToast(`Opened offline-first E2EE vault "${opened.label}"`);
          }}
          onCreateBackup={async () => {
            const res = await client().createBackup();
            showToast(`Saved DB snapshot: ${res.backup.filename}`);
            return res.backup;
          }}
          onDownloadBackup={async (filename) => {
            try {
              const blob = await client().downloadBackupBlob(filename);
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = filename;
              document.body.appendChild(a);
              a.click();
              a.remove();
              window.setTimeout(() => URL.revokeObjectURL(url), 5000);
              showToast(`Downloaded ${filename}`);
            } catch (e) {
              showToast(`Download failed: ${e instanceof Error ? e.message : String(e)}`);
            }
          }}
          onOpenImport={(src) => setImportModalSource(src ?? "obsidian")}
          onOpenShortcuts={() => setShortcutsOpen(true)}
        />
      </Show>

      <Show when={publishModalPage()}>
        {(page) => (
          <Show when={workspace()}>
            {(ws) => (
              <Loading fallback={null}>
                <PublishSiteModal
                  page={page()}
                  allNodes={nonTemplateNodes()}
                  onClose={() => setPublishNodeId(null)}
                  onGetShare={() => client().getPageShare(ws().id, page().id)}
                  onSaveShare={(patch) => client().upsertPageShare(ws().id, page().id, patch)}
                  onRevokeShare={async () => {
                    await client().revokePageShare(ws().id, page().id);
                  }}
                  onPushRemote={() => client().pushPublishSite(ws().id, page().id)}
                  publicUrlFor={(cfg) => client().publicSiteUrl(cfg)}
                  exportUrl={client().publishExportUrl(ws().id, page().id)}
                  askConfirm={askConfirm}
                  onToast={(msg) => showToast(msg)}
                  onChanged={() => void refreshAutoRemoteSites()}
                />
              </Loading>
            )}
          </Show>
        )}
      </Show>

      <Show when={runReportModal()}>
        {(rm) => (
          <Loading fallback={null}>
            <RunReportModal
              output={rm().output}
              container={rm().container}
              allNodes={nodes()}
              allBlocks={allBlocks()}
              formsByModel={formsForScope(rm().container.id)}
              onClose={() => setRunReportModal(null)}
              onEditInStudio={() => {
                setStudioRequest(rm().output.id);
                openNode(rm().container);
                setSettingsSection("reports");
                setNodeSettingsId(rm().container.id);
              }}
              onDownloadPdf={
                workspace() && rm().output.id > 0
                  ? async (params) => {
                      const ws = workspace();
                      if (!ws) return;
                      showToast(`Generating PDF for “${rm().output.name}”…`, false, 30_000);
                      try {
                        const res = await client().renderReport(ws.id, rm().output.id, { params });
                        const { downloadFile } = await import("../exporting");
                        downloadFile(res.filename, res.bytes, res.mime);
                        showToast(
                          res.note
                            ? `Downloaded ${res.filename} (${res.note})`
                            : `Downloaded ${res.filename}`,
                          false,
                          4500,
                        );
                      } catch (e) {
                        const msg = e instanceof Error ? e.message : String(e);
                        showToast(`Could not render PDF (${msg}) — use Print to save as PDF`, false, 5000);
                      }
                    }
                  : undefined
              }
              onNotify={showToast}
            />
          </Loading>
        )}
      </Show>

      <Show when={blueprintModal() !== null}>
        <BlueprintModal
          blueprintText={blueprintModal() ?? ""}
          workspaceSlug={workspace()?.slug || "trackr-vault"}
          onClose={() => setBlueprintModal(null)}
          onNotify={showToast}
          onImportMarkdownNotes={async (notesToImport) => {
            const ws = workspace();
            const cur = currentPage();
            if (!ws || !cur || notesToImport.length === 0) return;
            const createdAll: TrackrNode[] = [];
            try {
              for (const note of notesToImport) {
                const created = await client().createNode(ws.id, {
                  title: note.title,
                  parent_id: cur.id,
                  body_md: note.body_md,
                  models: note.models,
                  props: note.props,
                });
                createdAll.push(created);
              }
              if (createdAll.length > 0) {
                setNodes((prev) => [...prev, ...createdAll]);
                setBlueprintModal(null);
                showToast(
                  `Imported ${createdAll.length} Markdown note${createdAll.length === 1 ? "" : "s"} into "${cur.title}"`,
                );
              }
            } catch (e) {
              if (createdAll.length > 0) {
                setNodes((prev) => [...prev, ...createdAll]);
              }
              showToast(`Import failed: ${e instanceof Error ? e.message : String(e)}`, false, 5000);
            }
          }}
        />
      </Show>
    </Loading>
  );
}
