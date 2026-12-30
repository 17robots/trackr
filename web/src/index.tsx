import { lazy } from "solid-js";
import { render } from "@solidjs/web";
import { App } from "./App";
import type { LoginKind } from "./LoginScreen";
import "./styles.css";
import { isLoopbackOrigin, savedTokenFor, saveServerToken, serverLabel, serverOrigin, takeHandoff } from "./servers";
import { applyAppearancePrefs, loadAppearancePrefs, loadLastSession, normalizeVaultUrl, pageVaultPrefix, VAULTS_STORAGE_KEY } from "./workspacePrefs";
import { isNarrowViewport } from "./app/mobile";
import { isMobileOfflineEnabled } from "./app/localVaults";
import { installUniformSelectDropdowns } from "./selectDropdown";

applyAppearancePrefs(loadAppearancePrefs());
installUniformSelectDropdowns();

const LoginScreen = lazy(() =>
  import("./LoginScreen").then((m) => ({ default: m.LoginScreen })),
);

const LOGIN_AUTOCOMPLETE_TOKENS = new Set([
  "username",
  "current-password",
  "new-password",
  "one-time-code",
]);

function markNoPasswordManager(el: Element) {
  const tag = el.tagName;
  if (tag === "FORM") {
    if (!el.hasAttribute("autocomplete")) el.setAttribute("autocomplete", "off");
    if (!el.hasAttribute("data-bwignore")) el.setAttribute("data-bwignore", "true");
    if (!el.hasAttribute("data-1p-ignore")) el.setAttribute("data-1p-ignore", "true");
    if (!el.hasAttribute("data-lpignore")) el.setAttribute("data-lpignore", "true");
    return;
  }
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    if (tag === "INPUT") {
      const type = (el.getAttribute("type") || "").toLowerCase();
      if (
        type === "checkbox" ||
        type === "radio" ||
        type === "hidden" ||
        type === "file" ||
        type === "password"
      ) {
        return;
      }
      const ac = (el.getAttribute("autocomplete") || "").trim().toLowerCase();
      if (ac && ac.split(/\s+/).some((tok) => LOGIN_AUTOCOMPLETE_TOKENS.has(tok))) {
        return;
      }
    }
    if (!el.hasAttribute("autocomplete")) el.setAttribute("autocomplete", "off");
    if (!el.hasAttribute("data-1p-ignore")) el.setAttribute("data-1p-ignore", "true");
    if (!el.hasAttribute("data-lpignore")) el.setAttribute("data-lpignore", "true");
    if (!el.hasAttribute("data-bwignore")) el.setAttribute("data-bwignore", "true");
    if (!el.hasAttribute("data-protonpass-ignore")) {
      el.setAttribute("data-protonpass-ignore", "true");
    }
    if (!el.hasAttribute("data-form-type")) el.setAttribute("data-form-type", "other");
  }
}

function applyNoPasswordManagerTree(node: Node) {
  if (node instanceof Element) {
    markNoPasswordManager(node);
    if (node.childElementCount === 0) return;
    const descendants = node.querySelectorAll("form, input, textarea, select");
    for (let i = 0; i < descendants.length; i += 1) {
      markNoPasswordManager(descendants[i]);
    }
  } else if (node instanceof DocumentFragment) {
    const descendants = node.querySelectorAll("form, input, textarea, select");
    for (let i = 0; i < descendants.length; i += 1) {
      markNoPasswordManager(descendants[i]);
    }
  }
}

function installPreInsertionNoPasswordManagerHooks() {
  if (window.__trackrNoPwHooksInstalled) return;
  window.__trackrNoPwHooksInstalled = true;

  // Stamp SolidJS template roots once before their first clone/import so every
  // cloned <input>/<textarea>/<select>/<form> ALREADY has data-bwignore BEFORE
  // it is ever inserted into the DOM (beating extension document_start observers!).
  const stampedTemplates = new WeakSet<Node>();

  const origCloneNode = Node.prototype.cloneNode;
  Node.prototype.cloneNode = function (deep?: boolean) {
    if (deep && (this.nodeType === 1 || this.nodeType === 11) && !stampedTemplates.has(this)) {
      stampedTemplates.add(this);
      applyNoPasswordManagerTree(this);
    }
    return origCloneNode.call(this, deep);
  };

  const origImportNode = Document.prototype.importNode;
  Document.prototype.importNode = function <T extends Node>(node: T, deep?: boolean): T {
    if (deep && (node.nodeType === 1 || node.nodeType === 11) && !stampedTemplates.has(node)) {
      stampedTemplates.add(node);
      applyNoPasswordManagerTree(node);
    }
    return origImportNode.call(this, node, deep) as T;
  };

  const origCreateElement = Document.prototype.createElement;
  Document.prototype.createElement = function (
    this: Document,
    tagName: string,
    options?: ElementCreationOptions,
  ): HTMLElement {
    const el = origCreateElement.call(this, tagName, options);
    const low = tagName.toLowerCase();
    if (low === "input" || low === "textarea" || low === "select" || low === "form") {
      markNoPasswordManager(el);
    }
    return el;
  } as typeof Document.prototype.createElement;
}

