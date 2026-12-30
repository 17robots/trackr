#!/usr/bin/env bun
/**
 * Trackr 10k+ / 25k+ Node & Sync Stress Benchmark Harness
 *
 * Usage:
 *   bun scripts/bench/stress.ts
 *   bun scripts/bench/stress.ts --nodes 10000 --collection-rows 5000
 *   bun scripts/bench/stress.ts --nodes 25000 --collection-rows 5000
 *   bun scripts/bench/stress.ts --bin ./build/trackr --keep-db --json
 */

import { Database } from "bun:sqlite";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

interface BenchOpts {
	nodes: number;
	collectionRows: number;
	bin: string;
	keepDb: boolean;
	json: boolean;
	skipReindex: boolean;
}

interface MetricResult {
	name: string;
	status: number | string;
	ok: boolean;
	p50Ms: number;
	p95Ms: number;
	maxMs: number;
	bytes?: number;
	note?: string;
}

function parseArgs(argv: string[]): BenchOpts {
	const opts: BenchOpts = {
		nodes: 10000,
		collectionRows: 5000,
		bin: resolve("build/trackr"),
		keepDb: false,
		json: false,
		skipReindex: false,
	};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === "--nodes" && argv[i + 1]) opts.nodes = Number(argv[++i]);
		else if (a === "--collection-rows" && argv[i + 1]) opts.collectionRows = Number(argv[++i]);
		else if (a === "--bin" && argv[i + 1]) opts.bin = resolve(argv[++i]);
		else if (a === "--keep-db") opts.keepDb = true;
		else if (a === "--json") opts.json = true;
		else if (a === "--skip-reindex") opts.skipReindex = true;
	}
	if (opts.collectionRows > opts.nodes - 100) {
		opts.collectionRows = Math.max(100, Math.floor(opts.nodes / 2));
	}
	return opts;
}

async function getFreePort(): Promise<number> {
	return new Promise((resolvePort, reject) => {
		const srv = createServer();
		srv.unref();
		srv.on("error", reject);
		srv.listen(0, "127.0.0.1", () => {
			const addr = srv.address();
			const port = typeof addr === "object" && addr ? addr.port : 0;
			srv.close(() => resolvePort(port));
		});
	});
}

function readRssMiB(pid: number): number {
	try {
		const txt = readFileSync(`/proc/${pid}/status`, "utf8");
		const m = txt.match(/VmRSS:\s+(\d+)\s+kB/);
		return m ? Number(m[1]) / 1024 : 0;
	} catch {
		return 0;
	}
}

function percentile(values: number[], p: number): number {
	if (values.length === 0) return 0;
	const sorted = [...values].sort((a, b) => a - b);
	const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
	return sorted[idx];
}

function fmtMs(v: number): string {
	return `${v.toFixed(1)}ms`;
}

