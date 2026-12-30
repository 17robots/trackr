const Core = globalThis.TrackrClipperCore;

const $ = (id) => document.getElementById(id);
const settingsPanel = $("settings-panel");
const serverUrlInput = $("server-url");
const apiTokenInput = $("api-token");
const statusBox = $("status");
const duplicateBanner = $("duplicate-banner");
const duplicateTitleEl = $("duplicate-title");
const duplicateOpenLink = $("duplicate-open");
const duplicateAppendBtn = $("duplicate-append");
const vaultField = $("vault-field");
const clipVaultSelect = $("clip-vault");
const workspaceField = $("workspace-field");
const clipWorkspaceSelect = $("clip-workspace");
const clipForm = $("clip-form");
const clipTitleInput = $("clip-title");
const clipLocationSelect = $("clip-location");
const clipTemplateSelect = $("clip-template");
const clipModelSelect = $("clip-model");
const clipTagsInput = $("clip-tags");
const clipModeSelect = $("clip-mode");
const clipNotesInput = $("clip-notes");
const submitBtn = $("submit-btn");
const shortcutHint = $("shortcut-hint");

let activeOriginUrl = Core.DEFAULT_SERVER;
let activeApiPrefix = Core.DEFAULT_SERVER;
let activeVaultId = null;
let activeWorkspaceId = null;
let activeTabUrl = "";
let extractedMarkdown = "";
let currentNodes = [];
let currentTemplatesNodeId = null;
let duplicateNode = null;

if (shortcutHint && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || "")) {
  shortcutHint.textContent = "⌘↵";
}

function setStatus(kind, html) {
  statusBox.className = `status ${kind}`;
  statusBox.innerHTML = html;
  statusBox.classList.remove("hidden");
}

function clearStatus() {
  statusBox.classList.add("hidden");
  statusBox.textContent = "";
}

