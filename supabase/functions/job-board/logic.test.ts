import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildChallengeMessage,
  buildSpecText,
  canonicalJson,
  DAY_SECONDS,
  engagementMismatches,
  formatTrust,
  isSignedOperation,
  normalizeSignedPayload,
  normalizeWallet,
  parseTrust,
  RequestError,
  requireEngagementId,
  validateBid,
  validatePostJob,
} from "./logic.ts";

const NOW = Date.parse("2026-11-28T12:00:00Z");
const HOUR = 60 * 60 * 1000;
const JOB_ID = "6f1c2c1e-6a3b-4f7e-9d2a-0b1c2d3e4f50";
const BID_ID = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const CLIENT = "0x1111111111111111111111111111111111111111";
const PROVIDER = "0x2222222222222222222222222222222222222222";

const validJob = () => ({
  title: "Landing page design",
  description: "Design a one-page landing site with two revisions.",
  budget: "0.5",
  bidDeadline: new Date(NOW + 24 * HOUR).toISOString(),
  reviewDays: 3,
});

function rejects(fn: () => unknown, pattern: RegExp) {
  assert.throws(fn, (error: unknown) => error instanceof RequestError && pattern.test(error.message));
}

describe("amounts", () => {
  it("parses TRUST amounts into wei and formats them back", () => {
    assert.equal(parseTrust("1"), 10n ** 18n);
    assert.equal(parseTrust("0.25"), 25n * 10n ** 16n);
    assert.equal(parseTrust("0.000000000000000001"), 1n);
    assert.equal(formatTrust(1500000000000000000n), "1.5");
    assert.equal(formatTrust("1000000000000000000"), "1");
  });

  it("rejects zero, negative, malformed, too precise and huge amounts", () => {
    rejects(() => parseTrust("0"), /greater than zero/);
    rejects(() => parseTrust("-1"), /TRUST amount/);
    rejects(() => parseTrust("abc"), /TRUST amount/);
    rejects(() => parseTrust("1.0000000000000000001"), /TRUST amount/);
    rejects(() => parseTrust("1000001"), /at most/);
    rejects(() => parseTrust(undefined), /required/);
  });
});

describe("post_job validation", () => {
  it("accepts a valid job and normalises it", () => {
    const job = validatePostJob(validJob(), NOW);
    assert.equal(job.budgetWei, (5n * 10n ** 17n).toString());
    assert.equal(job.reviewDays, 3);
    assert.equal(job.bidDeadline, new Date(NOW + 24 * HOUR).toISOString());
  });

  it("treats an empty budget as no budget", () => {
    assert.equal(validatePostJob({ ...validJob(), budget: "" }, NOW).budgetWei, null);
  });

  it("rejects short titles, short descriptions and bad review periods", () => {
    rejects(() => validatePostJob({ ...validJob(), title: "ab" }, NOW), /Title/);
    rejects(() => validatePostJob({ ...validJob(), description: "short" }, NOW), /Description/);
    rejects(() => validatePostJob({ ...validJob(), reviewDays: 0 }, NOW), /Review period/);
    rejects(() => validatePostJob({ ...validJob(), reviewDays: 31 }, NOW), /Review period/);
    rejects(() => validatePostJob({ ...validJob(), reviewDays: 1.5 }, NOW), /Review period/);
  });

  it("requires the bidding deadline to be between 15 minutes and 60 days away", () => {
    rejects(() => validatePostJob({ ...validJob(), bidDeadline: new Date(NOW + 60_000).toISOString() }, NOW), /15 minutes/);
    rejects(() => validatePostJob({ ...validJob(), bidDeadline: new Date(NOW - HOUR).toISOString() }, NOW), /15 minutes/);
    rejects(() => validatePostJob({ ...validJob(), bidDeadline: new Date(NOW + 61 * 24 * HOUR).toISOString() }, NOW), /60 days/);
    rejects(() => validatePostJob({ ...validJob(), bidDeadline: "not a date" }, NOW), /valid date/);
  });
});

describe("submit_bid validation", () => {
  it("accepts a valid bid", () => {
    const bid = validateBid({ jobId: JOB_ID.toUpperCase(), amount: "0.4", deliveryDays: "7", message: " Hi " });
    assert.deepEqual(bid, { jobId: JOB_ID, amountWei: (4n * 10n ** 17n).toString(), deliveryDays: 7, message: "Hi" });
  });

  it("rejects bad job ids, amounts and delivery times", () => {
    rejects(() => validateBid({ jobId: "1", amount: "1", deliveryDays: 7 }), /Job/);
    rejects(() => validateBid({ jobId: JOB_ID, amount: "0", deliveryDays: 7 }), /greater than zero/);
    rejects(() => validateBid({ jobId: JOB_ID, amount: "1", deliveryDays: 0 }), /Delivery time/);
    rejects(() => validateBid({ jobId: JOB_ID, amount: "1", deliveryDays: 181 }), /Delivery time/);
    rejects(() => validateBid({ jobId: JOB_ID, amount: "1", deliveryDays: 7, message: "x".repeat(2001) }), /Message/);
  });
});