function fmtBytes(b?: number): string {
	if (b == null) return "-";
	if (b < 1024) return `${b} B`;
	if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KiB`;
	return `${(b / (1024 * 1024)).toFixed(2)} MiB`;
}

function seedSyntheticVault(dbPath: string, opts: BenchOpts): {
	collectionHostId: number;
	collectionBlockId: number;
	oldestSentinelNodeId: number;
	sampleNodeIds: number[];
	seedMs: number;
} {
	const t0 = performance.now();
	for (const suffix of ["", "-wal", "-shm"]) {
		if (existsSync(`${dbPath}${suffix}`)) rmSync(`${dbPath}${suffix}`, { force: true });
	}
	const initRes = spawnSync(opts.bin, ["init", dbPath], { encoding: "utf8" });
	if (initRes.status !== 0) {
		throw new Error(`trackr init failed: ${initRes.stderr || initRes.stdout}`);
	}

	const db = new Database(dbPath);
	db.exec("PRAGMA synchronous = OFF;");
	db.exec("PRAGMA temp_store = MEMORY;");

	// Suppress sync_log triggers during bulk synthetic seeding so seeding reflects an existing vault
	const hasSyncSelf = db
		.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='sync_self'")
		.get();
	if (hasSyncSelf) {
		db.exec("UPDATE sync_self SET logging = 0 WHERE one = 1;");
	}

	const now = "2026-12-29T20:00:00Z";
	const statuses = ["Todo", "In Progress", "Review", "Blocked", "Done"];
	const priorities = ["P0", "P1", "P2", "P3"];
	const owners = ["alice", "bob", "carol", "dave", "erin", "frank"];
	const categories = ["Backend", "Frontend", "Mobile", "Sync", "Infra", "Design"];

	const insNode = db.prepare(
		"INSERT INTO nodes (workspace_id, parent_id, kind, title, body_md, view_mode, updated_at) VALUES (1, ?, 'page', ?, ?, ?, ?)",
	);
	const insProp = db.prepare(
		"INSERT INTO node_props (node_id, workspace_id, key, val_type, val_text, val_num, val_bool, val_dcf) VALUES (?, 1, ?, ?, ?, ?, ?, '')",
	);
	const insModel = db.prepare(
		"INSERT OR IGNORE INTO node_models (node_id, model_id) VALUES (?, ?)",
	);
	const insBlock = db.prepare(
		"INSERT INTO container_blocks (workspace_id, container_id, kind, config_dcf, x, y, w, h) VALUES (1, ?, ?, ?, ?, ?, ?, ?)",
	);
	const insEvent = db.prepare(
		"INSERT INTO events_log (workspace_id, event_type, node_id, actor, payload_json, created_at) VALUES (1, ?, ?, 'bench', '{}', ?)",
	);

	// Make sure task model id is known
	const taskModelRow = db.query("SELECT id FROM models WHERE name = 'task' LIMIT 1").get() as {
		id: number;
	} | null;
	const taskModelId = taskModelRow?.id ?? 1;

	let collectionHostId = 0;
	let collectionBlockId = 0;
	let oldestSentinelNodeId = 0;
	const sampleNodeIds: number[] = [];

	const proseBodyChunk =
		"## Overview\n\nThis note tracks distributed architecture decisions, local-first WAL replication, " +
		"SQLite query planning, and incremental delta sync invariants.\n\n" +
		"- Verify cold-boot bootstrap latency under 10k+ nodes\n" +
		"- Check [[Home]] and [[Projects]] cross-links\n" +
		"- Tag: #architecture #performance #sync\n\n" +
		"```sql\nSELECT id, title FROM nodes WHERE workspace_id = 1 ORDER BY id DESC LIMIT 50;\n```\n\n";

	db.transaction(() => {
		// 1. Create a few sentinel oldest prose nodes BEFORE the huge collection so their IDs are small
		//    (This directly tests whether semantic search's ORDER BY node_id DESC LIMIT 8000 drops old notes!)
		const folders: number[] = [];
		for (let f = 0; f < 50; f++) {
			const r = insNode.run(1, `Folder ${f + 1}`, `Folder ${f + 1} summary #folder`, "document", now);
			folders.push(Number(r.lastInsertRowid));
		}

		// Oldest sentinel note with unique lexical/semantic tokens
		const sent = insNode.run(
			folders[0],
			"Oldest Sentinel Quantum Ledger",
			"# Oldest Sentinel Quantum Ledger\n\nUnique marker: oldest_sentinel_alpha xylophone_archive_991.\n\n" +
				proseBodyChunk,
			"document",
			now,
		);
		oldestSentinelNodeId = Number(sent.lastInsertRowid);
		sampleNodeIds.push(oldestSentinelNodeId);

		// 2. Collection host page + collection block
		const hostRes = insNode.run(
			1,
			"Big Tasks Collection",
			"High-volume synthetic task collection for 5k-row stress testing.",
			"collection",
			now,
		);
		collectionHostId = Number(hostRes.lastInsertRowid);

		const blkRes = insBlock.run(
			collectionHostId,
			"collection",
			'title = "Big Tasks"\nscope = local\nview = table\n',
			0,
			0,
			12,
			8,
		);
		collectionBlockId = Number(blkRes.lastInsertRowid);

		// 3. Seed prose pages first so they span old + new IDs
		const remainingProse = Math.max(0, opts.nodes - opts.collectionRows - 56);
		const oldProseCount = Math.floor(remainingProse / 2);
		const newProseCount = remainingProse - oldProseCount;

		for (let i = 0; i < oldProseCount; i++) {
			const folderId = folders[i % folders.length];
			const body = `# Note ${i}\n\n${proseBodyChunk}${proseBodyChunk}Reference item #${i} in ${categories[i % categories.length]}.\n`;
			const r = insNode.run(folderId, `Architecture Note ${i}`, body, "document", now);
			const nid = Number(r.lastInsertRowid);
			insProp.run(nid, "Category", "string", categories[i % categories.length], null, null);
			insProp.run(nid, "Owner", "string", owners[i % owners.length], null, null);
			if (sampleNodeIds.length < 100 && i % Math.max(1, Math.floor(oldProseCount / 50)) === 0) {
				sampleNodeIds.push(nid);
			}
		}

		// 4. Seed collectionRows (default 5,000) under collectionHostId with 7 typed props each
		for (let i = 0; i < opts.collectionRows; i++) {
			const st = statuses[i % statuses.length];
			const prio = priorities[i % priorities.length];
			const owner = owners[i % owners.length];
			const cat = categories[i % categories.length];
			const amount = ((i * 37) % 10000) + (i % 100) * 0.25;
			const day = String((i % 28) + 1).padStart(2, "0");
			const month = String((i % 12) + 1).padStart(2, "0");
			const due = `2026-${month}-${day}`;
			const done = st === "Done" ? 1 : 0;

			const body = `Task #${i} (${st}, ${prio}) assigned to ${owner} in ${cat}.\n\n- [ ] Check deliverable ${i}\n`;
			const r = insNode.run(collectionHostId, `Task Item ${String(i).padStart(5, "0")}`, body, "document", now);
			const nid = Number(r.lastInsertRowid);
			insModel.run(nid, taskModelId);
			insProp.run(nid, "Status", "string", st, null, null);
			insProp.run(nid, "Priority", "string", prio, null, null);
			insProp.run(nid, "Owner", "string", owner, null, null);
			insProp.run(nid, "Category", "string", cat, null, null);
			insProp.run(nid, "Amount", "number", String(amount), amount, null);
			insProp.run(nid, "Due", "date", due, null, null);
			insProp.run(nid, "Done", "bool", done ? "true" : "false", null, done);

			if (sampleNodeIds.length < 100 && i % Math.max(1, Math.floor(opts.collectionRows / 50)) === 0) {
				sampleNodeIds.push(nid);
			}
		}

		// 5. Seed newer prose pages
		for (let i = 0; i < newProseCount; i++) {
			const idx = oldProseCount + i;
			const folderId = folders[idx % folders.length];
			const body = `# Spec ${idx}\n\n${proseBodyChunk}Recent spec update #${idx} for ${owners[idx % owners.length]}.\n`;
			const r = insNode.run(folderId, `Recent Spec ${idx}`, body, "document", now);
			const nid = Number(r.lastInsertRowid);
			insProp.run(nid, "Category", "string", categories[idx % categories.length], null, null);
			insProp.run(nid, "Score", "number", String(idx % 100), idx % 100, null);
		}

		// 6. Extra container blocks across folders
		for (let b = 0; b < 50; b++) {
			insBlock.run(
				folders[b % folders.length],
				"collection",
				`title = "Folder ${b + 1} Notes"\nscope = local\nview = list\n`,
				0,
				0,
				12,
				6,
			);
		}

		// 7. Seed 500 historical events_log entries
		for (let e = 0; e < 500; e++) {
			insEvent.run("node.updated", sampleNodeIds[e % sampleNodeIds.length], now);
		}
	})();

	if (hasSyncSelf) {
		db.exec("UPDATE sync_self SET logging = 1 WHERE one = 1;");
	}
	db.exec("PRAGMA optimize;");
	db.close();

	return {
		collectionHostId,
		collectionBlockId,
		oldestSentinelNodeId,
		sampleNodeIds,
		seedMs: performance.now() - t0,
	};
}

