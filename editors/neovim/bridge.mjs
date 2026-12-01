// The transport is shared with the other editor companions. This process owns
// no editor state: requests cross its private stdio pipes to the launching Nvim.
import { readFileSync } from "node:fs";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import { createInterface } from "node:readline";

// Node does not strip TypeScript inside node_modules. Load only the companion's
// dependency-free shared protocol modules through its built-in type stripper;
// the same source is used by checkout and npm installations.
const protocol = ["bridge.ts", "diff.ts", "paths.ts"].map((name) => new URL(`../../protocol/${name}`, import.meta.url).href);
const hook = registerHooks({
  load(url, context, nextLoad) {
    if (!protocol.includes(url)) return nextLoad(url, context);
    return { format: "module", shortCircuit: true, source: stripTypeScriptTypes(readFileSync(new URL(url), "utf8")) };
  },
});
let transport, diffs;
try { [transport, diffs] = await Promise.all([import(protocol[0]), import(protocol[1])]); }
finally { hook.deregister(); }
const { listenBridge } = transport;
const { checkDiff, checkDiffClose } = diffs;

const root = process.argv[2];
const pending = new Map();
let next = 0, stopped = false;
function send(message) {
  if (stopped) return;
  if (process.stdout.writableLength > 2 * 1024 * 1024) throw new Error("Neovim bridge output is overloaded");
  process.stdout.write(`${JSON.stringify(message)}\n`);
}
function call(method, args, owner) {
  if (method === "diff") checkDiff(args);
  if (method === "diff_close") checkDiffClose(args);
  return new Promise((resolve, reject) => {
    const id = ++next;
    const abort = () => {
      pending.delete(id);
      try { send({ type: "cancel", id, owner: owner.id, method }); } catch { stop(); }
      reject(new Error("Editor request cancelled"));
    };
    pending.set(id, { resolve, reject, abort, signal: owner.signal });
    owner.signal.addEventListener("abort", abort, { once: true });
    try { send({ type: "call", id, owner: owner.id, root: owner.root, method, args }); }
    catch (error) { pending.delete(id); owner.signal.removeEventListener("abort", abort); reject(error); }
  });
}
const names = ["buffer_state", "open", "open_location", "show", "clear", "diff", "diff_close"];
const methods = Object.fromEntries(names.map((name) => [name, (args, owner) => call(name, args, owner)]));
let bridge;
try {
  bridge = await listenBridge({ root, editor: "neovim", methods,
    onConnect: (owner) => send({ type: "connect", owner: owner.id }),
    onDisconnect: (owner) => send({ type: "disconnect", owner: owner.id }),
  });
  send({ type: "ready", endpoint: bridge.endpoint, token: bridge.token });
} catch (error) {
  console.error(`Pi Pair bridge: ${error.message}`);
  process.exit(1);
}
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on("line", (line) => {
  if (line.length > 1024 * 1024) return stop();
  let message;
  try { message = JSON.parse(line); } catch { return stop(); }
  if (!message || message.type !== "result" || !Number.isSafeInteger(message.id)) return stop();
  const entry = pending.get(message.id);
  if (!entry) return; // Cancelled requests cannot settle a later operation.
  pending.delete(message.id);
  entry.signal.removeEventListener("abort", entry.abort);
  entry.resolve(message.result);
});
function stop() {
  if (stopped) return;
  stopped = true;
  bridge.dispose();
  for (const entry of pending.values()) { entry.signal.removeEventListener("abort", entry.abort); entry.reject(new Error("Neovim bridge stopped")); }
  pending.clear();
  process.exit(0);
}
input.on("close", stop);
process.stdout.on("error", stop);
