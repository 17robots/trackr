import { describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { createMcpServer, parseMcpConfig, PROMPTS, TOOLS } from "../../mcp/trackr-mcp";

const ROOT = resolve(import.meta.dir, "..", "..");
const BINARY = join(ROOT, "build", "trackr");

async function waitForHttp(url: string, timeoutMs = 10_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      // retry
    }
    await Bun.sleep(100);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

describe("Trackr MCP v2 server", () => {
  test("parses CLI flags overriding environment variables", () => {
    const cfg = parseMcpConfig(
      ["--url", "http://10.0.0.2:7331/", "--token", "cli-tok", "--vault", "work", "--actor", "claude"],
      { TRACKR_URL: "http://127.0.0.1:7331", TRACKR_TOKEN: "env-tok", TRACKR_ACTOR: "ai" },
    );
    expect(cfg).toEqual({
      baseUrl: "http://10.0.0.2:7331",
      token: "cli-tok",
      defaultVault: "work",
      defaultWorkspace: "",
      actor: "claude",
    });
  });

  test("exposes full tool, resource, and prompt coverage", () => {
    const names = new Set(TOOLS.map((t) => t.name));
    expect(TOOLS.length).toBeGreaterThanOrEqual(38);
    for (const required of [
      "trackr_list_vaults",
      "trackr_create_vault",
      "trackr_get_blueprint",
      "trackr_create_node",
      "trackr_update_node",
      "trackr_move_node",
      "trackr_delete_node",
      "trackr_list_trash",
      "trackr_restore_trash",
      "trackr_embed_collection",
      "trackr_upsert_block",
      "trackr_manage_collection_views",
      "trackr_manage_collection_labels",
      "trackr_list_automations",
      "trackr_save_automation",
      "trackr_install_recipe",
      "trackr_run_automation",
      "trackr_list_automation_runs",
      "trackr_preview_matches",
      "trackr_list_connections",
      "trackr_upsert_connection",
      "trackr_list_reports",
      "trackr_render_report",
      "trackr_manage_page_share",
    ]) {
      expect(names.has(required)).toBe(true);
    }
    expect(PROMPTS.map((p) => p.name)).toContain("build-workflow");
  });

  test("drives a live multi-vault Trackr server end-to-end (including native `trackr mcp` stdio)", async () => {
    if (!existsSync(BINARY)) {
      // Skip live binary test only when binary hasn't been compiled yet
      return;
    }
    const dir = `/tmp/trackr-mcp-test-${process.pid}-${Date.now()}`;
    mkdirSync(dir, { recursive: true });
    const port = 28100 + (process.pid % 1000);
    const baseUrl = `http://127.0.0.1:${port}`;
    const srv = spawn(BINARY, ["serve", "--vaults", dir, "--port", String(port), "--no-ui"], {
      cwd: ROOT,
      stdio: "ignore",
    });

    try {
      await waitForHttp(`${baseUrl}/api/v1/vaults`);

      // 1. Verify native `trackr mcp` binary stdio handshake + env-var forwarding (TRACKR_URL without --url)
      const stdioReplies = await new Promise<string[]>((resolveOut, rejectOut) => {
        const child = spawn(BINARY, ["mcp"], {
          cwd: ROOT,
          env: { ...process.env, TRACKR_URL: baseUrl },
          stdio: ["pipe", "pipe", "pipe"],
        });
        let out = "";
        let err = "";
        child.stdout.on("data", (d) => {
          out += d.toString();
          const lines = out.split("\n").filter((l) => l.trim().length > 0);
          if (lines.length >= 2) {
            child.kill();
            resolveOut(lines);
          }
        });
        child.stderr.on("data", (d) => {
          err += d.toString();
        });
        child.on("exit", () => {
          const lines = out.split("\n").filter((l) => l.trim().length > 0);
          if (lines.length < 2) rejectOut(new Error(`trackr mcp exited with ${lines.length} replies: ${err}`));
        });
        child.stdin.write(
          `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })}\n` +
            `${JSON.stringify({
              jsonrpc: "2.0",
              id: 2,
              method: "tools/call",
              params: { name: "trackr_list_vaults", arguments: {} },
            })}\n`,
        );
      });
      const initJson = JSON.parse(stdioReplies[0]) as {
        result: { serverInfo: { name: string; version: string }; capabilities: { tools: unknown; prompts: unknown } };
      };
      expect(initJson.result.serverInfo.name).toBe("trackr-mcp");
      expect(initJson.result.capabilities.prompts).toBeDefined();
      const vaultsReply = JSON.parse(stdioReplies[1]) as {
        result: { isError?: boolean; content: { text: string }[] };
      };
      expect(vaultsReply.result.isError).not.toBe(true);
      expect(JSON.parse(vaultsReply.result.content[0].text).mode).toBe("multi_vault");

      // 2. Drive full multi-vault AI workflow via createMcpServer against live server
      const mcp = createMcpServer({
        baseUrl,
        token: "",
        defaultVault: "",
        defaultWorkspace: "",
        actor: "ai-test",
      });

      const vaultsBefore = (await mcp.callTool("trackr_list_vaults", {})) as {
        mode: string;
        vaults: { name: string }[];
      };
      expect(vaultsBefore.mode).toBe("multi_vault");
      expect(vaultsBefore.vaults.length).toBeGreaterThanOrEqual(1);

      // Create a second vault and operate explicitly inside it
      await mcp.callTool("trackr_create_vault", { name: "Work" });
      const bp = (await mcp.callTool("trackr_get_blueprint", { vault: "work" })) as {
        workspace_id: number;
        blueprint_dcf: string;
      };
      expect(bp.workspace_id).toBeGreaterThan(0);

      // Create a hub page, embed a collection, add views + status labels
      const { created: hub } = (await mcp.callTool("trackr_create_node", {
        vault: "work",
        title: "Timesheets Hub",
        body_md: "# Weekly Timesheets",
      })) as { created: { id: number } };

      const { block: col } = (await mcp.callTool("trackr_embed_collection", {
        vault: "work",
        host_node_id: hub.id,
        title: "Hours Log",
        view_type: "table",
        fields: [
          { name: "Status", type: "select", choices: ["Draft", "Submitted", "Approved"] },
          { name: "Hours", type: "number" },
          { name: "Date", type: "date" },
        ],
      })) as { block: { id: number } };

      const viewsRes = (await mcp.callTool("trackr_manage_collection_views", {
        vault: "work",
        block_id: col.id,
        action: "add",
        view: {
          name: "Weekly Calendar",
          type: "calendar",
          dateField: "Date",
          calendarSpan: "week",
          calendarSummaryCol: "Hours",
          calendarSummaryAgg: "sum",
        },
      })) as { views: { name: string; calendarSpan?: string }[] };
      expect(viewsRes.views.some((v) => v.name === "Weekly Calendar" && v.calendarSpan === "week")).toBe(true);

      const labelsRes = (await mcp.callTool("trackr_manage_collection_labels", {
        vault: "work",
        block_id: col.id,
        action: "add",
        label: { text: "All Submitted", color: "green", condition: "all_match", field: "Status", op: "is", value: "Submitted" },
      })) as { labels: { text: string }[] };
      expect(labelsRes.labels).toHaveLength(1);

      // Add two rows into the collection
      const { created: r1 } = (await mcp.callTool("trackr_create_node", {
        vault: "work",
        title: "Mon Feature",
        collection_block_id: col.id,
        props: { Status: "Draft", Hours: 8, Date: "2026-12-14" },
      })) as { created: { id: number } };
      const { created: r2 } = (await mcp.callTool("trackr_create_node", {
        vault: "work",
        title: "Tue Fixes",
        collection_block_id: col.id,
        props: { Status: "Draft", Hours: 6, Date: "2026-12-15" },
      })) as { created: { id: number } };

      // Install the Weekly Timesheet recipe & bulk-run "Submit timesheet entries" on both rows!
      const installed = (await mcp.callTool("trackr_install_recipe", {
        vault: "work",
        recipe_id: "timesheet-approval",
        container_id: hub.id,
        collection_block_id: col.id,
      })) as { created: { id: number; name: string }[] };
      expect(installed.created).toHaveLength(2);
      const submitAutoId = installed.created[0].id;

      const bulkRun = (await mcp.callTool("trackr_run_automation", {
        vault: "work",
        automation_id: submitAutoId,
        item_ids: [r1.id, r2.id],
        inputs: { notes: "Submitted by AI" },
      })) as { bulk: boolean; count: number };
      expect(bulkRun.bulk).toBe(true);
      expect(bulkRun.count).toBe(2);

      // Confirm both rows updated to Submitted with Notes
      const { node: r1After } = (await mcp.callTool("trackr_get_node", {
        vault: "work",
        id: r1.id,
      })) as { node: { props: Record<string, unknown> } };
      expect(r1After.props.Status).toBe("Submitted");
      expect(r1After.props.Notes).toBe("Submitted by AI");

      // Trash and restore r2
      const trashed = (await mcp.callTool("trackr_delete_node", {
        vault: "work",
        id: r2.id,
      })) as { trashed: boolean; stamp: string };
      expect(trashed.trashed).toBe(true);
      await mcp.callTool("trackr_restore_trash", { vault: "work", stamp: trashed.stamp });
      const { node: r2Back } = (await mcp.callTool("trackr_get_node", {
        vault: "work",
        id: r2.id,
      })) as { node: { props: Record<string, unknown> } };
      expect(r2Back.props._trashed).toBeUndefined();

      // Connections & redaction
      await mcp.callTool("trackr_upsert_connection", {
        vault: "work",
        name: "MyAPI",
        provider: "custom",
        auth_kind: "bearer",
        access_token: "super-secret-token",
      });
      const conns = (await mcp.callTool("trackr_list_connections", { vault: "work" })) as {
        connections: { name: string; has_token: boolean; access_token?: string }[];
      };
      expect(conns.connections.some((c) => c.name === "MyAPI" && c.has_token && !c.access_token)).toBe(true);

      // Page sharing
      const shared = (await mcp.callTool("trackr_manage_page_share", {
        vault: "work",
        node_id: hub.id,
        action: "create",
      })) as { shared: boolean; share_url?: string };
      expect(shared.shared).toBe(true);
      expect(shared.share_url).toContain("/s/");

      // Page-scoped model upsert (also gracefully unwraps accidental `model Name { ... }` wrappers)
      const upsertTool = TOOLS.find((t) => t.name === "trackr_upsert_model");
      const schemaDesc = (upsertTool?.inputSchema as { properties?: { schema_dcf?: { description?: string } } })
        ?.properties?.schema_dcf?.description;
      expect(schemaDesc).toContain("Bare DCF 0.6 field declarations");

      const modelRes = (await mcp.callTool("trackr_upsert_model", {
        vault: "work",
        name: "Person",
        scope_node_id: hub.id,
        schema_dcf: `model Person {\n  first_name?: string\n  job?: Engineer | "Taxi Driver"\n}`,
      })) as { name: string; schema_dcf: string; scope_node_id: number };
      expect(modelRes.name).toBe("Person");
      expect(modelRes.scope_node_id).toBe(hub.id);
      expect(modelRes.schema_dcf).toContain("first_name?: string");
      expect(modelRes.schema_dcf).not.toContain("model Person");

      // Events audit confirms actor
      const evs = (await mcp.callTool("trackr_list_events", { vault: "work", limit: 20 })) as {
        events: { actor: string }[];
      };
      expect(evs.events.some((e) => e.actor === "ai-test")).toBe(true);
    } finally {
      srv.kill("SIGTERM");
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
