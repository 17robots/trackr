import { describe, expect, test } from "bun:test";
import {
  blockedByMixedContent,
  canCreateVaults,
  handoffUrl,
  isLoopbackOrigin,
  otherServers,
  serverLabel,
  serverOrigin,
  takeHandoff,
  vaultMarkers,
} from "../src/servers";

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

  test("the handoff puts the token in the fragment, never the query", () => {
    const url = handoffUrl("https://work.example.com", "/v/team", "trs_a/b");
    expect(url).toBe("https://work.example.com/v/team/#trackr-token=trs_a%2Fb");
    expect(new URL(url).search).toBe("");
    expect(handoffUrl("http://127.0.0.1:7400", "/v/work")).toBe("http://127.0.0.1:7400/v/work/");
  });

  test("the receiving page takes the token and keeps the rest of the fragment", () => {
    expect(takeHandoff("#trackr-token=trs_a%2Fb")).toEqual({ token: "trs_a/b", rest: "" });
    expect(takeHandoff("#node/12&trackr-token=trs_x")).toEqual({ token: "trs_x", rest: "#node/12" });
    expect(takeHandoff("#node/12")).toBeNull();
    expect(takeHandoff("")).toBeNull();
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
});
