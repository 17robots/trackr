#!/usr/bin/env bun
// Packs web/dist into server/ui_bundle.bin so trackr and trackr-desktop
// embed the built web UI directly via Dyn's #load("ui_bundle.bin").
//
// Format (little-endian):
//   "TKUI" (4 bytes)
//   count: u32
//   repeated `count` times:
//     path_len: u32, path UTF-8 bytes (always starts with "/")
//     body_len: u32, raw file bytes

import { readdirSync, readFileSync, statSync, writeFileSync, existsSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const repoRoot = resolve(import.meta.dir, "..", "..");
const distDir = join(repoRoot, "web", "dist");
const outPath = join(repoRoot, "server", "ui_bundle.bin");
const rendererEntry = join(repoRoot, "web", "scripts", "render-report.ts");
const rendererOutPath = join(repoRoot, "core", "report_renderer.mjs.gz");
const mcpEntry = join(repoRoot, "mcp", "trackr-mcp.ts");
const mcpOutPath = join(repoRoot, "cli", "mcp_server.mjs.gz");

const emptyOnly = process.argv.includes("--empty-if-missing");
if (emptyOnly) {
  if (!existsSync(rendererOutPath)) {
    writeFileSync(rendererOutPath, "");
  }
  if (!existsSync(mcpOutPath)) {
    writeFileSync(mcpOutPath, "");
  }
  if (existsSync(outPath)) {
    process.exit(0);
  }
}

const files: { webPath: string; data: Buffer }[] = [];

const COMPRESSIBLE_EXT = /\.(js|mjs|css|html|svg|webmanifest|json)$/i;

function walk(dir: string) {
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      walk(full);
    } else if (st.isFile()) {
      const rel = relative(distDir, full).replace(/\\/g, "/");
      const raw = readFileSync(full);
      if (COMPRESSIBLE_EXT.test(rel) && raw.length >= 1024) {
        const gz = Buffer.from(Bun.gzipSync(raw, { level: 9 }));
        if (gz.length < raw.length - 64) {
          // Store only the pre-compressed asset; the server serves it straight
          // to gzip-capable clients and inflates on the fly for rare others.
          files.push({ webPath: `/${rel}.gz`, data: gz });
          continue;
        }
      }
      files.push({ webPath: `/${rel}`, data: raw });
    }
  }
}

if (!emptyOnly) {
  if (!existsSync(join(distDir, "index.html"))) {
    console.error(`pack-ui: missing ${join(distDir, "index.html")} — run 'bun run build' in web/ first`);
    process.exit(1);
  }
  walk(distDir);
  if (files.length === 0) {
    console.error("pack-ui: web/dist has no files to embed");
    process.exit(1);
  }
}

let totalSize = 8;
const encoded = files.map((f) => {
  const pathBuf = Buffer.from(f.webPath, "utf8");
  totalSize += 4 + pathBuf.length + 4 + f.data.length;
  return { pathBuf, data: f.data };
});

const out = Buffer.allocUnsafe(totalSize);
out.write("TKUI", 0, "ascii");
out.writeUInt32LE(encoded.length, 4);

let off = 8;
for (const entry of encoded) {
  out.writeUInt32LE(entry.pathBuf.length, off);
  off += 4;
  entry.pathBuf.copy(out, off);
  off += entry.pathBuf.length;
  out.writeUInt32LE(entry.data.length, off);
  off += 4;
  entry.data.copy(out, off);
  off += entry.data.length;
}

writeFileSync(outPath, out);
console.log(`pack-ui: wrote ${encoded.length} files (${(out.length / 1024).toFixed(1)} KiB) -> server/ui_bundle.bin`);

if (!emptyOnly) {
  const built = await Bun.build({
    entrypoints: [rendererEntry],
    target: "node",
    format: "esm",
    minify: true,
  });
  if (!built.success || built.outputs.length === 0) {
    console.error("pack-ui: failed to bundle report renderer:", built.logs);
    process.exit(1);
  }
  const jsBytes = Buffer.from(await built.outputs[0].arrayBuffer());
  const gzBytes = Buffer.from(Bun.gzipSync(jsBytes, { level: 9 }));
  writeFileSync(rendererOutPath, gzBytes);
  console.log(
    `pack-ui: wrote report renderer (${(jsBytes.length / 1024).toFixed(1)} KiB -> ${(gzBytes.length / 1024).toFixed(1)} KiB gzip) -> core/report_renderer.mjs.gz`,
  );

  const builtMcp = await Bun.build({
    entrypoints: [mcpEntry],
    target: "node",
    format: "esm",
    minify: true,
  });
  if (!builtMcp.success || builtMcp.outputs.length === 0) {
    console.error("pack-ui: failed to bundle MCP server:", builtMcp.logs);
    process.exit(1);
  }
  const mcpBytes = Buffer.from(await builtMcp.outputs[0].arrayBuffer());
  const mcpGzBytes = Buffer.from(Bun.gzipSync(mcpBytes, { level: 9 }));
  writeFileSync(mcpOutPath, mcpGzBytes);
  console.log(
    `pack-ui: wrote MCP server (${(mcpBytes.length / 1024).toFixed(1)} KiB -> ${(mcpGzBytes.length / 1024).toFixed(1)} KiB gzip) -> cli/mcp_server.mjs.gz`,
  );
}
