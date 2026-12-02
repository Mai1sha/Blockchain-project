import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ageOn, credentialPreimage, decodeBase64, encodeBase64, providerState, validateKyc, validateReview } from "./kyc.ts";
import { RequestError } from "./logic.ts";
import { issueSession, readSession, SESSION_TTL_MS } from "./session.ts";

const NOW = Date.parse("2026-12-01T09:00:00Z");
const PNG = encodeBase64(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]));

const valid = () => ({
  legalName: "  Jane   Provider ",
  email: "Jane@Example.com",
  country: "Kenya",
  dateOfBirth: "1995-06-15",
  idType: "passport",
  idNumber: "ab1234567",
  consent: true,
  document: { type: "image/png", data: PNG },
});

function rejects(fn: () => unknown, pattern: RegExp) {
  assert.throws(fn, (e: unknown) => e instanceof RequestError && pattern.test(e.message));
}

async function rejectsAsync(promise: Promise<unknown>, pattern: RegExp) {
  await assert.rejects(promise, (e: unknown) => e instanceof RequestError && e.status === 401 && pattern.test(e.message));
}

describe("sessions", () => {
  it("issues a token that reads back as the same wallet", async () => {
    const { token, claims } = await issueSession("secret", "0xABCDEF0000000000000000000000000000000001", NOW);
    assert.equal(claims.wallet, "0xabcdef0000000000000000000000000000000001");
    assert.equal(claims.exp, NOW + SESSION_TTL_MS);
    const read = await readSession("secret", token, NOW + 1000);
    assert.equal(read.wallet, claims.wallet);
  });

  it("rejects expired, tampered, wrongly signed and malformed tokens", async () => {
    const { token } = await issueSession("secret", "0x0000000000000000000000000000000000000001", NOW);
    await rejectsAsync(readSession("secret", token, NOW + SESSION_TTL_MS + 1), /expired/);
    await rejectsAsync(readSession("other-secret", token, NOW), /not valid/);
    const [body, sig] = token.split(".");
    const forged = btoa(JSON.stringify({ wallet: "0x0000000000000000000000000000000000000002", iat: NOW, exp: NOW + 1e9 }))
      .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    await rejectsAsync(readSession("secret", `${forged}.${sig}`, NOW), /not valid/);
    await rejectsAsync(readSession("secret", `${body}.x${sig.slice(1)}`, NOW), /not valid/);
    await rejectsAsync(readSession("secret", "nonsense", NOW), /missing or malformed/);
    await rejectsAsync(readSession("secret", undefined, NOW), /missing or malformed/);
  });
});

describe("KYC application validation", () => {
  it("accepts a complete application and normalises it", () => {
    const k = validateKyc(valid(), NOW);
    assert.equal(k.legalName, "Jane Provider");
    assert.equal(k.email, "jane@example.com");
    assert.equal(k.idNumber, "AB1234567");
    assert.equal(k.document.extension, "png");
    assert.equal(k.document.bytes.length, 11);
  });

  it("rejects missing or invalid fields", () => {
    rejects(() => validateKyc({ ...valid(), legalName: "J" }, NOW), /legal name/);
    rejects(() => validateKyc({ ...valid(), email: "not-an-email" }, NOW), /Email is not valid/);
    rejects(() => validateKyc({ ...valid(), dateOfBirth: "15/06/1995" }, NOW), /Date of birth/);
    rejects(() => validateKyc({ ...valid(), idType: "library_card" }, NOW), /ID document type/);
    rejects(() => validateKyc({ ...valid(), idNumber: "AB<script>" }, NOW), /letters, digits/);
    rejects(() => validateKyc({ ...valid(), consent: false }, NOW), /agree/);
  });

  it("requires providers to be adults", () => {
    rejects(() => validateKyc({ ...valid(), dateOfBirth: "2010-01-01" }, NOW), /18 years/);
    assert.equal(ageOn("2008-12-01", NOW), 18);
    assert.equal(ageOn("2008-12-02", NOW), 17);
  });

  it("checks the document type and size", () => {
    rejects(() => validateKyc({ ...valid(), document: undefined }, NOW), /Attach/);
    rejects(() => validateKyc({ ...valid(), document: { type: "text/html", data: PNG } }, NOW), /PDF, JPG or PNG/);
    rejects(() => validateKyc({ ...valid(), document: { type: "image/png", data: "%%%" } }, NOW), /could not be read/);
    const big = encodeBase64(new Uint8Array(3 * 1024 * 1024 + 1));
    rejects(() => validateKyc({ ...valid(), document: { type: "image/png", data: big } }, NOW), /3 MB/);
  });

  it("round-trips base64, including data URLs", () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252]);
    assert.deepEqual(decodeBase64(encodeBase64(bytes)), bytes);
    assert.deepEqual(decodeBase64(`data:image/png;base64,${encodeBase64(bytes)}`), bytes);
  });
});

describe("review and on-chain status", () => {
  it("requires a reason to reject", () => {
    assert.deepEqual(validateReview({ decision: "approve" }), { decision: "approve", note: "" });
    rejects(() => validateReview({ decision: "reject", note: "no" }), /reason/);
    assert.equal(validateReview({ decision: "reject", note: "Photo unreadable" }).note, "Photo unreadable");
    rejects(() => validateReview({ decision: "maybe" }), /approve or reject/);
  });

  it("derives the provider state, including expiry", () => {
    const now = 1_800_000_000;
    assert.equal(providerState({ status: 0, verifiedAt: 0, expiresAt: 0 }, now).state, "none");
    assert.equal(providerState({ status: 1, verifiedAt: 1, expiresAt: now + 10 }, now).state, "verified");
    assert.equal(providerState({ status: 1, verifiedAt: 1, expiresAt: now - 10 }, now).state, "expired");
    assert.equal(providerState({ status: 2, verifiedAt: 1, expiresAt: now + 10 }, now).state, "suspended");
    assert.equal(providerState({ status: 3, verifiedAt: 1, expiresAt: now + 10 }, now).state, "revoked");
  });

  it("builds the on-chain credential from a random id, never personal data", () => {
    const pre = credentialPreimage("6f1c2c1e-6a3b-4f7e-9d2a-0b1c2d3e4f50");
    assert.equal(pre, "serviceportal-kyc-credential:6f1c2c1e-6a3b-4f7e-9d2a-0b1c2d3e4f50");
  });
});
