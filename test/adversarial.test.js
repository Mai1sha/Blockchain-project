// Guided Lab 3 — Activity 7: adversarial tests for ProviderVerify and EngagementEscrow.
// Each test targets a role boundary, hostile input, or ordering assumption from the
// Activity 6 audit that the existing 61 tests do not already cover.
// Tests marked [FINDING] PASS while the weakness exists: they document current behaviour.
// Tests marked [FIXED] were [FINDING] tests rewritten in Activity 10 to guard the fix.

const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture, time } = require("@nomicfoundation/hardhat-network-helpers");

const HOUR = 60 * 60;
const DAY = 24 * HOUR;
const AMOUNT = ethers.parseEther("1");
const SPEC_HASH = ethers.id("spec");
const DELIVERABLE_HASH = ethers.id("deliverable");
const CREDENTIAL_HASH = ethers.id("credential");
const Status = { None: 0, Requested: 1, Accepted: 2, Delivered: 3, Completed: 4, Settled: 5, Cancelled: 6, Refunded: 7 };

async function baseFixture() {
  const [admin, verifier, provider, client, attacker, other] = await ethers.getSigners();
  const Registry = await ethers.getContractFactory("ProviderVerify");
  const registry = await Registry.deploy(0, admin.address, verifier.address);
  const Escrow = await ethers.getContractFactory("EngagementEscrow");
  const escrow = await Escrow.deploy(await registry.getAddress());
  await registry.connect(verifier).verifyProvider(provider.address, (await time.latest()) + 30 * DAY, CREDENTIAL_HASH);
  return { registry, escrow, admin, verifier, provider, client, attacker, other };
}

async function requestedFixture() {
  const f = await baseFixture();
  await f.escrow.connect(f.client).createEngagement(f.provider.address, SPEC_HASH, DAY, DAY, { value: AMOUNT });
  return { ...f, id: 1 };
}

async function acceptedFixture() {
  const f = await requestedFixture();
  await f.escrow.connect(f.provider).acceptEngagement(f.id);
  return f;
}

async function deliveredFixture() {
  const f = await acceptedFixture();
  await f.escrow.connect(f.provider).submitDelivery(f.id, DELIVERABLE_HASH);
  return f;
}