function escapeHtml(s) {
  return String(s).replace(
    /[&<>"']/g,
    (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch],
  );
}

function authHeaders(token) {
  const h = { "Content-Type": "application/json" };
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

async function loadSettings() {
  const res = await chrome.storage.local.get([
    "serverUrl",
    "apiToken",
    "lastVaultId",
    "lastWorkspaceId",
    "lastLocation",
  ]);
  const serverUrl = Core.normalizeBaseUrl(res.serverUrl || Core.DEFAULT_SERVER);
  const apiToken = (res.apiToken || "").trim();
  serverUrlInput.value = serverUrl;
  apiTokenInput.value = apiToken;
  return {
    serverUrl,
    apiToken,
    lastVaultId: res.lastVaultId || null,
    lastWorkspaceId: res.lastWorkspaceId ? Number(res.lastWorkspaceId) : null,
    lastLocation: res.lastLocation || "root",
  };
}

function refreshDuplicateBanner() {
  duplicateNode = Core.findDuplicateUrlNode(currentNodes, activeTabUrl, currentTemplatesNodeId);
  if (!duplicateNode) {
    duplicateBanner.classList.add("hidden");
    duplicateTitleEl.textContent = "";
    duplicateOpenLink.href = "#";
    return;
  }
  duplicateTitleEl.textContent = duplicateNode.title || `Page #${duplicateNode.id}`;
  duplicateOpenLink.href = Core.buildNodeDeepLink(activeApiPrefix, duplicateNode.id);
  duplicateBanner.classList.remove("hidden");
}

function populateVaultSelector(vaults, selectedVaultId) {
  clipVaultSelect.innerHTML = "";
  if (!vaults || vaults.length === 0) {
    vaultField.classList.add("hidden");
    return;
  }
  for (const v of vaults) {
    const opt = document.createElement("option");
    opt.value = v.id;
    opt.textContent = v.title;
    clipVaultSelect.appendChild(opt);
  }
  if (selectedVaultId && vaults.some((v) => v.id === selectedVaultId)) {
    clipVaultSelect.value = selectedVaultId;
  }
  vaultField.classList.remove("hidden");
}

function populateWorkspaceSelector(workspaces, selectedWsId) {
  clipWorkspaceSelect.innerHTML = "";
  if (!workspaces || workspaces.length <= 1) {
    workspaceField.classList.add("hidden");
    return;
  }
  for (const ws of workspaces) {
    const opt = document.createElement("option");
    opt.value = String(ws.id);
    opt.textContent = ws.name || `Workspace #${ws.id}`;
    clipWorkspaceSelect.appendChild(opt);
  }
  if (selectedWsId && workspaces.some((w) => w.id === selectedWsId)) {
    clipWorkspaceSelect.value = String(selectedWsId);
  }
  workspaceField.classList.remove("hidden");
}

function populateTemplates(nodes, templatesNodeId) {
  const prev = clipTemplateSelect.value;
  clipTemplateSelect.innerHTML = "";
  const noneOpt = document.createElement("option");
  noneOpt.value = "";
  noneOpt.textContent = "None";
  clipTemplateSelect.appendChild(noneOpt);

  const templates = Core.collectTemplates(nodes, templatesNodeId);
  for (const tpl of templates) {
    const opt = document.createElement("option");
    opt.value = String(tpl.id);
    opt.textContent = tpl.label;
    clipTemplateSelect.appendChild(opt);
  }
  if (prev && [...clipTemplateSelect.options].some((o) => o.value === prev)) {
    clipTemplateSelect.value = prev;
  }
}

function populateModels(models) {
  const prev = clipModelSelect.value;
  clipModelSelect.innerHTML = "";
  const noneOpt = document.createElement("option");
  noneOpt.value = "";
  noneOpt.textContent = "None";
  clipModelSelect.appendChild(noneOpt);

  const globalModels = Core.collectWorkspaceModels(models);
  for (const m of globalModels) {
    const opt = document.createElement("option");
    opt.value = m.name;
    opt.textContent = m.label;
    clipModelSelect.appendChild(opt);
  }
  if (prev && [...clipModelSelect.options].some((o) => o.value === prev)) {
    clipModelSelect.value = prev;
  }
}

async function fetchWorkspaceBootstrap(apiPrefix, apiToken, preferredWsId, lastLocation) {
  clearStatus();
  const bootUrl = Core.buildWorkspaceBootstrapUrl(apiPrefix, preferredWsId);
  const r = await fetch(bootUrl, {
    headers: authHeaders(apiToken),
  });
  if (!r.ok) {
    const errBody = await r.json().catch(() => ({}));
    const err = new Error(errBody.error || `Trackr server returned ${r.status}`);
    err.status = r.status;
    throw err;
  }
  const data = await r.json();
  const workspaces = Array.isArray(data.workspaces) ? data.workspaces : [];
  activeWorkspaceId = data.workspace_id || workspaces[0]?.id || 1;
  const activeWs = workspaces.find((w) => w.id === activeWorkspaceId) || workspaces[0] || null;
  const wsName = activeWs?.name || "Workspace";

  populateWorkspaceSelector(workspaces, activeWorkspaceId);

  currentNodes = Array.isArray(data.nodes) ? data.nodes : [];
  currentTemplatesNodeId = Core.extractTemplatesNodeId(activeWs?.settings_dcf || "");

  clipLocationSelect.innerHTML = "";
  const rootOpt = document.createElement("option");
  rootOpt.value = "root";
  rootOpt.textContent = `${wsName} (Inbox / Top level)`;
  clipLocationSelect.appendChild(rootOpt);

  const today = Core.todayIsoDate();
  const dailyOpt = document.createElement("option");
  dailyOpt.value = "daily";
  dailyOpt.textContent = `📅 Today's Daily Note (${today})`;
  clipLocationSelect.appendChild(dailyOpt);

  const collections = Core.extractCollectionBlocks(data.blocks || []);
  if (collections.length > 0) {
    const cg = document.createElement("optgroup");
    cg.label = "Collections";
    for (const col of collections) {
      const opt = document.createElement("option");
      opt.value = `col:${col.id}`;
      opt.textContent = `⊞ ${col.title}`;
      cg.appendChild(opt);
    }
    clipLocationSelect.appendChild(cg);
  }

  const pages = Core.filterDestinationPages(currentNodes, currentTemplatesNodeId).slice(0, 160);
  if (pages.length > 0) {
    const pg = document.createElement("optgroup");
    pg.label = "Pages";
    for (const p of pages) {
      const opt = document.createElement("option");
      opt.value = `page:${p.id}`;
      opt.textContent = p.title || "Untitled";
      pg.appendChild(opt);
    }
    clipLocationSelect.appendChild(pg);
  }

  if (lastLocation && [...clipLocationSelect.options].some((o) => o.value === lastLocation)) {
    clipLocationSelect.value = lastLocation;
  }

  populateTemplates(currentNodes, currentTemplatesNodeId);
  populateModels(data.models || []);
  refreshDuplicateBanner();
}

async function connectToServer(cfg, overrides) {
  const opts = overrides || {};
  const probe = await Core.probeTrackrServer(cfg.serverUrl, {
    headers: authHeaders(cfg.apiToken),
    savedVaultId: opts.vaultId !== undefined ? opts.vaultId : cfg.lastVaultId,
  });

  activeOriginUrl = probe.originUrl;
  activeVaultId = probe.multiVault ? probe.selectedVaultId : null;
  activeApiPrefix = probe.apiPrefix;

  populateVaultSelector(probe.multiVault ? probe.vaults : [], activeVaultId);

  if (probe.multiVault && !activeVaultId) {
    throw new Error("No vaults found on this Trackr server.");
  }

  await fetchWorkspaceBootstrap(
    activeApiPrefix,
    cfg.apiToken,
    opts.workspaceId !== undefined ? opts.workspaceId : cfg.lastWorkspaceId,
    opts.location !== undefined ? opts.location : cfg.lastLocation,
  );
}

async function inspectActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  activeTabUrl = tab.url || "";
  clipTitleInput.value = tab.title || activeTabUrl || "Web Clip";
  if (!tab.id || !/^https?:\/\//i.test(activeTabUrl)) return;

  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const baseUrl = document.baseURI || window.location.href;
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0 && sel.toString().trim()) {
          const box = document.createElement("div");
          for (let i = 0; i < sel.rangeCount; i++) {
            box.appendChild(sel.getRangeAt(i).cloneContents());
          }
          return {
            kind: "selection",
            html: box.innerHTML.slice(0, 120000),
            text: sel.toString().trim(),
            baseUrl,
          };
        }
        const root = document.querySelector("article, main, [role='main']") || document.body;
        if (!root) return { kind: "article", html: "", text: "", baseUrl };
        const clone = root.cloneNode(true);
        clone
          .querySelectorAll("script, style, noscript, template, nav, footer, aside, [aria-hidden='true']")
          .forEach((el) => el.remove());
        return {
          kind: "article",
          html: (clone.innerHTML || "").slice(0, 200000),
          text: "",
          baseUrl,
        };
      },
    });
    const res = results?.[0]?.result;
    if (res) {
      const converted = res.html ? Core.htmlToMarkdown(res.html, res.baseUrl || activeTabUrl) : "";
      extractedMarkdown = converted || res.text || "";
      if (extractedMarkdown && clipModeSelect.value !== "bookmark") {
        clipNotesInput.value = extractedMarkdown;
      }
    }
  } catch {
    // Restricted browser pages (chrome://, about:, etc.) simply clip URL + title.
  }
}

