// Minimal Chrome DevTools Protocol client shared by the browser test scripts.

import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export function findChromeBinary(): string {
  if (process.env.CHROME_BIN && existsSync(process.env.CHROME_BIN)) {
    return process.env.CHROME_BIN;
  }
  const pwDir = join(homedir(), ".cache", "ms-playwright");
  if (existsSync(pwDir)) {
    const entries = readdirSync(pwDir)
      .filter((d) => d.startsWith("chromium-"))
      .sort()
      .reverse();
    for (const dir of entries) {
      const candidate = join(pwDir, dir, "chrome-linux64", "chrome");
      if (existsSync(candidate)) return candidate;
    }
  }
  for (const sys of ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"]) {
    if (existsSync(sys)) return sys;
  }
  throw new Error("No Chromium/Chrome binary found. Set CHROME_BIN or install Playwright Chromium.");
}

export async function waitForHttp(url: string, timeoutMs = 10000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await Bun.sleep(100);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

export class CdpClient {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  public errors: string[] = [];

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else p.resolve(msg.result);
      } else if (msg.method === "Runtime.exceptionThrown") {
        // A promise rejected with a plain value has no description, only the value.
        const ex = msg.params?.exceptionDetails;
        const desc =
          ex?.exception?.description ||
          [ex?.text, ex?.exception?.value].filter(Boolean).join(": ") ||
          "Uncaught exception";
        this.errors.push(`PAGE_ERROR: ${desc}`);
      } else if (msg.method === "Runtime.consoleAPICalled" && msg.params?.type === "error") {
        const text = (msg.params.args || []).map((a: any) => a.value ?? a.description ?? "").join(" ");
        this.errors.push(`CONSOLE_ERROR: ${text}`);
      }
    });
  }

  static async connect(wsUrl: string): Promise<CdpClient> {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((res, rej) => {
      ws.addEventListener("open", () => res(), { once: true });
      ws.addEventListener("error", (e) => rej(new Error(`CDP ws error: ${String(e)}`)), { once: true });
    });
    const cdp = new CdpClient(ws);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    return cdp;
  }

  send(method: string, params: Record<string, unknown> = {}, timeoutMs = 30000): Promise<any> {
    const id = this.nextId++;
    const caller = new Error(`CDP ${method} failed`);
    return new Promise((res, rej) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rej(new Error(`CDP ${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (v: any) => {
          clearTimeout(timer);
          res(v);
        },
        reject: (e: any) => {
          clearTimeout(timer);
          if (e instanceof Error && caller.stack) {
            e.stack = `${e.message}\n${caller.stack}`;
          }
          rej(e);
        },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval<T = any>(expression: string): Promise<T> {
    // Pin pending promises on globalThis so V8 major GC during long shards
    // cannot collect an awaited Runtime.evaluate promise ("Promise was collected").
    const wrapped = `(() => {
      const __r = (0, eval)(${JSON.stringify(expression)});
      if (__r && typeof __r.then === "function") {
        const __s = (globalThis.__cdpPinned ||= new Set());
        const __p = __r.finally(() => { __s.delete(__r); __s.delete(__p); });
        __s.add(__r);
        __s.add(__p);
        return __p;
      }
      return __r;
    })()`;
    const res = await this.send("Runtime.evaluate", {
      expression: wrapped,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(
        res.exceptionDetails.exception?.description ||
          res.exceptionDetails.text ||
          "Eval exception",
      );
    }
    return res.result?.value as T;
  }

  async navigate(url: string): Promise<void> {
    await this.send("Page.navigate", { url });
    await Bun.sleep(500);
  }

  close() {
    this.ws.close();
  }
}