describe("Adversarial — ProviderVerify", function () {
  describe("access control: role boundaries", function () {
    it("an account without VERIFIER_ROLE cannot suspend a provider", async function () {
      const { registry, provider, attacker } = await loadFixture(baseFixture);
      await expect(registry.connect(attacker).suspendProvider(provider.address))
        .to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount")
        .withArgs(attacker.address, await registry.VERIFIER_ROLE());
    });

    it("a VERIFIER cannot revoke: revocation is admin-only", async function () {
      const { registry, verifier, provider } = await loadFixture(baseFixture);
      await expect(registry.connect(verifier).revokeProvider(provider.address))
        .to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount")
        .withArgs(verifier.address, await registry.DEFAULT_ADMIN_ROLE());
    });

    it("a VERIFIER cannot grant VERIFIER_ROLE to another account", async function () {
      const { registry, verifier, attacker } = await loadFixture(baseFixture);
      await expect(registry.connect(verifier).grantRole(await registry.VERIFIER_ROLE(), attacker.address))
        .to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount");
    });

    it("the admin role cannot be handed over with grantRole (two-step transfer is enforced)", async function () {
      const { registry, admin, attacker } = await loadFixture(baseFixture);
      await expect(
        registry.connect(admin).grantRole(await registry.DEFAULT_ADMIN_ROLE(), attacker.address)
      ).to.be.revertedWithCustomError(registry, "AccessControlEnforcedDefaultAdminRules");
    });
  });

  describe("input validation: hostile constructor and function inputs", function () {
    it("constructor rejects a zero verifier and a zero admin", async function () {
      const { registry, admin, verifier } = await loadFixture(baseFixture);
      const Registry = await ethers.getContractFactory("ProviderVerify");
      await expect(Registry.deploy(0, admin.address, ethers.ZeroAddress)).to.be.revertedWithCustomError(
        registry,
        "ZeroAddress"
      );
      await expect(Registry.deploy(0, ethers.ZeroAddress, verifier.address)).to.be.revertedWithCustomError(
        registry,
        "AccessControlInvalidDefaultAdmin"
      );
    });

    it("rejects an expiry equal to the current block timestamp", async function () {
      const { registry, verifier, other } = await loadFixture(baseFixture);
      const next = (await time.latest()) + 10;
      await time.setNextBlockTimestamp(next);
      await expect(
        registry.connect(verifier).verifyProvider(other.address, next, CREDENTIAL_HASH)
      ).to.be.revertedWithCustomError(registry, "InvalidExpiry");
    });

    it("a provider is no longer verified at exactly expiresAt", async function () {
      const { registry, verifier, other } = await loadFixture(baseFixture);
      const expiresAt = (await time.latest()) + HOUR;
      await registry.connect(verifier).verifyProvider(other.address, expiresAt, CREDENTIAL_HASH);
      await time.increaseTo(expiresAt);
      expect(await registry.isVerifiedProvider(other.address)).to.equal(false);
    });

    it("[FIXED PV-1] rejects a zero credential hash", async function () {
      const { registry, verifier, other } = await loadFixture(baseFixture);
      const expiry = (await time.latest()) + DAY;
      // first assertion fails cleanly on the pre-fix contract (which has no InvalidCredential error)
      await expect(registry.connect(verifier).verifyProvider(other.address, expiry, ethers.ZeroHash)).to.be.reverted;
      await expect(
        registry.connect(verifier).verifyProvider(other.address, expiry, ethers.ZeroHash)
      ).to.be.revertedWithCustomError(registry, "InvalidCredential");
    });

    it("[FIXED PV-2] rejects an expiry at the uint48 maximum", async function () {
      const { registry, verifier, other } = await loadFixture(baseFixture);
      await expect(
        registry.connect(verifier).verifyProvider(other.address, 2n ** 48n - 1n, CREDENTIAL_HASH)
      ).to.be.revertedWithCustomError(registry, "InvalidExpiry");
    });

    it("[FIXED PV-2] expiry is capped at exactly 366 days from now", async function () {
      const { registry, verifier, other } = await loadFixture(baseFixture);
      const now = (await time.latest()) + 10;
      await time.setNextBlockTimestamp(now);
      await expect(
        registry.connect(verifier).verifyProvider(other.address, now + 366 * DAY + 1, CREDENTIAL_HASH)
      ).to.be.revertedWithCustomError(registry, "InvalidExpiry");
      await time.setNextBlockTimestamp(now + 1);
      await expect(
        registry.connect(verifier).verifyProvider(other.address, now + 1 + 366 * DAY, CREDENTIAL_HASH)
      ).to.emit(registry, "ProviderVerified");
    });
  });

  describe("compatibility with the app", function () {
    it("accepts the app's KYC expiry (browser time + 365 days) even when the browser clock runs ahead of the chain", async function () {
      const { registry, verifier, other } = await loadFixture(baseFixture);
      const chainNow = (await time.latest()) + 10;
      const browserNow = chainNow + 5 * 60; // browser clock 5 minutes ahead
      await time.setNextBlockTimestamp(chainNow);
      await expect(
        registry.connect(verifier).verifyProvider(other.address, browserNow + 365 * DAY, CREDENTIAL_HASH)
      ).to.emit(registry, "ProviderVerified");
    });
  });

  describe("state-ordering: transitions called out of order", function () {
    it("cannot suspend a provider that was never verified", async function () {
      const { registry, verifier, other } = await loadFixture(baseFixture);
      await expect(registry.connect(verifier).suspendProvider(other.address)).to.be.revertedWithCustomError(
        registry,
        "InvalidProviderStatus"
      );
    });

    it("cannot revoke a provider that was never verified", async function () {
      const { registry, admin, other } = await loadFixture(baseFixture);
      await expect(registry.connect(admin).revokeProvider(other.address)).to.be.revertedWithCustomError(
        registry,
        "InvalidProviderStatus"
      );
    });

    it("cannot revoke twice, and cannot suspend a revoked provider", async function () {
      const { registry, admin, verifier, provider } = await loadFixture(baseFixture);
      await registry.connect(admin).revokeProvider(provider.address);
      await expect(registry.connect(admin).revokeProvider(provider.address)).to.be.revertedWithCustomError(
        registry,
        "InvalidProviderStatus"
      );
      await expect(registry.connect(verifier).suspendProvider(provider.address)).to.be.revertedWithCustomError(
        registry,
        "InvalidProviderStatus"
      );
    });

    it("a suspended provider can be revoked, and then cannot be reinstated", async function () {
      const { registry, admin, verifier, provider } = await loadFixture(baseFixture);
      await registry.connect(verifier).suspendProvider(provider.address);
      await registry.connect(admin).revokeProvider(provider.address);
      await expect(
        registry.connect(verifier).verifyProvider(provider.address, (await time.latest()) + DAY, CREDENTIAL_HASH)
      ).to.be.revertedWithCustomError(registry, "ProviderIsRevoked");
    });
  });
});

