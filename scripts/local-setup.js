const { ethers, network } = require("hardhat");
const fs = require("fs");
const path = require("path");

async function main() {
  if (network.name !== "localhost" && network.name !== "hardhat") {
    throw new Error("local-setup.js only runs against a local Hardhat node.");
  }

  const [deployer, client, provider1, provider2, unverified] = await ethers.getSigners();

  const Registry = await ethers.getContractFactory("ProviderVerify");
  const registry = await Registry.deploy(0, deployer.address, deployer.address);
  await registry.waitForDeployment();

  const Escrow = await ethers.getContractFactory("EngagementEscrow");
  const escrow = await Escrow.deploy(await registry.getAddress());
  const escrowReceipt = await escrow.deploymentTransaction().wait();

  const latest = await ethers.provider.getBlock("latest");
  const expiresAt = Number(latest.timestamp) + 365 * 24 * 60 * 60;
  for (const p of [provider1, provider2]) {
    const tx = await registry.verifyProvider(p.address, expiresAt, ethers.id(`local-credential-${p.address}`));
    await tx.wait();
  }

  const out = {
    chainId: Number((await ethers.provider.getNetwork()).chainId),
    rpcUrl: "http://127.0.0.1:8545",
    registry: await registry.getAddress(),
    escrow: await escrow.getAddress(),
    escrowDeployBlock: escrowReceipt.blockNumber,
    accounts: {
      verifier: deployer.address,
      client: client.address,
      provider1: provider1.address,
      provider2: provider2.address,
      unverified: unverified.address,
    },
  };

  const dir = path.join(__dirname, "..", ".local");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "stack.json"), JSON.stringify(out, null, 2) + "\n");
  console.log(`Deployed ProviderVerify ${out.registry} and EngagementEscrow ${out.escrow}`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
