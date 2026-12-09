import { describe, expect, test } from "bun:test";
import { syncPillState, type SyncStatus } from "../src/syncStatus";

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
});
