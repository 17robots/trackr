import { describe, expect, test } from "bun:test";
import {
  blockedByMixedContent,
  canCreateVaults,
  copiesByHome,
  handoffUrl,
  keepsCopies,
  newServerOrigin,
  vaultAccessOf,
  vaultAddress,
  isLoopbackOrigin,
  otherServers,
  savedServerLabel,
  serverLabel,
  serverOrigin,
  takeHandoff,
  takeInviteFromHash,
  vaultMarkers,
} from "../src/servers";
import { parseCaptureHash } from "../src/app/browserSync";

describe("switcher servers", () => {
  test("a vault address belongs to its server's origin", () => {
    expect(serverOrigin("http://127.0.0.1:7400/v/work")).toBe("http://127.0.0.1:7400");
    expect(serverOrigin("notes.example.com:8080/")).toBe("http://notes.example.com:8080");
    expect(serverOrigin("https://trackr.example.com")).toBe("https://trackr.example.com");
    expect(serverOrigin("")).toBe("");
  });

  test("only a loopback server is this computer", () => {
    expect(isLoopbackOrigin("http://127.0.0.1:7331")).toBe(true);
    expect(isLoopbackOrigin("http://localhost:9000")).toBe(true);
    expect(isLoopbackOrigin("http://[::1]:9000")).toBe(true);
    expect(isLoopbackOrigin("https://trackr.example.com")).toBe(false);
    expect(serverLabel("http://127.0.0.1:7331")).toBe("This computer");
    expect(serverLabel("https://trackr.example.com")).toBe("trackr.example.com");
    expect(savedServerLabel([{ label: "Desktop", url: "http://100.117.224.103:7331" }], "http://100.117.224.103:7331")).toBe("Desktop");
    expect(savedServerLabel([{ label: "Desktop", url: "http://100.117.224.103:7331" }], "http://127.0.0.1:7331")).toBe("This computer");
    expect(savedServerLabel([], "http://100.117.224.103:7331")).toBe("100.117.224.103:7331");
  });

  test("an https page can't call a plain http server, except this computer", () => {
    expect(blockedByMixedContent("https:", "http://notes.lan:7331")).toBe(true);
    expect(blockedByMixedContent("https:", "http://127.0.0.1:7331")).toBe(false);
    expect(blockedByMixedContent("https:", "https://notes.example.com")).toBe(false);
    expect(blockedByMixedContent("http:", "http://notes.lan:7331")).toBe(false);
  });

  test("other servers: one group per origin, the current one left out", () => {
    const list = otherServers(
      [
        { label: "Here", url: "http://127.0.0.1:7400/v/personal" },
        { label: "Work", url: "https://work.example.com/v/team" },
        { label: "Work again", url: "https://work.example.com" },
        { label: "Home", url: "http://home.lan:7331" },
      ],
      "http://127.0.0.1:7400",
    );
    expect(list).toEqual([
      { label: "Work", origin: "https://work.example.com" },
      { label: "Home", origin: "http://home.lan:7331" },
    ]);
  });

  test("the handoff puts the token and optional home origin in the fragment, never the query", () => {
    const url = handoffUrl("https://work.example.com", "/v/team", "trs_a/b");
    expect(url).toBe("https://work.example.com/v/team/#trackr-token=trs_a%2Fb");
    expect(new URL(url).search).toBe("");
    expect(handoffUrl("http://127.0.0.1:7400", "/v/work")).toBe("http://127.0.0.1:7400/v/work/");
    expect(handoffUrl("https://work.example.com", "/v/team", "trs_x", "http://127.0.0.1:27400")).toBe(
      "https://work.example.com/v/team/#trackr-token=trs_x&trackr-home=http%3A%2F%2F127.0.0.1%3A27400",
    );
  });

  test("the receiving page takes the token and home origin and keeps the rest of the fragment", () => {
    expect(takeHandoff("#trackr-token=trs_a%2Fb")).toEqual({ token: "trs_a/b", home: "", rest: "" });
    expect(takeHandoff("#node/12&trackr-token=trs_x")).toEqual({ token: "trs_x", home: "", rest: "#node/12" });
    expect(takeHandoff("#trackr-token=trs_x&trackr-home=http%3A%2F%2F127.0.0.1%3A27400")).toEqual({
      token: "trs_x",
      home: "http://127.0.0.1:27400",
      rest: "",
    });
    expect(takeHandoff("#node/12")).toBeNull();
    expect(takeHandoff("")).toBeNull();
    expect(takeInviteFromHash({ hash: "#invite=ab12cd34ef", pathname: "/v/personal/", search: "" })).toBe("ab12cd34ef");
    expect(takeInviteFromHash({ hash: "#node/12", pathname: "/v/personal/", search: "" })).toBe("");
  });

  test("New vault shows for accounts that may create vaults, and on an open local server", () => {
    const user = { id: 1, username: "ann", is_admin: false, can_create_vaults: true, mcp_allowed: false, disabled: false };
    expect(canCreateVaults({ mode: "vaults", accounts: true, user })).toBe(true);
    expect(canCreateVaults({ mode: "vaults", accounts: true, user: { ...user, can_create_vaults: false } })).toBe(false);
    expect(canCreateVaults({ mode: "vaults", accounts: true, user: null })).toBe(false);
    expect(canCreateVaults({ mode: "vaults", accounts: false, setup_needed: false })).toBe(true);
    expect(canCreateVaults({ mode: "vaults", accounts: false, setup_needed: true })).toBe(false);
    expect(canCreateVaults({ workspaces: [] })).toBe(false);
  });

  test("markers: offline copy, online, shared", () => {
    expect(vaultMarkers({ shared: true }, { thisComputer: false, offlineCopy: false })).toEqual({ offline: false, online: true, shared: true });
    expect(vaultMarkers({}, { thisComputer: true, offlineCopy: false })).toEqual({ offline: false, online: false, shared: false });
    expect(vaultMarkers({}, { thisComputer: true, offlineCopy: true })).toEqual({ offline: true, online: false, shared: false });
  });

  test("offline copies: where they can be kept, and finding a vault's copy", () => {
    const open = { mode: "vaults", accounts: false, setup_needed: false };
    expect(keepsCopies("http://127.0.0.1:7400", open)).toBe(true);
    expect(keepsCopies("https://trackr.example.com", open)).toBe(false);
    expect(keepsCopies("http://127.0.0.1:7400", { workspaces: [] })).toBe(false);
    expect(keepsCopies("http://127.0.0.1:7400", { mode: "vaults", accounts: true, user: null })).toBe(false);
    expect(vaultAddress("http://10.0.0.2:7400", "/v/work/")).toBe("http://10.0.0.2:7400/v/work");
    const copies = copiesByHome([
      { name: "personal", title: "Personal", path: "/v/personal" },
      { name: "work", title: "Work", path: "/v/work", copy_of: "http://10.0.0.2:7400/v/work/" },
    ]);
    expect(Object.keys(copies)).toEqual(["http://10.0.0.2:7400/v/work"]);
    expect(copies[vaultAddress("http://10.0.0.2:7400", "/v/work")]?.name).toBe("work");
  });

  test("a copy's access is its role on home", () => {
    const sync = { pending: 0, last_ok: 0, last_try: 0, error: "", conflicts: 0, refused: false, access: "viewer" };
    expect(vaultAccessOf({ role: "", copy_of: "http://h/v/x", sync })).toBe("viewer");
    expect(vaultAccessOf({ role: "viewer" })).toBe("viewer");
    expect(vaultAccessOf({ role: "owner" })).toBe("owner");
  });

  test("adding a server: one check for the switcher and settings", () => {
    expect(newServerOrigin("trackr.example.com/v/x", [])).toEqual({ origin: "http://trackr.example.com" });
    expect(newServerOrigin("https://a.example", ["https://a.example"])).toEqual({ error: "That server is already in the list." });
    expect(newServerOrigin("", [])).toEqual({ error: "That isn't a server address." });
  });

  test("web clipper hash parses title, url, and body", () => {
    expect(parseCaptureHash("")).toBeNull();
    expect(parseCaptureHash("#node/42")).toBeNull();
    expect(parseCaptureHash("#capture?title=Hello+World&url=https%3A%2F%2Fexample.com&body=Clipped+quote")).toEqual({
      title: "Hello World",
      body: "Source: https://example.com\n\nClipped quote",
    });
    expect(parseCaptureHash("#capture?title=Link+Only&url=https%3A%2F%2Fexample.com")).toEqual({
      title: "Link Only",
      body: "Source: https://example.com",
    });
  });
});
