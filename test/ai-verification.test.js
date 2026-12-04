// Guided Lab 3 — Activity 9: tests that verify claims made by the AI audit.
// Each test PASSES when the AI's claim is true of the current contracts.

const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture, time } = require("@nomicfoundation/hardhat-network-helpers");

const HOUR = 60 * 60;
const DAY = 24 * HOUR;
const AMOUNT = ethers.parseEther("1");
const SPEC_HASH = ethers.id("spec");
const DELIVERABLE_HASH = ethers.id("deliverable");
const CREDENTIAL_HASH = ethers.id("credential");

async function baseFixture() {
  const [admin, verifier, provider, client, attacker, other] = await ethers.getSigners();
  const registry = await (await ethers.getContractFactory("ProviderVerify")).deploy(0, admin.address, verifier.address);
  const escrow = await (await ethers.getContractFactory("EngagementEscrow")).deploy(await registry.getAddress());
  await registry.connect(verifier).verifyProvider(provider.address, (await time.latest()) + 30 * DAY, CREDENTIAL_HASH);
  return { registry, escrow, admin, verifier, provider, client, attacker, other };
}

async function acceptedFixture() {
  const f = await baseFixture();
  await f.escrow.connect(f.client).createEngagement(f.provider.address, SPEC_HASH, 180 * DAY, DAY, { value: AMOUNT });
  await f.escrow.connect(f.provider).acceptEngagement(1);
  return { ...f, id: 1 };
}

describe("AI audit verification", function () {
  it("AI-3: after reviewBy, a third party can front-run the client's late confirmation and record clientConfirmed = false", async function () {
    const { escrow, client, provider, attacker, id } = await loadFixture(acceptedFixture);
    await escrow.connect(provider).submitDelivery(id, DELIVERABLE_HASH);
    const { reviewBy } = await escrow.getEngagement(id);
    await time.increaseTo(reviewBy + 1n);

    // attacker's tx lands first
    await escrow.connect(attacker).completeAfterReviewWindow(id);
    // the client's confirmation now fails, and the record says "timeout", not "confirmed"
    await expect(escrow.connect(client).acceptDelivery(id)).to.be.revertedWithCustomError(escrow, "InvalidState");
    expect((await escrow.getEngagement(id)).clientConfirmed).to.equal(false);
  });

  it("AI-4: once Accepted, neither party can cancel before deliverBy, even by agreement", async function () {
    const { escrow, client, provider, id } = await loadFixture(acceptedFixture);
    await expect(escrow.connect(provider).declineEngagement(id)).to.be.revertedWithCustomError(escrow, "InvalidState");
    await expect(escrow.connect(client).cancelEngagement(id)).to.be.revertedWithCustomError(escrow, "InvalidState");
    await expect(escrow.connect(client).cancelOverdue(id)).to.be.revertedWithCustomError(escrow, "DeadlineNotReached");

    // with a 180-day delivery period, the client's refund is first reachable just after deliverBy
    const { deliverBy } = await escrow.getEngagement(id);
    expect(deliverBy - BigInt(await time.latest())).to.be.closeTo(BigInt(180 * DAY), 5n);
  });

  it("AI-5a: renewing a verification overwrites the original verifiedAt", async function () {
    const { registry, verifier, provider } = await loadFixture(baseFixture);
    const first = (await registry.getProvider(provider.address)).verifiedAt;
    await time.increase(10 * DAY);
    await registry.connect(verifier).verifyProvider(provider.address, (await time.latest()) + 60 * DAY, CREDENTIAL_HASH);
    const second = (await registry.getProvider(provider.address)).verifiedAt;
    expect(second).to.be.greaterThan(first);
  });

  it("AI-6: one person holding a verified provider wallet and a second wallet can build clientConfirmed = true records", async function () {
    const { escrow, provider, other } = await loadFixture(baseFixture);
    // `other` is the same person's second wallet, acting as the client
    await escrow.connect(other).createEngagement(provider.address, SPEC_HASH, HOUR, HOUR, { value: 1n });
    await escrow.connect(provider).acceptEngagement(1);
    await escrow.connect(provider).submitDelivery(1, DELIVERABLE_HASH);
    await escrow.connect(other).acceptDelivery(1);
    expect((await escrow.getEngagement(1)).clientConfirmed).to.equal(true);
  });

  it("AI-6 limit: the self-dealing needs a provider wallet that is already verified", async function () {
    const { escrow, attacker, other } = await loadFixture(baseFixture);
    await expect(
      escrow.connect(other).createEngagement(attacker.address, SPEC_HASH, HOUR, HOUR, { value: 1n })
    ).to.be.revertedWithCustomError(escrow, "ProviderNotVerified");
  });
});