async function waitForServer(baseUrl: string, timeoutMs = 15000): Promise<number> {
	const t0 = performance.now();
	while (performance.now() - t0 < timeoutMs) {
		try {
			const res = await fetch(`${baseUrl}/api/v1/meta`);
			if (res.ok) return performance.now() - t0;
		} catch {
			// not ready yet
		}
		await Bun.sleep(25);
	}
	throw new Error(`Server did not become ready within ${timeoutMs}ms`);
}

async function measureRequest(
	name: string,
	runs: number,
	fn: () => Promise<{ status: number; bytes: number; ok: boolean; note?: string }>,
): Promise<MetricResult> {
	const times: number[] = [];
	let lastStatus = 0;
	let lastBytes = 0;
	let allOk = true;
	let note: string | undefined;

	for (let i = 0; i < runs; i++) {
		const t0 = performance.now();
		try {
			const r = await fn();
			times.push(performance.now() - t0);
			lastStatus = r.status;
			lastBytes = r.bytes;
			if (!r.ok) allOk = false;
			if (r.note) note = r.note;
		} catch (err) {
			times.push(performance.now() - t0);
			allOk = false;
			note = String(err);
		}
	}

	return {
		name,
		status: lastStatus || "ERR",
		ok: allOk,
		p50Ms: percentile(times, 50),
		p95Ms: percentile(times, 95),
		maxMs: Math.max(...times, 0),
		bytes: lastBytes,
		note,
	};
}

