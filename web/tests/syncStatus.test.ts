import { describe, expect, test } from "bun:test";
import { copyState, homeHost, syncPillState, type SyncStatus } from "../src/syncStatus";
import { pageVaultPrefix } from "../src/workspacePrefs";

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
