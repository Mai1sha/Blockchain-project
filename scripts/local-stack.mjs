import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { available, inUse, rpc, run, start, stopAll, waitFor } from "./lib/processes.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FRONTEND = join(ROOT, "blockchain_folder_2");
const LOCAL = join(ROOT, ".local");
const ENV_FILE = join(FRONTEND, ".env.development.local");
const ENV_MARKER = "# Written by `npm run local`; removed when it stops.";
const RPC = "http://127.0.0.1:8545";
const FUNCTION_URL = "http://127.0.0.1:8000";
const SITE = "http://localhost:3000";

let envWritten = false;
function shutdown(code = 0) {
  stopAll();
  if (envWritten && existsSync(ENV_FILE)) rmSync(ENV_FILE);
  process.exit(code);
}
process.on("SIGINT", () => {
  console.log("\nStopping…");
  shutdown(0);
});
process.on("SIGTERM", () => shutdown(0));

function step(text) {
  console.log(`\n> ${text}`);
}

async function main() {
  if (!available("deno")) {
    throw new Error(
      "Deno is not installed. Install it with one of:\n" +
        "  winget install DenoLand.Deno          (Windows)\n" +
        "  npm install -g deno\n" +
        "  https://docs.deno.com/runtime/getting_started/installation/\n" +
        "then open a new terminal and run `npm run local` again.",
    );
  }
  if (!existsSync(join(ROOT, "node_modules", "hardhat"))) {
    throw new Error("Run `npm install` in the repository root first.");
  }
  for (const [url, what] of [
    [RPC, "port 8545 (Hardhat)"],
    [FUNCTION_URL, "port 8000 (job board)"],
    [SITE, "port 3000 (website)"],
  ]) {
    if (await inUse(url)) throw new Error(`Something is already running on ${what}. Stop it and try again.`);
  }
  if (existsSync(ENV_FILE) && !readFileSync(ENV_FILE, "utf8").startsWith(ENV_MARKER)) {
    throw new Error(
      `${ENV_FILE} exists and was not written by this script. Rename it, then run again.`,
    );
  }
  mkdirSync(LOCAL, { recursive: true });

  step("Compiling contracts");
  const artifact = join(ROOT, "artifacts", "contracts", "EngagementEscrow.sol", "EngagementEscrow.json");
  run("npx", ["hardhat", "compile"], { cwd: ROOT, succeeded: () => existsSync(artifact) });

  step("Starting a local Hardhat chain on " + RPC);
  const keys = [];
  start("hardhat", "npx", ["hardhat", "node"], {
    cwd: ROOT,
    logFile: join(LOCAL, "hardhat-node.log"),
    onLine: (line) => {
      const key = /Private Key:\s*(0x[0-9a-fA-F]{64})/.exec(line);
      if (key) keys.push(key[1]);
    },
  });
  await waitFor("the Hardhat chain", async () => (await rpc(RPC, "eth_chainId")) !== undefined);

  step("Deploying contracts and verifying two providers");
  const stackFile = join(LOCAL, "stack.json");
  const setupStarted = Date.now();
  run("npx", ["hardhat", "run", "scripts/local-setup.js", "--network", "localhost"], {
    cwd: ROOT,
    succeeded: () => existsSync(stackFile) && statSync(stackFile).mtimeMs >= setupStarted - 1000,
  });
  const stack = JSON.parse(readFileSync(stackFile, "utf8"));

  step("Starting the job-board function under Deno on " + FUNCTION_URL);
  start(
    "job-board",
    "deno",
    ["run", "-A", "--config", "supabase/tests/e2e/deno.json", "supabase/functions/job-board/index.ts"],
    {
      cwd: ROOT,
      logFile: join(LOCAL, "job-board.log"),
      env: {
        SUPABASE_URL: "http://local",
        SUPABASE_SERVICE_ROLE_KEY: "local",
        DIDLAB_RPC: RPC,
        REGISTRY_ADDRESS: stack.registry,
        ESCROW_ADDRESS: stack.escrow,
      },
    },
  );
  await waitFor(
    "the job-board function",
    async () => {
      const res = await fetch(FUNCTION_URL, { method: "POST", body: JSON.stringify({ action: "list_jobs" }) });
      return res.ok;
    },
    180_000,
  );

  writeFileSync(
    ENV_FILE,
    [
      ENV_MARKER,
      `NEXT_PUBLIC_SUPABASE_URL=${FUNCTION_URL}`,
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=local",
      `NEXT_PUBLIC_CHAIN_ID=${stack.chainId}`,
      "NEXT_PUBLIC_CHAIN_NAME=Hardhat Local",
      `NEXT_PUBLIC_RPC_URL=${RPC}`,
      `NEXT_PUBLIC_EXPLORER_URL=${SITE}/#`,
      `NEXT_PUBLIC_REGISTRY_ADDRESS=${stack.registry}`,
      `NEXT_PUBLIC_ESCROW_ADDRESS=${stack.escrow}`,
      `NEXT_PUBLIC_ESCROW_DEPLOY_BLOCK=${stack.escrowDeployBlock}`,
      "",
    ].join("\n"),
  );
  envWritten = true;

  if (!existsSync(join(FRONTEND, "node_modules", "next"))) {
    step("Installing frontend dependencies");
    run("npm", ["install"], { cwd: FRONTEND });
  }

  step("Starting the website on " + SITE);
  for (let attempt = 1; ; attempt++) {
    const site = start("website", "npm", ["run", "dev"], { cwd: FRONTEND, logFile: join(LOCAL, `website.log`) });
    const exited = new Promise((resolve) => site.on("exit", () => resolve("exited")));
    const ready = waitFor("the website", async () => (await fetch(SITE)).ok, 180_000).then(() => "ready");
    if ((await Promise.race([ready, exited])) === "ready") break;
    if (attempt >= 2) throw new Error("The website stopped while starting. See .local/website.log.");
    console.log("  next dev exited during start-up; starting it again");
  }

  const a = stack.accounts;
  const roles = [
    ["Verifier (can verify more providers)", a.verifier, keys[0]],
    ["Client", a.client, keys[1]],
    ["Provider 1 (verified)", a.provider1, keys[2]],
    ["Provider 2 (verified)", a.provider2, keys[3]],
    ["Not verified (use it to try the identity check)", a.unverified, keys[4]],
  ];
  console.log(`
==========================================================================
 ServicePortal is running locally:  ${SITE}
==========================================================================

MetaMask network (the site's "Wrong network" button adds it for you):
  Network name   Hardhat Local
  RPC URL        ${RPC}
  Chain ID       ${stack.chainId}
  Currency       ETH (shown as TRUST in the site)

Test accounts, each funded with 10000 ETH. Import the ones you need into
MetaMask (Add account > Import account > paste the private key).
These are Hardhat's public test keys: never send real funds to them.
`);
  for (const [role, address, key] of roles) {
    console.log(`  ${role}\n    ${address}\n    ${key ?? "(see .local/hardhat-node.log)"}\n`);
  }
  console.log(`Contracts
  ProviderVerify    ${stack.registry}
  EngagementEscrow  ${stack.escrow}

Logs are in .local/. Jobs and bids are kept in memory and the chain resets,
so everything starts empty next time. After a restart, reset MetaMask's
account history (Settings > Advanced > Clear activity tab data) or it will
send transactions with old nonces.

Press Ctrl+C to stop.`);
}

main().catch((error) => {
  console.error(`\n${error.message ?? error}`);
  shutdown(1);
});