async function main() {
	const opts = parseArgs(process.argv.slice(2));
	if (!existsSync(opts.bin)) {
		throw new Error(`trackr binary not found at ${opts.bin}. Run 'deck run build' first.`);
	}

	const dir = join(tmpdir(), "trackr-stress-bench");
	mkdirSync(dir, { recursive: true });
	const dbPath = join(dir, `bench-${opts.nodes}-${opts.collectionRows}.trackr`);

	const seeded = seedSyntheticVault(dbPath, opts);
	const port = await getFreePort();
	const baseUrl = `http://127.0.0.1:${port}`;

	const proc = spawn(opts.bin, ["serve", dbPath, "--port", String(port), "--host", "127.0.0.1", "--no-ui"], {
		stdio: ["ignore", "pipe", "pipe"],
	});

	let stderrTail = "";
	proc.stderr?.on("data", (d) => {
		stderrTail = (stderrTail + d.toString()).slice(-2000);
	});

	const results: MetricResult[] = [];

	try {
		const bootMs = await waitForServer(baseUrl);
		const rssAfterBoot = readRssMiB(proc.pid ?? 0);
		results.push({
			name: "server.cold_boot",
			status: 200,
			ok: true,
			p50Ms: bootMs,
			p95Ms: bootMs,
			maxMs: bootMs,
			note: `RSS ${rssAfterBoot.toFixed(1)} MiB`,
		});

		// 1. Bootstrap (cold, warm, 304 ETag, include_bodies=auto, 8x concurrent)
		let bootEtag = "";
		let bootSeq = 0;
		results.push(
			await measureRequest("bootstrap.cold (include_bodies=0)", 1, async () => {
				const res = await fetch(`${baseUrl}/api/v1/workspaces/1/bootstrap?include_bodies=0`);
				const buf = await res.arrayBuffer();
				bootEtag = res.headers.get("etag") ?? "";
				let note = "";
				if (res.ok) {
					const data = JSON.parse(new TextDecoder().decode(buf));
					bootSeq = Number(data.event_seq ?? 0);
					note = `nodes=${data.nodes?.length ?? 0} seq=${bootSeq}`;
				} else {
					note = new TextDecoder().decode(buf).slice(0, 120);
				}
				return { status: res.status, bytes: buf.byteLength, ok: res.ok, note };
			}),
		);

		results.push(
			await measureRequest("bootstrap.warm (include_bodies=0)", 5, async () => {
				const res = await fetch(`${baseUrl}/api/v1/workspaces/1/bootstrap?include_bodies=0`);
				const buf = await res.arrayBuffer();
				return { status: res.status, bytes: buf.byteLength, ok: res.ok };
			}),
		);

		if (bootEtag) {
			results.push(
				await measureRequest("bootstrap.etag_304", 5, async () => {
					const res = await fetch(`${baseUrl}/api/v1/workspaces/1/bootstrap?include_bodies=0`, {
						headers: { "If-None-Match": bootEtag },
					});
					const buf = await res.arrayBuffer();
					return { status: res.status, bytes: buf.byteLength, ok: res.status === 304 };
				}),
			);
		}

		results.push(
			await measureRequest("bootstrap.auto_bodies", 1, async () => {
				const res = await fetch(`${baseUrl}/api/v1/workspaces/1/bootstrap?include_bodies=auto`);
				const buf = await res.arrayBuffer();
				return {
					status: res.status,
					bytes: buf.byteLength,
					ok: res.ok,
					note: res.ok ? undefined : new TextDecoder().decode(buf).slice(0, 120),
				};
			}),
		);

		// 8x concurrent bootstrap storm
		results.push(
			await measureRequest("bootstrap.8x_concurrent", 1, async () => {
				const reqs = Array.from({ length: 8 }, () =>
					fetch(`${baseUrl}/api/v1/workspaces/1/bootstrap?include_bodies=0`).then(async (r) => ({
						status: r.status,
						bytes: (await r.arrayBuffer()).byteLength,
						ok: r.ok,
					})),
				);
				const out = await Promise.all(reqs);
				const okCount = out.filter((x) => x.ok).length;
				return {
					status: okCount === out.length ? 200 : out.find((x) => !x.ok)?.status ?? 500,
					bytes: out.reduce((s, x) => s + x.bytes, 0),
					ok: okCount === out.length,
					note: `${okCount}/8 ok`,
				};
			}),
		);

		// 2. 5k-Row Collection Queries
		const qUrl = `${baseUrl}/api/v1/workspaces/1/blocks/${seeded.collectionBlockId}/query`;
		const postQuery = async (body: Record<string, unknown>) => {
			const res = await fetch(qUrl, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(body),
			});
			const txt = await res.text();
			let note = "";
			if (res.ok) {
				const j = JSON.parse(txt);
				note = `total=${j.total} returned=${j.nodes?.length ?? 0}`;
			} else {
				note = txt.slice(0, 120);
			}
			return { status: res.status, bytes: txt.length, ok: res.ok, note };
		};

		results.push(
			await measureRequest("collection.5k.flat_page0", 5, () =>
				postQuery({ offset: 0, limit: 200, omit_body: true }),
			),
		);
		results.push(
			await measureRequest("collection.5k.deep_offset_4000", 5, () =>
				postQuery({ offset: 4000, limit: 200, omit_body: true }),
			),
		);
		results.push(
			await measureRequest("collection.5k.filter_status", 5, () =>
				postQuery({
					offset: 0,
					limit: 200,
					omit_body: true,
					filters: [{ field: "Status", op: "is", value: "In Progress" }],
				}),
			),
		);
		results.push(
			await measureRequest("collection.5k.sort_amount_desc", 5, () =>
				postQuery({
					offset: 0,
					limit: 200,
					omit_body: true,
					sort_field: "Amount",
					sort_desc: true,
				}),
			),
		);
		results.push(
			await measureRequest("collection.5k.group_by_status", 5, () =>
				postQuery({
					offset: 0,
					limit: 200,
					omit_body: true,
					group_by: "Status",
				}),
			),
		);
		results.push(
			await measureRequest("collection.5k.agg_sum_amount", 5, () =>
				postQuery({
					offset: 0,
					limit: 200,
					omit_body: true,
					agg_field: "Amount",
					agg_op: "sum",
				}),
			),
		);

		// 3. Batch bodies
		results.push(
			await measureRequest("nodes.bodies.batch_100", 5, async () => {
				const res = await fetch(`${baseUrl}/api/v1/workspaces/1/nodes/bodies`, {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ ids: seeded.sampleNodeIds.slice(0, 100) }),
				});
				const txt = await res.text();
				return { status: res.status, bytes: txt.length, ok: res.ok };
			}),
		);

		// 4. FTS, Semantic Reindex + Concurrent Write Stall, Hybrid Search
		results.push(
			await measureRequest("search.fts", 5, async () => {
				const res = await fetch(`${baseUrl}/api/v1/workspaces/1/search?q=architecture&mode=fts&limit=50`);
				const txt = await res.text();
				const j = res.ok ? JSON.parse(txt) : null;
				const list = Array.isArray(j) ? j : j?.nodes ?? j?.results ?? [];
				return {
					status: res.status,
					bytes: txt.length,
					ok: res.ok && list.length > 0,
					note: j ? `hits=${list.length}` : txt.slice(0, 80),
				};
			}),
		);

		if (!opts.skipReindex) {
			let concurrentPatchMs = 0;
			let concurrentPatchStatus = 0;
			results.push(
				await measureRequest("search.reindex_all", 1, async () => {
					const reindexPromise = fetch(`${baseUrl}/api/v1/workspaces/1/search/reindex`, {
						method: "POST",
					});
					// Wait 40ms then fire a write to measure db_gate write-stall during reindex
					await Bun.sleep(40);
					const p0 = performance.now();
					const patchRes = await fetch(
						`${baseUrl}/api/v1/workspaces/1/nodes/${seeded.sampleNodeIds[0]}`,
						{
							method: "PATCH",
							headers: { "Content-Type": "application/json" },
							body: JSON.stringify({ props: { BenchTick: "1" } }),
						},
					);
					await patchRes.text();
					concurrentPatchMs = performance.now() - p0;
					concurrentPatchStatus = patchRes.status;

					const res = await reindexPromise;
					const txt = await res.text();
					return {
						status: res.status,
						bytes: txt.length,
						ok: res.ok,
						note: `concurrent_patch=${fmtMs(concurrentPatchMs)} (${concurrentPatchStatus}) ${txt.slice(0, 60)}`,
					};
				}),
			);

			results.push(
				await measureRequest("search.semantic_oldest_node", 3, async () => {
					const res = await fetch(
						`${baseUrl}/api/v1/workspaces/1/search?q=oldest_sentinel_alpha+xylophone_archive_991&mode=semantic&limit=20`,
					);
					const txt = await res.text();
					let foundOldest = false;
					let hits = 0;
					if (res.ok) {
						const j = JSON.parse(txt);
						const list = Array.isArray(j) ? j : j.nodes ?? j.results ?? [];
						hits = list.length;
						foundOldest = list.some(
							(r: { id?: number; node_id?: number }) =>
								(r.id ?? r.node_id) === seeded.oldestSentinelNodeId,
						);
					}
					return {
						status: res.status,
						bytes: txt.length,
						ok: res.ok && foundOldest,
						note: `hits=${hits} foundOldest(${seeded.oldestSentinelNodeId})=${foundOldest}`,
					};
				}),
			);

			results.push(
				await measureRequest("search.hybrid", 5, async () => {
					const res = await fetch(
						`${baseUrl}/api/v1/workspaces/1/search?q=distributed+architecture+replication&mode=hybrid&limit=30`,
					);
					const txt = await res.text();
					const j = res.ok ? JSON.parse(txt) : null;
					const hits = Array.isArray(j) ? j.length : (j?.nodes ?? j?.results)?.length ?? 0;
					return { status: res.status, bytes: txt.length, ok: res.ok, note: `hits=${hits}` };
				}),
			);
		}

		// 5. Delta Sync (10 mutations vs 300 mutations)
		const seqBeforeSmall = bootSeq;
		for (let i = 0; i < 10; i++) {
			await fetch(`${baseUrl}/api/v1/workspaces/1/nodes/${seeded.sampleNodeIds[i % seeded.sampleNodeIds.length]}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ props: { DeltaSmall: String(i) } }),
			});
		}
		let seqAfterSmall = seqBeforeSmall;
		results.push(
			await measureRequest("delta.10_mutations", 3, async () => {
				const res = await fetch(`${baseUrl}/api/v1/workspaces/1/events/delta?since=${seqBeforeSmall}`);
				const txt = await res.text();
				const j = res.ok ? JSON.parse(txt) : null;
				if (j?.seq) seqAfterSmall = j.seq;
				return {
					status: res.status,
					bytes: txt.length,
					ok: res.ok && j?.mode === "delta",
					note: j ? `mode=${j.mode} nodes=${j.nodes?.length ?? 0} seq=${j.seq}` : txt.slice(0, 80),
				};
			}),
		);

		// 300 mutations (tests the 256-event delta cap!)
		for (let i = 0; i < 300; i++) {
			await fetch(`${baseUrl}/api/v1/workspaces/1/nodes/${seeded.sampleNodeIds[i % seeded.sampleNodeIds.length]}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ props: { DeltaBurst: String(i) } }),
			});
		}
		results.push(
			await measureRequest("delta.300_mutations", 1, async () => {
				const res = await fetch(`${baseUrl}/api/v1/workspaces/1/events/delta?since=${seqAfterSmall}`);
				const txt = await res.text();
				const j = res.ok ? JSON.parse(txt) : null;
				return {
					status: res.status,
					bytes: txt.length,
					ok: res.ok,
					note: j ? `mode=${j.mode} nodes=${j.nodes?.length ?? 0} seq=${j.seq}` : txt.slice(0, 80),
				};
			}),
		);

		const rssEnd = readRssMiB(proc.pid ?? 0);

		if (opts.json) {
			console.log(
				JSON.stringify(
					{
						config: { nodes: opts.nodes, collectionRows: opts.collectionRows, bin: opts.bin },
						seedMs: seeded.seedMs,
						rssAfterBootMiB: rssAfterBoot,
						rssEndMiB: rssEnd,
						results,
					},
					null,
					2,
				),
			);
		} else {
			console.log(
				`\nTrackr Stress Benchmark (${opts.nodes} nodes, ${opts.collectionRows} collection rows) — seeded in ${fmtMs(seeded.seedMs)}, RSS ${rssAfterBoot.toFixed(1)} -> ${rssEnd.toFixed(1)} MiB\n`,
			);
			console.log(
				`${"Benchmark".padEnd(36)} ${"Status".padEnd(7)} ${"p50".padStart(10)} ${"p95".padStart(10)} ${"Size".padStart(12)}  Note`,
			);
			console.log("-".repeat(110));
			for (const r of results) {
				const mark = r.ok ? "OK" : "FAIL";
				console.log(
					`${r.name.padEnd(36)} ${(String(r.status) + " " + mark).padEnd(7)} ${fmtMs(r.p50Ms).padStart(10)} ${fmtMs(r.p95Ms).padStart(10)} ${fmtBytes(r.bytes).padStart(12)}  ${r.note ?? ""}`,
				);
			}
			console.log("");
		}
	} finally {
		proc.kill("SIGTERM");
		await new Promise((r) => setTimeout(r, 150));
		if (!opts.keepDb) {
			for (const suffix of ["", "-wal", "-shm"]) {
				if (existsSync(`${dbPath}${suffix}`)) rmSync(`${dbPath}${suffix}`, { force: true });
			}
		}
		if (stderrTail.trim() && !opts.json) {
			// Only surface stderr if there were failures
			const anyFail = results.some((r) => !r.ok);
			if (anyFail) {
				console.error("Server stderr tail:\n" + stderrTail);
			}
		}
	}
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
