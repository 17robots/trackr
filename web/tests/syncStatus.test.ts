import { describe, expect, test } from "bun:test";
import { copyState, homeHost, syncPillState, type SyncStatus } from "../src/syncStatus";
import { pageVaultPrefix } from "../src/workspacePrefs";
import type { Workspace } from "../src/api";

const device: SyncStatus = {
  role: "device",
  device: 1,
  name: "laptop",
  remote: "http://home:7331",
  pending: 0,
  last_ok: 1000,
  last_try: 1000,
  last_error: "",
  conflicts: 0,
  login_required: false,
};

describe("sync pill", () => {
  test("only a synced device shows one", () => {
    expect(syncPillState(null)).toBeNull();
    expect(syncPillState({ ...device, role: "home" })).toBeNull();
  });

  test("says synced, how much is waiting, or that home is offline", () => {
    const now = 1000 * 1000 + 30_000;
    expect(syncPillState(device, now)?.label).toBe("⇅ Synced");
    expect(syncPillState({ ...device, pending: 3 }, now)).toMatchObject({ label: "⇅ 3", tone: "busy" });
    const offline = syncPillState({ ...device, pending: 2, last_error: "can't reach home (connection refused)" }, now);
    expect(offline).toMatchObject({ label: "⇅ Home offline · 2", tone: "error" });
    expect(offline?.title).toContain("2 changes waiting");
    expect(syncPillState({ ...device, last_error: "x" }, now)?.label).toBe("⇅ Home offline");
  });

  test("a copy home turned away says it stopped, and why", () => {
    const stopped = syncPillState({ ...device, refused: true, last_error: "home refused this copy: your account is no longer a member of this vault" });
    expect(stopped).toMatchObject({ label: "⇅ Stopped", tone: "error" });
    expect(stopped?.title).toContain("no longer a member");
  });

  test("the switcher's copy rows say it the same way", () => {
    const sync = { pending: 0, last_ok: 1000, last_try: 1000, error: "", conflicts: 0, refused: false, access: "" };
    expect(copyState(sync, "10.0.0.2:7400").label).toBe("Synced");
    expect(copyState({ ...sync, pending: 2 }, "h")).toMatchObject({ label: "2 waiting", tone: "busy" });
    expect(copyState({ ...sync, access: "viewer" }, "h").title).toContain("can only view");
    expect(homeHost("http://10.0.0.2:7400/v/work")).toBe("10.0.0.2:7400");
  });
});

describe("vault addresses", () => {
  test("a page under /v/NAME belongs to that vault", () => {
    expect(pageVaultPrefix("/v/work/")).toBe("/v/work");
    expect(pageVaultPrefix("/v/my-notes_2")).toBe("/v/my-notes_2");
    expect(pageVaultPrefix("/")).toBe("");
    expect(pageVaultPrefix("/assets/x.js")).toBe("");
    expect(pageVaultPrefix("/v/Bad Name/")).toBe("");
  });
});

describe("vault settings pulled from another computer", () => {
  const setup = async () => {
    const { createSignal, flush } = await import("solid-js");
    const { createWorkspaceSettingsActions } = await import("../src/app/workspaceSettings");
    const { encodeFlatDcf } = await import("../src/api");
    const [workspace, setWorkspace] = createSignal<Workspace | null>({ id: 1, name: "V", settings_dcf: encodeFlatDcf({ pinned: "1", sidebar_order: "1,2,3" }) } as Workspace);
    const [sidebarOrder, setSidebarOrderRaw] = createSignal<number[]>([1, 2, 3]);
    const saves: { resolve: () => void }[] = [];
    const actions = createWorkspaceSettingsActions({
      workspace,
      setWorkspace,
      sidebarOrder,
      setSidebarOrderRaw,
      client: () =>
        ({
          updateWorkspaceSettings: () => new Promise<void>((resolve) => saves.push({ resolve })),
        }) as never,
      pageTemplates: () => [],
      showToast: () => {},
    });
    actions.setPinnedIdsRaw([1]);
    flush();
    const pulled = (pinned: string, order: string) =>
      ({ id: 1, name: "V", settings_dcf: encodeFlatDcf({ pinned, sidebar_order: order }) }) as Workspace;
    return { actions, sidebarOrder, saves, pulled, flush };
  };

  test("pins and the sidebar order show as pulled", async () => {
    const t = await setup();
    t.actions.applyPulledSettings(t.pulled("2,3", "3,1,2"));
    t.flush();
    expect(t.actions.pinnedIds()).toEqual([2, 3]);
    expect(t.sidebarOrder()).toEqual([3, 1, 2]);
  });

  test("a pin being saved here is kept; the order pulled meanwhile still shows", async () => {
    const t = await setup();
    t.actions.togglePin(2);
    t.flush();
    expect(t.actions.pinnedIds()).toContain(2);
    const asked = Date.now();
    t.actions.applyPulledSettings(t.pulled("1", "2,3,1"), asked);
    t.flush();
    expect(t.actions.pinnedIds()).toContain(2);
    expect(t.sidebarOrder()).toEqual([2, 3, 1]);
    // A pull asked for before the save landed still keeps it.
    t.saves[0].resolve();
    await Promise.resolve();
    await Promise.resolve();
    t.actions.applyPulledSettings(t.pulled("1", "2,3,1"), asked - 1);
    t.flush();
    expect(t.actions.pinnedIds()).toContain(2);
    // One asked for after it is the server's word.
    t.actions.applyPulledSettings(t.pulled("3", "2,3,1"), Date.now() + 1);
    t.flush();
    expect(t.actions.pinnedIds()).toEqual([3]);
  });
});