describe("signed requests", () => {
  it("knows which operations need a signature", () => {
    assert.ok(isSignedOperation("submit_bid"));
    assert.ok(!isSignedOperation("list_jobs"));
    assert.ok(!isSignedOperation("link_engagement"));
    assert.ok(!isSignedOperation("drop_table"));
  });

  it("produces the same normalised payload for equivalent input", () => {
    const a = normalizeSignedPayload("submit_bid", { jobId: JOB_ID, amount: "0.50", deliveryDays: 7 }, NOW);
    const b = normalizeSignedPayload("submit_bid", { deliveryDays: "7", amount: "0.5", jobId: JOB_ID.toUpperCase() }, NOW);
    assert.equal(canonicalJson(a.normalized), canonicalJson(b.normalized));
    assert.match(a.summary, /Bid 0\.5 TRUST, delivery in 7 day/);
  });

  it("serialises objects with sorted keys", () => {
    assert.equal(canonicalJson({ b: 1, a: { d: [2, "x"], c: null } }), '{"a":{"c":null,"d":[2,"x"]},"b":1}');
    assert.equal(canonicalJson({ a: undefined, b: 1 }), '{"b":1}');
  });

  it("puts the action, wallet, request hash and nonce in the signing message", () => {
    const message = buildChallengeMessage({
      operation: "select_bid",
      wallet: CLIENT,
      summary: "Select bid",
      payloadHash: "0xabc",
      issuedAt: "2026-11-28T12:00:00.000Z",
      expiresAt: "2026-11-28T12:05:00.000Z",
      nonce: BID_ID,
    });
    assert.match(message, /^ServicePortal job board/);
    assert.match(message, /Action: select_bid/);
    assert.match(message, new RegExp(`Wallet: ${CLIENT}`));
    assert.match(message, /Request hash: 0xabc/);
    assert.match(message, new RegExp(`Nonce: ${BID_ID}$`));
  });

  it("normalises wallets and rejects non-addresses", () => {
    assert.equal(normalizeWallet("0xABCDEFabcdef0000000000000000000000000000"), "0xabcdefabcdef0000000000000000000000000000");
    rejects(() => normalizeWallet("0x123"), /wallet/);
    rejects(() => normalizeWallet(42), /wallet/);
  });
});

describe("specification and funding checks", () => {
  const job = { id: JOB_ID, title: "Logo", description: "Three logo concepts", review_days: 3 };
  const bid = { amount_wei: (4n * 10n ** 17n).toString(), delivery_days: 7 };

  it("builds a spec text with the agreed terms and no wallet addresses", () => {
    const spec = buildSpecText(job, bid);
    assert.match(spec, /Agreed price: 0\.4 TRUST/);
    assert.match(spec, /Delivery period: 7 day/);
    assert.match(spec, /Review period: 3 day/);
    assert.doesNotMatch(spec, /0x[0-9a-f]{40}/i);
  });

  it("keeps the spec on one line so it can be pasted into a one-line input", () => {
    const spec = buildSpecText({ ...job, description: "Line one\n\nLine   two\t" }, bid);
    assert.doesNotMatch(spec, /[\r\n\t]/);
    assert.match(spec, /Description: Line one Line two \|/);
    assert.equal(spec, spec.trim());
  });

  const expected = {
    client: CLIENT,
    provider: PROVIDER,
    amountWei: bid.amount_wei,
    specHash: "0x" + "ab".repeat(32),
    deliveryDays: 7,
    reviewDays: 3,
  };
  const matching = {
    client: CLIENT.toUpperCase().replace("0X", "0x"),
    provider: PROVIDER,
    status: 1,
    amount: BigInt(bid.amount_wei),
    specHash: expected.specHash,
    deliveryPeriod: 7 * DAY_SECONDS,
    reviewPeriod: 3 * DAY_SECONDS,
  };

  it("accepts an engagement that matches the selected bid", () => {
    assert.deepEqual(engagementMismatches(matching, expected), []);
  });

  it("reports every field that does not match", () => {
    assert.deepEqual(
      engagementMismatches(
        { ...matching, provider: CLIENT, amount: 1n, deliveryPeriod: DAY_SECONDS, specHash: "0x" + "00".repeat(32) },
        expected,
      ),
      ["provider wallet", "amount", "specification hash", "delivery period"],
    );
    assert.deepEqual(engagementMismatches({ ...matching, status: 0 }, expected), ["engagement does not exist"]);
  });

  it("validates engagement ids", () => {
    assert.equal(requireEngagementId("12"), "12");
    assert.equal(requireEngagementId(7n), "7");
    rejects(() => requireEngagementId("0"), /positive/);
    rejects(() => requireEngagementId("1e3"), /positive/);
  });
});