async function apiJson(path, init, apiToken) {
  const res = await fetch(Core.buildApiUrl(activeApiPrefix, path), {
    ...init,
    headers: {
      ...authHeaders(apiToken),
      ...(init?.headers || {}),
    },
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(out.error || `Failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return out;
}

function showFormattedError(err, hasToken) {
  const status = typeof err?.status === "number" ? err.status : 0;
  const rawMsg = err instanceof Error ? err.message : String(err);
  if (status === 401 || status === 403) {
    settingsPanel.classList.remove("hidden");
  }
  setStatus("err", escapeHtml(Core.formatApiError(status, rawMsg, hasToken)));
}

async function createPageWithOptionalTemplate(wsId, payload, clipBody, apiToken) {
  const templateId = Number(payload.template || 0);
  const createPayload = { ...payload };
  if (templateId > 0 && clipBody) {
    // Leave body_md empty on creation so Trackr copies the template's body and blocks,
    // then append the clipped Markdown cleanly via PATCH.
    createPayload.body_md = "";
  }
  const created = await apiJson(
    `/api/v1/workspaces/${wsId}/nodes`,
    {
      method: "POST",
      body: JSON.stringify(createPayload),
    },
    apiToken,
  );
  const createdNode = created.node || created;
  const createdId = createdNode?.id;
  if (templateId > 0 && clipBody && createdId) {
    const combined = Core.appendMarkdown(createdNode.body_md || "", clipBody);
    await apiJson(
      `/api/v1/workspaces/${wsId}/nodes/${createdId}`,
      {
        method: "PATCH",
        body: JSON.stringify({ body_md: combined }),
      },
      apiToken,
    );
  }
  return createdNode;
}

$("toggle-settings").addEventListener("click", () => {
  settingsPanel.classList.toggle("hidden");
});

$("save-settings").addEventListener("click", async () => {
  const serverUrl = Core.normalizeBaseUrl(serverUrlInput.value || Core.DEFAULT_SERVER);
  const apiToken = apiTokenInput.value.trim();
  await chrome.storage.local.set({ serverUrl, apiToken });
  const cfg = await loadSettings();
  try {
    await connectToServer(cfg, { location: clipLocationSelect.value });
    settingsPanel.classList.add("hidden");
    setStatus("ok", "Connected to Trackr.");
  } catch (err) {
    showFormattedError(err, Boolean(apiToken));
  }
});

clipVaultSelect.addEventListener("change", async () => {
  const nextVault = clipVaultSelect.value || null;
  activeVaultId = nextVault;
  activeApiPrefix = Core.resolveVaultApiPrefix(activeOriginUrl, nextVault);
  await chrome.storage.local.set({ lastVaultId: nextVault, lastWorkspaceId: null });
  const cfg = await loadSettings();
  try {
    await fetchWorkspaceBootstrap(activeApiPrefix, cfg.apiToken, null, cfg.lastLocation);
  } catch (err) {
    showFormattedError(err, Boolean(cfg.apiToken));
  }
});

clipWorkspaceSelect.addEventListener("change", async () => {
  const nextWs = Number(clipWorkspaceSelect.value) || null;
  await chrome.storage.local.set({ lastWorkspaceId: nextWs });
  const cfg = await loadSettings();
  try {
    await fetchWorkspaceBootstrap(activeApiPrefix, cfg.apiToken, nextWs, clipLocationSelect.value);
  } catch (err) {
    showFormattedError(err, Boolean(cfg.apiToken));
  }
});

clipModeSelect.addEventListener("change", () => {
  if (clipModeSelect.value === "bookmark") {
    clipNotesInput.value = "";
  } else if (extractedMarkdown) {
    clipNotesInput.value = extractedMarkdown;
  }
});

duplicateAppendBtn.addEventListener("click", async () => {
  if (!duplicateNode || !activeWorkspaceId) return;
  const noteText = clipNotesInput.value.trim();
  const tags = Core.parseTags(clipTagsInput.value);
  if (!noteText && tags.length === 0) {
    setStatus("err", "Add notes or tags to append to the existing page.");
    return;
  }
  duplicateAppendBtn.disabled = true;
  submitBtn.disabled = true;
  clearStatus();
  const cfg = await loadSettings();
  try {
    const existing = await apiJson(
      `/api/v1/workspaces/${activeWorkspaceId}/nodes/${duplicateNode.id}`,
      { method: "GET" },
      cfg.apiToken,
    );
    const patch = {};
    if (noteText) {
      patch.body_md = Core.appendMarkdown(existing.body_md || "", noteText);
    }
    if (tags.length > 0) {
      const mergedTags = Core.mergeTagsProps(existing.props?.tags || "", tags);
      patch.props = { tags: mergedTags };
    }
    await apiJson(
      `/api/v1/workspaces/${activeWorkspaceId}/nodes/${duplicateNode.id}`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      },
      cfg.apiToken,
    );
    const openHref = Core.buildNodeDeepLink(activeApiPrefix, duplicateNode.id);
    setStatus(
      "ok",
      `Appended to existing page! <a href="${escapeHtml(openHref)}" target="_blank" rel="noopener">Open in Trackr ↗</a>`,
    );
  } catch (err) {
    showFormattedError(err, Boolean(cfg.apiToken));
  } finally {
    duplicateAppendBtn.disabled = false;
    submitBtn.disabled = false;
  }
});

clipForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const title = clipTitleInput.value.trim();
  if (!title) return;
  submitBtn.disabled = true;
  clearStatus();
  const cfg = await loadSettings();
  try {
    if (!activeWorkspaceId) {
      await connectToServer(cfg, { location: clipLocationSelect.value });
    }
    const loc = clipLocationSelect.value;
    await chrome.storage.local.set({
      lastLocation: loc,
      lastVaultId: activeVaultId,
      lastWorkspaceId: activeWorkspaceId,
    });

    const noteText = clipNotesInput.value.trim();
    const tags = Core.parseTags(clipTagsInput.value);
    const selectedTemplateId = Number(clipTemplateSelect.value) || 0;
    const selectedModel = clipModelSelect.value.trim();

    if (loc === "daily") {
      const today = Core.todayIsoDate();
      const dailySection = Core.buildDailyClipSection({
        title,
        url: activeTabUrl,
        notes: noteText,
        tags,
      });
      const existingDaily = Core.findDailyNoteNode(currentNodes, today, currentTemplatesNodeId);
      let targetId = null;

      if (existingDaily) {
        const fetched = await apiJson(
          `/api/v1/workspaces/${activeWorkspaceId}/nodes/${existingDaily.id}`,
          { method: "GET" },
          cfg.apiToken,
        );
        const patch = {
          body_md: Core.appendMarkdown(fetched.body_md || "", dailySection),
        };
        if (tags.length > 0) {
          patch.props = { tags: Core.mergeTagsProps(fetched.props?.tags || "", tags) };
        }
        await apiJson(
          `/api/v1/workspaces/${activeWorkspaceId}/nodes/${existingDaily.id}`,
          {
            method: "PATCH",
            body: JSON.stringify(patch),
          },
          cfg.apiToken,
        );
        targetId = existingDaily.id;
      } else {
        const dailyParent = Core.findDailyNotesParentNode(currentNodes, currentTemplatesNodeId);
        const props = { date: today };
        if (tags.length > 0) props.tags = Core.formatTagsProp(tags);
        const initialBody = selectedTemplateId > 0 ? dailySection : `# ${today}\n\n${dailySection}`;
        const payload = {
          title: today,
          body_md: initialBody,
          props,
        };
        if (dailyParent) payload.parent_id = dailyParent.id;
        if (selectedModel) payload.models = [selectedModel];
        if (selectedTemplateId > 0) payload.template = selectedTemplateId;
        const made = await createPageWithOptionalTemplate(
          activeWorkspaceId,
          payload,
          initialBody,
          cfg.apiToken,
        );
        targetId = made?.id;
        if (made?.id) currentNodes.push(made);
      }

      const openHref = Core.buildNodeDeepLink(activeApiPrefix, targetId);
      setStatus(
        "ok",
        `Appended to Daily Note (${escapeHtml(today)})! <a href="${escapeHtml(openHref)}" target="_blank" rel="noopener">Open in Trackr ↗</a>`,
      );
      return;
    }

    const clipBody = Core.buildClipMarkdown({ url: activeTabUrl, notes: noteText });
    const props = {};
    if (activeTabUrl) props.URL = activeTabUrl;
    if (tags.length > 0) props.tags = Core.formatTagsProp(tags);

    const payload = {
      title,
      body_md: clipBody,
      props,
    };
    if (selectedModel) payload.models = [selectedModel];
    if (selectedTemplateId > 0) payload.template = selectedTemplateId;
    if (loc.startsWith("col:")) {
      payload.collection_block = Number(loc.slice(4));
    } else if (loc.startsWith("page:")) {
      payload.parent_id = Number(loc.slice(5));
    }

    const made = await createPageWithOptionalTemplate(
      activeWorkspaceId,
      payload,
      clipBody,
      cfg.apiToken,
    );
    const createdId = made?.id;
    if (createdId) {
      currentNodes.push({
        id: createdId,
        title,
        parent_id: payload.parent_id ?? null,
        props,
      });
      refreshDuplicateBanner();
    }
    const openHref = Core.buildNodeDeepLink(activeApiPrefix, createdId);
    setStatus(
      "ok",
      `Saved! <a href="${escapeHtml(openHref)}" target="_blank" rel="noopener">Open in Trackr ↗</a>`,
    );
  } catch (err) {
    showFormattedError(err, Boolean(cfg.apiToken));
  } finally {
    submitBtn.disabled = false;
  }
});

document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !submitBtn.disabled) {
    e.preventDefault();
    clipForm.requestSubmit();
  }
});

(async () => {
  const cfg = await loadSettings();
  await inspectActiveTab();
  try {
    await connectToServer(cfg);
  } catch (err) {
    settingsPanel.classList.remove("hidden");
    showFormattedError(err, Boolean(cfg.apiToken));
  }
})();
