// Runs JavaScript in trackr-desktop's window, for desktop/smoke.sh, through
// WebKitGTK's remote inspector (the app started with
// WEBKIT_INSPECTOR_HTTP_SERVER=127.0.0.1:PORT).
//
//   bun desktop/inspect.ts PORT 'expression'
//
// Prints the expression's value as JSON. Exits 1 when the window can't be
// reached or the expression throws.

const [port, expression] = process.argv.slice(2);
if (!port || !expression) {
  console.error("usage: bun desktop/inspect.ts PORT 'expression'");
  process.exit(2);
}

const fail = (why: string): never => {
  console.error(`inspect: ${why}`);
  process.exit(1);
};

// The inspector's page lists the window's targets with their socket paths.
const listing = await fetch(`http://127.0.0.1:${port}/`)
  .then((r) => r.text())
  .catch(() => "");
const socket = listing.match(/\/socket\/\d+\/\d+\/WebPage/)?.[0] ?? fail("no inspectable window");

const ws = new WebSocket(`ws://127.0.0.1:${port}${socket}`);
let target = "";
const timer = setTimeout(() => fail("no answer from the window"), 8000);
ws.onerror = () => fail("can't connect to the inspector");
ws.onmessage = (m) => {
  const msg = JSON.parse(String(m.data));
  // The page target; a navigation may replace it with a new one.
  if (msg.method === "Target.targetCreated" && msg.params.targetInfo.type === "page") {
    target = msg.params.targetInfo.targetId;
    send();
    return;
  }
  if (msg.method !== "Target.dispatchMessageFromTarget") return;
  const inner = JSON.parse(msg.params.message);
  if (inner.id !== 1) return;
  clearTimeout(timer);
  const out = inner.result;
  if (!out || out.wasThrown || inner.error) fail(`the expression failed: ${JSON.stringify(inner.error ?? out?.result)}`);
  console.log(JSON.stringify(out.result.value ?? null));
  process.exit(0);
};

let sent = false;
function send() {
  if (sent) return;
  sent = true;
  // Give a second target, if the page is mid-navigation, a moment to show up.
  setTimeout(() => {
    const message = JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, returnByValue: true } });
    ws.send(JSON.stringify({ id: 1, method: "Target.sendMessageToTarget", params: { targetId: target, message } }));
  }, 200);
}
