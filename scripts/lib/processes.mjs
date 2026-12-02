import { spawn, spawnSync } from "node:child_process";
import { createWriteStream } from "node:fs";

const isWindows = process.platform === "win32";
const children = new Set();

function command(cmd, args) {
  if (!isWindows) return { file: cmd, args };
  const quote = (a) => (/[\s"]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a);
  return { file: [cmd, ...args].map(quote).join(" "), args: [] };
}

export function start(name, cmd, cmdArgs, { cwd, env = {}, logFile, onLine, inherit = false } = {}) {
  const { file, args } = command(cmd, cmdArgs);
  const child = spawn(file, args, {
    cwd,
    env: { ...process.env, ...env },
    shell: isWindows,
    detached: !isWindows,
    stdio: inherit ? "inherit" : ["ignore", "pipe", "pipe"],
  });
  children.add(child);
  child.on("exit", () => children.delete(child));

  if (!inherit) {
    const log = logFile ? createWriteStream(logFile) : null;
    let buffer = "";
    const handle = (chunk) => {
      log?.write(chunk);
      if (!onLine) return;
      buffer += chunk.toString();
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      lines.forEach(onLine);
    };
    child.stdout.on("data", handle);
    child.stderr.on("data", handle);
  }
  child.name = name;
  return child;
}

export function run(cmd, cmdArgs, { cwd, env = {}, succeeded } = {}) {
  const { file, args } = command(cmd, cmdArgs);
  const result = spawnSync(file, args, {
    cwd,
    env: { ...process.env, ...env },
    shell: isWindows,
    stdio: "inherit",
  });
  if (result.status === 0) return;
  if (succeeded?.()) {
    console.log(`  (${cmd} crashed while exiting after finishing its work; continuing)`);
    return;
  }
  throw new Error(`${cmd} ${cmdArgs.join(" ")} failed (exit ${result.status}).`);
}

export function available(cmd, cmdArgs = ["--version"]) {
  const { file, args } = command(cmd, cmdArgs);
  const result = spawnSync(file, args, { shell: isWindows, stdio: "ignore" });
  return result.status === 0;
}

function stopOne(child) {
  if (child.exitCode !== null || child.pid === undefined) return;
  try {
    if (isWindows) spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else process.kill(-child.pid, "SIGTERM");
  } catch {
  }
}

export function stopAll() {
  for (const child of children) stopOne(child);
  children.clear();
}

export async function waitFor(label, check, timeoutMs = 120_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      if (await check()) return;
    } catch {
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Timed out waiting for ${label}.`);
}

export async function rpc(url, method, params = []) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = await res.json();
  if (body.error) throw new Error(body.error.message);
  return body.result;
}

export async function inUse(url) {
  try {
    await fetch(url, { method: "OPTIONS", signal: AbortSignal.timeout(1500) });
    return true;
  } catch {
    return false;
  }
}
