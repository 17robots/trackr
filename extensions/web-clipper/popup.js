const DEFAULT_SERVER = "http://127.0.0.1:7331";

const $ = (id) => document.getElementById(id);
const settingsPanel = $("settings-panel");
const serverUrlInput = $("server-url");
const apiTokenInput = $("api-token");
const statusBox = $("status");
const clipTitleInput = $("clip-title");
const clipLocationSelect = $("clip-location");
const clipModeSelect = $("clip-mode");
const clipNotesInput = $("clip-notes");
const submitBtn = $("submit-btn");

let activeWorkspaceId = null;
let activeTabUrl = "";
let extractedMarkdown = "";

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
  return String(s).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

async function loadSettings() {
  const res = await chrome.storage.local.get(["serverUrl", "apiToken", "lastLocation"]);
  const serverUrl = (res.serverUrl || DEFAULT_SERVER).replace(/\/+$/, "");
  const apiToken = res.apiToken || "";
  serverUrlInput.value = serverUrl;
  apiTokenInput.value = apiToken;
  return { serverUrl, apiToken, lastLocation: res.lastLocation || "root" };
}

function authHeaders(token) {
  const h = { "Content-Type": "application/json" };
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

async function fetchBootstrap(serverUrl, apiToken, lastLocation) {
  clearStatus();
  const r = await fetch(`${serverUrl}/api/v1/bootstrap?include_bodies=0`, {
    headers: authHeaders(apiToken),
  });
  if (!r.ok) {
    throw new Error(`Trackr server returned ${r.status}`);
  }
  const data = await r.json();
  activeWorkspaceId = data.workspace_id || data.workspaces?.[0]?.id || 1;
  const wsName = data.workspaces?.find((w) => w.id === activeWorkspaceId)?.name || "Workspace";

  clipLocationSelect.innerHTML = "";
  const rootOpt = document.createElement("option");
  rootOpt.value = "root";
  rootOpt.textContent = `${wsName} (Top level)`;
  clipLocationSelect.appendChild(rootOpt);

  const blocks = (data.blocks || []).filter((b) => b.kind === "collection");
  if (blocks.length > 0) {
    const cg = document.createElement("optgroup");
    cg.label = "Collections";
    for (const blk of blocks) {
      const m = /title\s*=\s*"([^"]+)"/.exec(blk.config_dcf || "");
      const label = m?.[1] || `Collection #${blk.id}`;
      const opt = document.createElement("option");
      opt.value = `col:${blk.id}`;
      opt.textContent = `⊞ ${label}`;
      cg.appendChild(opt);
    }
    clipLocationSelect.appendChild(cg);
  }

  const pages = (data.nodes || []).filter((n) => !n.props?._trashed && !n.props?._page_template).slice(0, 120);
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

  if ([...clipLocationSelect.options].some((o) => o.value === lastLocation)) {
    clipLocationSelect.value = lastLocation;
  }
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
        const sel = window.getSelection()?.toString()?.trim();
        if (sel) return { kind: "selection", text: sel };
        const root = document.querySelector("article, main") || document.body;
        const blocks = [];
        root.querySelectorAll("h1, h2, h3, p, li, blockquote, pre").forEach((el) => {
          const t = (el.innerText || "").trim();
          if (!t || t.length < 3) return;
          const tag = el.tagName.toLowerCase();
          if (tag === "h1") blocks.push(`# ${t}`);
          else if (tag === "h2") blocks.push(`## ${t}`);
          else if (tag === "h3") blocks.push(`### ${t}`);
          else if (tag === "li") blocks.push(`- ${t}`);
          else if (tag === "blockquote") blocks.push(`> ${t}`);
          else if (tag === "pre") blocks.push("```\n" + t + "\n```");
          else blocks.push(t);
        });
        return { kind: "article", text: blocks.slice(0, 60).join("\n\n").slice(0, 20000) };
      },
    });
    extractedMarkdown = results?.[0]?.result?.text || "";
    if (extractedMarkdown && clipModeSelect.value !== "bookmark") {
      clipNotesInput.value = extractedMarkdown;
    }
  } catch {
    // Restricted browser pages (chrome://, about:, etc.) simply clip URL + title.
  }
}

$("toggle-settings").addEventListener("click", () => {
  settingsPanel.classList.toggle("hidden");
});

$("save-settings").addEventListener("click", async () => {
  const serverUrl = (serverUrlInput.value.trim() || DEFAULT_SERVER).replace(/\/+$/, "");
  const apiToken = apiTokenInput.value.trim();
  await chrome.storage.local.set({ serverUrl, apiToken });
  try {
    await fetchBootstrap(serverUrl, apiToken, clipLocationSelect.value);
    settingsPanel.classList.add("hidden");
    setStatus("ok", "Connected to Trackr.");
  } catch (err) {
    setStatus("err", escapeHtml(err instanceof Error ? err.message : String(err)));
  }
});

clipModeSelect.addEventListener("change", () => {
  if (clipModeSelect.value === "bookmark") {
    clipNotesInput.value = "";
  } else if (extractedMarkdown) {
    clipNotesInput.value = extractedMarkdown;
  }
});

$("clip-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const title = clipTitleInput.value.trim();
  if (!title) return;
  submitBtn.disabled = true;
  clearStatus();
  try {
    const { serverUrl, apiToken } = await loadSettings();
    if (!activeWorkspaceId) {
      await fetchBootstrap(serverUrl, apiToken, clipLocationSelect.value);
    }
    const loc = clipLocationSelect.value;
    await chrome.storage.local.set({ lastLocation: loc });

    const noteText = clipNotesInput.value.trim();
    const parts = [];
    if (activeTabUrl) parts.push(`Source: ${activeTabUrl}`);
    if (noteText) parts.push(noteText);
    const body_md = parts.join("\n\n");

    const payload = {
      title,
      body_md,
      props: activeTabUrl ? { URL: activeTabUrl } : {},
    };
    if (loc.startsWith("col:")) {
      payload.collection_block = Number(loc.slice(4));
    } else if (loc.startsWith("page:")) {
      payload.parent_id = Number(loc.slice(5));
    }

    const res = await fetch(`${serverUrl}/api/v1/workspaces/${activeWorkspaceId}/nodes`, {
      method: "POST",
      headers: authHeaders(apiToken),
      body: JSON.stringify(payload),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || `Failed (${res.status})`);
    const createdId = out.node?.id || out.id;
    const openHref = createdId ? `${serverUrl}/#node=${createdId}` : serverUrl;
    setStatus("ok", `Saved! <a href="${escapeHtml(openHref)}" target="_blank" rel="noopener">Open in Trackr ↗</a>`);
  } catch (err) {
    setStatus("err", escapeHtml(err instanceof Error ? err.message : String(err)));
  } finally {
    submitBtn.disabled = false;
  }
});

(async () => {
  const cfg = await loadSettings();
  await inspectActiveTab();
  try {
    await fetchBootstrap(cfg.serverUrl, cfg.apiToken, cfg.lastLocation);
  } catch (err) {
    settingsPanel.classList.remove("hidden");
    setStatus("err", `Could not reach ${escapeHtml(cfg.serverUrl)}: ${escapeHtml(err instanceof Error ? err.message : String(err))}`);
  }
})();