describe("Adversarial — EngagementEscrow", function () {
  describe("state-ordering: deadline boundaries", function () {
    it("at exactly deliverBy the client cannot cancel overdue", async function () {
      const { escrow, client, id } = await loadFixture(acceptedFixture);
      const { deliverBy } = await escrow.getEngagement(id);
      await time.setNextBlockTimestamp(deliverBy);
      await expect(escrow.connect(client).cancelOverdue(id)).to.be.revertedWithCustomError(
        escrow,
        "DeadlineNotReached"
      );
    });

    it("at exactly deliverBy the provider can still deliver", async function () {
      const { escrow, provider, id } = await loadFixture(acceptedFixture);
      const { deliverBy } = await escrow.getEngagement(id);
      await time.setNextBlockTimestamp(deliverBy);
      await expect(escrow.connect(provider).submitDelivery(id, DELIVERABLE_HASH)).to.emit(escrow, "DeliverySubmitted");
    });

    it("nobody can force completion at exactly reviewBy", async function () {
      const { escrow, attacker, id } = await loadFixture(deliveredFixture);
      const { reviewBy } = await escrow.getEngagement(id);
      await time.setNextBlockTimestamp(reviewBy);
      await expect(escrow.connect(attacker).completeAfterReviewWindow(id)).to.be.revertedWithCustomError(
        escrow,
        "DeadlineNotReached"
      );
    });
  });

  describe("state-ordering: functions called out of order", function () {
    it("completeAfterReviewWindow cannot skip delivery (Accepted -> Completed is refused)", async function () {
      const { escrow, attacker, id } = await loadFixture(acceptedFixture);
      await time.increase(30 * DAY);
      await expect(escrow.connect(attacker).completeAfterReviewWindow(id)).to.be.revertedWithCustomError(
        escrow,
        "InvalidState"
      );
    });

    it("a provider cannot accept after the client cancelled", async function () {
      const { escrow, client, provider, id } = await loadFixture(requestedFixture);
      await escrow.connect(client).cancelEngagement(id);
      await expect(escrow.connect(provider).acceptEngagement(id)).to.be.revertedWithCustomError(
        escrow,
        "InvalidState"
      );
    });

    it("the provider cannot withdraw a cancelled engagement, and the client cannot refund a completed one", async function () {
      const a = await loadFixture(requestedFixture);
      await a.escrow.connect(a.client).cancelEngagement(a.id);
      await expect(a.escrow.connect(a.provider).withdraw(a.id)).to.be.revertedWithCustomError(a.escrow, "InvalidState");

      const b = await loadFixture(deliveredFixture);
      await b.escrow.connect(b.client).acceptDelivery(b.id);
      await expect(b.escrow.connect(b.client).withdrawRefund(b.id)).to.be.revertedWithCustomError(
        b.escrow,
        "InvalidState"
      );
    });

    it("Settled and Refunded are terminal: no further transition succeeds", async function () {
      const s = await loadFixture(deliveredFixture);
      await s.escrow.connect(s.client).acceptDelivery(s.id);
      await s.escrow.connect(s.provider).withdraw(s.id);
      await expect(s.escrow.connect(s.client).acceptDelivery(s.id)).to.be.revertedWithCustomError(s.escrow, "InvalidState");
      await expect(s.escrow.completeAfterReviewWindow(s.id)).to.be.revertedWithCustomError(s.escrow, "InvalidState");
      await expect(s.escrow.connect(s.client).withdrawRefund(s.id)).to.be.revertedWithCustomError(s.escrow, "InvalidState");
      await expect(s.escrow.connect(s.client).cancelOverdue(s.id)).to.be.revertedWithCustomError(s.escrow, "InvalidState");

      const r = await loadFixture(requestedFixture);
      await r.escrow.connect(r.client).cancelEngagement(r.id);
      await r.escrow.connect(r.client).withdrawRefund(r.id);
      await expect(r.escrow.connect(r.provider).acceptEngagement(r.id)).to.be.revertedWithCustomError(r.escrow, "InvalidState");
      await expect(r.escrow.connect(r.provider).withdraw(r.id)).to.be.revertedWithCustomError(r.escrow, "InvalidState");
      await expect(r.escrow.connect(r.client).cancelEngagement(r.id)).to.be.revertedWithCustomError(r.escrow, "InvalidState");
    });
  });

  describe("unchecked external calls: a recipient that rejects ETH", function () {
    it("a failed payout reverts with TransferFailed and leaves the funds withdrawable", async function () {
      const { registry, escrow, verifier, client } = await loadFixture(baseFixture);
      const Rejecting = await ethers.getContractFactory("RejectingProvider");
      const bad = await Rejecting.deploy();
      const badAddr = await bad.getAddress();
      const escrowAddr = await escrow.getAddress();

      await registry.connect(verifier).verifyProvider(badAddr, (await time.latest()) + 30 * DAY, CREDENTIAL_HASH);
      await escrow.connect(client).createEngagement(badAddr, SPEC_HASH, DAY, DAY, { value: AMOUNT });
      await bad.exec(escrowAddr, escrow.interface.encodeFunctionData("acceptEngagement", [1]));
      await bad.exec(escrowAddr, escrow.interface.encodeFunctionData("submitDelivery", [1, DELIVERABLE_HASH]));
      await escrow.connect(client).acceptDelivery(1);

      await expect(
        bad.exec(escrowAddr, escrow.interface.encodeFunctionData("withdraw", [1]))
      ).to.be.revertedWithCustomError(escrow, "TransferFailed");

      // the status rolled back with the revert: nothing was marked paid, nothing was lost
      expect((await escrow.getEngagement(1)).status).to.equal(Status.Completed);
      expect(await ethers.provider.getBalance(escrowAddr)).to.equal(AMOUNT);
    });
  });

  describe("findings: current behaviour documented", function () {
    it("[FINDING EE-1] once a provider submits any hash, the client has no on-chain way to dispute; funds release after reviewBy", async function () {
      const { escrow, client, provider, attacker, id } = await loadFixture(acceptedFixture);
      // provider submits a hash of nothing useful immediately after accepting
      await escrow.connect(provider).submitDelivery(id, ethers.id("junk"));

      // every client exit from Delivered is closed
      await expect(escrow.connect(client).cancelEngagement(id)).to.be.revertedWithCustomError(escrow, "InvalidState");
      await expect(escrow.connect(client).cancelOverdue(id)).to.be.revertedWithCustomError(escrow, "InvalidState");
      await expect(escrow.connect(client).withdrawRefund(id)).to.be.revertedWithCustomError(escrow, "InvalidState");

      // after the review window anyone completes, and the provider is paid
      const { reviewBy } = await escrow.getEngagement(id);
      await time.increaseTo(reviewBy + 1n);
      await escrow.connect(attacker).completeAfterReviewWindow(id);
      await expect(escrow.connect(provider).withdraw(id)).to.changeEtherBalance(provider, AMOUNT);
    });

    it("[FINDING EE-2] anyone can open a 1-wei engagement against any verified provider", async function () {
      const { escrow, attacker, provider } = await loadFixture(baseFixture);
      await expect(
        escrow.connect(attacker).createEngagement(provider.address, SPEC_HASH, HOUR, HOUR, { value: 1n })
      ).to.emit(escrow, "EngagementCreated");
    });
  });
});
