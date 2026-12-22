#!/usr/bin/env node
import { execFileSync, spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

function detectHostIp() {
  if (process.env.REACT_NATIVE_PACKAGER_HOSTNAME?.trim()) {
    return process.env.REACT_NATIVE_PACKAGER_HOSTNAME.trim();
  }
  // Prefer Tailscale IPv4 so Expo Go works on both Wi-Fi and cellular over Tailnet.
  try {
    const out = execFileSync("tailscale", ["ip", "-4"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 1500,
    }).trim();
    const first = out.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (first) return first;
  } catch {
    // tailscale not available; fall back to LAN IPv4
  }
  const nets = os.networkInterfaces();
  const virtualRe = /^(lo|docker|br-|veth|virbr|cni|flannel|kube|wg|tun|tap|tailscale|utun)/i;
  const candidates = [];
  for (const [name, entries] of Object.entries(nets)) {
    if (virtualRe.test(name)) continue;
    for (const info of entries ?? []) {
      if (info.family === "IPv4" && !info.internal) {
        candidates.push(info.address);
      }
    }
  }
  const lan = candidates.find((ip) => ip.startsWith("192.168.") || ip.startsWith("10."));
  if (lan) return lan;
  if (candidates[0]) return candidates[0];
  return "";
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const isWin = process.platform === "win32";
const expoBin = path.join(root, "node_modules", ".bin", isWin ? "expo.cmd" : "expo");
const hostIp = detectHostIp();
const env = { ...process.env };
if (hostIp) {
  env.REACT_NATIVE_PACKAGER_HOSTNAME = hostIp;
  console.log(`Using Expo packager host: ${hostIp}`);
}

const child = spawn(expoBin, ["start", ...process.argv.slice(2)], {
  cwd: root,
  env,
  stdio: "inherit",
  shell: isWin,
});

child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 0);
});