function suppressPasswordManagers(rootEl: HTMLElement) {
  // Desktop browser password-manager extensions (Bitwarden, 1Password, ProtonPass)
  // do not run on touch-only mobile browsers; skipping the global MutationObserver
  // and cloneNode hooks keeps CodeMirror/SolidJS renders snappy on phones.
  if (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: coarse)").matches &&
    !window.matchMedia("(any-pointer: fine)").matches
  ) {
    return;
  }
  installPreInsertionNoPasswordManagerHooks();
  applyNoPasswordManagerTree(rootEl);

  // Pre-insertion template hooks (cloneNode/importNode/createElement) plus
  // focusin cover every form control without a root subtree MutationObserver.
  rootEl.addEventListener(
    "focusin",
    (e) => {
      if (e.target instanceof Element) markNoPasswordManager(e.target);
    },
    true,
  );
}

/**
 * A page opened from another server's switcher carries a session token in
 * its fragment (#trackr-token=...). Strip it from the address before anything
 * else, then turn it into this server's session cookie, unless this browser
 * is already signed in here: a crafted link must not swap an existing session.
 */
async function adoptHandoff() {
  const handoff = takeHandoff(window.location.hash);
  if (!handoff) return;
  // Strip #trackr-token= / #trackr-home= from the URL immediately before any async work.
  window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}${handoff.rest}`);
  // Only auto-adopt #trackr-home= if it is a loopback origin or already in the saved vault list.
  if (handoff.home && handoff.home !== window.location.origin) {
    try {
      const raw = JSON.parse(localStorage.getItem(VAULTS_STORAGE_KEY) ?? "[]") as { label?: string; url?: string }[];
      const list = Array.isArray(raw) ? raw : [];
      const alreadyKnown = list.some((v) => serverOrigin(v?.url ?? "") === handoff.home);
      if (!alreadyKnown && isLoopbackOrigin(handoff.home)) {
        list.push({ label: serverLabel(handoff.home), url: handoff.home });
        localStorage.setItem(VAULTS_STORAGE_KEY, JSON.stringify(list));
      }
    } catch {
      // ignore storage errors
    }
  }
  if (!handoff.token) return;
  try {
    const meta = (await (await fetch("/api/v1/meta", { cache: "no-store" })).json()) as { user?: unknown };
    if (meta.user) return;
    await fetch("/api/v1/auth/session", { method: "POST", headers: { Authorization: `Bearer ${handoff.token}` } });
  } catch {
    // The sign-in form covers a handoff that didn't take.
  }
}

/** Which login this server wants first, or null when the app may open.
 *  Probes `/api/v1/bootstrap` directly so the initial boot needs only 1 RTT
 *  (collapsing `/meta?_live=1` + `/bootstrap`), falling back to `/meta?_live=1`
 *  on older servers, and returning immediately when offline so IndexedDB paints at frame 0. */
async function needsLogin(): Promise<LoginKind | null> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return null;
  }
  const prefix = pageVaultPrefix();
  const baseUrl = normalizeVaultUrl(prefix || window.location.origin);
  const lastSession = loadLastSession();
  const preferredWsId =
    lastSession && normalizeVaultUrl(lastSession.url) === baseUrl
      ? lastSession.workspaceId
      : undefined;
  const includeBodies: "1" | "0" | "auto" = isMobileOfflineEnabled(baseUrl)
    ? "1"
    : isNarrowViewport()
      ? "0"
      : "auto";
  const bootParams = new URLSearchParams();
  if (preferredWsId !== undefined && preferredWsId > 0) bootParams.set("ws", String(preferredWsId));
  bootParams.set("include_bodies", includeBodies);
  const bootUrl = `${prefix}/api/v1/bootstrap?${bootParams.toString()}`;
  const metaUrl = `${prefix}/api/v1/meta?_live=1`;

  const probe = async () => {
    const bootRes = await fetch(bootUrl, { cache: "no-store" });
    if (bootRes.status === 404) {
      return { res: await fetch(metaUrl, { cache: "no-store" }), isBootstrap: false };
    }
    return { res: bootRes, isBootstrap: true };
  };

  const stashSuccess = async (res: Response, isBootstrap: boolean) => {
    if (!res.ok) return;
    const payload = await res.json().catch(() => null);
    if (!payload) return;
    if (isBootstrap) {
      window.__trackrBootBootstrap = {
        url: baseUrl,
        wsId: preferredWsId,
        includeBodies,
        data: payload,
      };
      window.__trackrBootMeta = {
        version: payload.version,
        workspaces: payload.workspaces,
        ...(payload.user ? { user: payload.user } : {}),
      };
    } else {
      window.__trackrBootMeta = payload;
    }
  };

  try {
    let { res, isBootstrap } = await probe();
    if (res.status === 401) {
      // If the browser/WebView/PWA cleared its session cookie across restarts,
      // silently restore it from this origin's saved session token before prompting.
      const saved = savedTokenFor(window.location.origin);
      if (saved && saved.startsWith("trs_")) {
        const adopted = await fetch("/api/v1/auth/session", {
          method: "POST",
          headers: { Authorization: `Bearer ${saved}` },
        }).catch(() => null);
        if (adopted?.ok) {
          ({ res, isBootstrap } = await probe());
          if (res.status !== 401) {
            await stashSuccess(res, isBootstrap);
            return null;
          }
        } else if (adopted && adopted.status === 401) {
          saveServerToken(window.location.origin, "");
        }
      }
    }
    if (res.status !== 401) {
      await stashSuccess(res, isBootstrap);
      return null;
    }
    const body = (await res.json().catch(() => ({}))) as { login?: unknown };
    if (body.login === "account" || body.login === "setup") return body.login;
    return "token";
  } catch {
    return null;
  }
}

const root = document.getElementById("root");
if (root) {
  if (
    import.meta.env.PROD &&
    typeof navigator !== "undefined" &&
    !navigator.webdriver &&
    "serviceWorker" in navigator &&
    (window.location.protocol === "https:" ||
      window.location.hostname === "127.0.0.1" ||
      window.location.hostname === "localhost")
  ) {
    navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  }
  void adoptHandoff().then(() => {
    const prefix = pageVaultPrefix();
    const baseUrl = normalizeVaultUrl(prefix || window.location.origin);
    const lastSession = loadLastSession();
    const hasWarmSession =
      (typeof navigator !== "undefined" && navigator.onLine === false) ||
      Boolean(lastSession && normalizeVaultUrl(lastSession.url) === baseUrl);

    let disposeMounted: (() => void) | null = null;
    const mountApp = () => {
      // Break the serial editor waterfall: prefetch CodeMirror + MarkdownEditor in parallel
      // with IndexedDB hydration and network delta sync.
      void import("./MarkdownEditor").catch(() => undefined);
      disposeMounted = render(() => <App />, root);
    };
    const mountLogin = (kind: LoginKind) => {
      if (disposeMounted) {
        disposeMounted();
        disposeMounted = null;
      }
      root.textContent = "";
      disposeMounted = render(() => <LoginScreen kind={kind} />, root);
    };

    if (hasWarmSession) {
      // Returning user or offline: mount <App /> at frame 0 so IndexedDB paints immediately
      // and vaultConnection catches up via Delta-on-Boot. If the server rejects auth (401),
      // swap cleanly to <LoginScreen /> after caches are purged.
      const onAuthRequired = () => {
        window.removeEventListener("trackr:auth-required", onAuthRequired);
        void needsLogin().then((login) => {
          mountLogin(login ?? "token");
        });
      };
      window.addEventListener("trackr:auth-required", onAuthRequired);
      suppressPasswordManagers(root);
      mountApp();
      return;
    }

    void needsLogin().then((login) => {
      if (!login) suppressPasswordManagers(root);
      if (login) mountLogin(login);
      else mountApp();
    });
  });
}
