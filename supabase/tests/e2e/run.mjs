import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { available, inUse, rpc, run, start, stopAll, waitFor } from "../../../scripts/lib/processes.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const RPC = "http://127.0.0.1:8545";
const tmp = mkdtempSync(join(tmpdir(), "jobboard-e2e-"));
const addressesFile = join(tmp, "addresses.json");

function finish(code) {
  stopAll();
  rmSync(tmp, { recursive: true, force: true });
  process.exit(code);
}
process.on("SIGINT", () => finish(130));

async function main() {
  if (!available("deno")) throw new Error("Deno 2 is required: https://docs.deno.com/runtime/getting_started/installation/");
  if (await inUse(RPC)) throw new Error("Port 8545 is in use (is `npm run local` running?). Stop it first.");
  if (await inUse("http://127.0.0.1:8000")) throw new Error("Port 8000 is in use. Stop whatever is using it first.");

  const artifact = join(ROOT, "artifacts", "contracts", "EngagementEscrow.sol", "EngagementEscrow.json");
  run("npx", ["hardhat", "compile", "--quiet"], { cwd: ROOT, succeeded: () => existsSync(artifact) });
  start("hardhat", "npx", ["hardhat", "node"], { cwd: ROOT, logFile: join(tmp, "node.log") });
  await waitFor("the Hardhat node", async () => (await rpc(RPC, "eth_chainId")) !== undefined);

  const flow = start("flow", "deno", ["run", "-A", "--config", "supabase/tests/e2e/deno.json", "supabase/tests/e2e/flow.ts"], {
    cwd: ROOT,
    env: { ADDRESSES_FILE: addressesFile },
    inherit: true,
  });
  const flowDone = new Promise((resolve) => flow.on("exit", (code) => resolve(code ?? 1)));

  await waitFor("contract deployment", async () => existsSync(addressesFile), 180_000);
  const { registry, escrow } = JSON.parse(readFileSync(addressesFile, "utf8"));
  start("job-board", "deno", ["run", "-A", "--config", "supabase/tests/e2e/deno.json", "supabase/functions/job-board/index.ts"], {
    cwd: ROOT,
    logFile: join(tmp, "fn.log"),
    env: {
      SUPABASE_URL: "http://fake",
      SUPABASE_SERVICE_ROLE_KEY: "fake",
      DIDLAB_RPC: RPC,
      REGISTRY_ADDRESS: registry,
      ESCROW_ADDRESS: escrow,
    },
  });

  finish(await flowDone);
}

main().catch((error) => {
  console.error(error.message ?? error);
  finish(1);
});
