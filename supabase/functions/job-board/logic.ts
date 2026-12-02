export const LIMITS = {
  titleMin: 3,
  titleMax: 120,
  descriptionMin: 10,
  descriptionMax: 4000,
  messageMax: 2000,
  reviewDaysMin: 1,
  reviewDaysMax: 30,
  deliveryDaysMin: 1,
  deliveryDaysMax: 180,
  bidWindowMinMs: 15 * 60 * 1000,
  bidWindowMaxMs: 60 * 24 * 60 * 60 * 1000,
  maxTrust: 1_000_000n,
  maxOpenJobsPerClient: 20,
  challengeTtlMs: 5 * 60 * 1000,
} as const;

export const DAY_SECONDS = 24 * 60 * 60;
const WEI_PER_TRUST = 10n ** 18n;

export const SIGNED_OPERATIONS = [
  "post_job",
  "submit_bid",
  "withdraw_bid",
  "select_bid",
  "cancel_job",
  "list_bids",
  "my_bids",
] as const;
export type SignedOperation = (typeof SIGNED_OPERATIONS)[number];

export function isSignedOperation(value: unknown): value is SignedOperation {
  return typeof value === "string" && (SIGNED_OPERATIONS as readonly string[]).includes(value);
}

export class RequestError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export function normalizeWallet(value: unknown, field = "wallet"): string {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(value.trim())) {
    throw new RequestError(`${field} must be a 0x wallet address.`);
  }
  return value.trim().toLowerCase();
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function requireUuid(value: unknown, field: string): string {
  if (typeof value !== "string" || !UUID_RE.test(value)) {
    throw new RequestError(`${field} is not a valid id.`);
  }
  return value.toLowerCase();
}

function requireText(value: unknown, field: string, min: number, max: number): string {
  if (typeof value !== "string") throw new RequestError(`${field} is required.`);
  const text = value.trim();
  if (text.length < min) throw new RequestError(`${field} must be at least ${min} characters.`);
  if (text.length > max) throw new RequestError(`${field} must be at most ${max} characters.`);
  return text;
}

function requireInt(value: unknown, field: string, min: number, max: number): number {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isInteger(n) || n < min || n > max) {
    throw new RequestError(`${field} must be a whole number from ${min} to ${max}.`);
  }
  return n;
}

export function parseTrust(value: unknown, field = "amount"): bigint {
  if (typeof value !== "string" && typeof value !== "number") {
    throw new RequestError(`${field} is required.`);
  }
  const text = String(value).trim();
  const match = /^(\d+)(?:\.(\d{1,18}))?$/.exec(text);
  if (!match) throw new RequestError(`${field} must be a TRUST amount like 0.5 (max 18 decimals).`);
  const whole = BigInt(match[1]);
  const fraction = BigInt((match[2] ?? "").padEnd(18, "0"));
  const wei = whole * WEI_PER_TRUST + fraction;
  if (wei <= 0n) throw new RequestError(`${field} must be greater than zero.`);
  if (wei > LIMITS.maxTrust * WEI_PER_TRUST) {
    throw new RequestError(`${field} must be at most ${LIMITS.maxTrust} TRUST.`);
  }
  return wei;
}

export function formatTrust(wei: bigint | string): string {
  const value = typeof wei === "string" ? BigInt(wei) : wei;
  const whole = value / WEI_PER_TRUST;
  const fraction = (value % WEI_PER_TRUST).toString().padStart(18, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

export type PostJobInput = {
  title: string;
  description: string;
  budgetWei: string | null;
  bidDeadline: string;
  reviewDays: number;
};

export function validatePostJob(payload: Record<string, unknown>, nowMs: number): PostJobInput {
  const title = requireText(payload.title, "Title", LIMITS.titleMin, LIMITS.titleMax);
  const description = requireText(
    payload.description,
    "Description",
    LIMITS.descriptionMin,
    LIMITS.descriptionMax,
  );

  const rawBudget = payload.budget;
  const budgetWei =
    rawBudget === undefined || rawBudget === null || String(rawBudget).trim() === ""
      ? null
      : parseTrust(rawBudget, "Budget").toString();

  if (typeof payload.bidDeadline !== "string") throw new RequestError("Bidding deadline is required.");
  const deadlineMs = Date.parse(payload.bidDeadline);
  if (Number.isNaN(deadlineMs)) throw new RequestError("Bidding deadline is not a valid date.");
  if (deadlineMs < nowMs + LIMITS.bidWindowMinMs) {
    throw new RequestError("Bidding deadline must be at least 15 minutes from now.");
  }
  if (deadlineMs > nowMs + LIMITS.bidWindowMaxMs) {
    throw new RequestError("Bidding deadline must be within 60 days.");
  }

  const reviewDays = requireInt(payload.reviewDays, "Review period (days)", LIMITS.reviewDaysMin, LIMITS.reviewDaysMax);

  return { title, description, budgetWei, bidDeadline: new Date(deadlineMs).toISOString(), reviewDays };
}

export type BidInput = {
  jobId: string;
  amountWei: string;
  deliveryDays: number;
  message: string;
};

export function validateBid(payload: Record<string, unknown>): BidInput {
  const jobId = requireUuid(payload.jobId, "Job");
  const amountWei = parseTrust(payload.amount, "Bid amount").toString();
  const deliveryDays = requireInt(
    payload.deliveryDays,
    "Delivery time (days)",
    LIMITS.deliveryDaysMin,
    LIMITS.deliveryDaysMax,
  );
  const message =
    payload.message === undefined || payload.message === null
      ? ""
      : requireText(payload.message, "Message", 0, LIMITS.messageMax);
  return { jobId, amountWei, deliveryDays, message };
}

export function normalizeSignedPayload(
  operation: SignedOperation,
  payload: Record<string, unknown>,
  nowMs: number,
): { normalized: Record<string, unknown>; summary: string } {
  switch (operation) {
    case "post_job": {
      const p = validatePostJob(payload, nowMs);
      const budget = p.budgetWei ? `, budget up to ${formatTrust(p.budgetWei)} TRUST` : "";
      return {
        normalized: { ...p },
        summary: `Post job "${p.title}"${budget}, bids close ${p.bidDeadline}`,
      };
    }
    case "submit_bid": {
      const p = validateBid(payload);
      return {
        normalized: { ...p },
        summary: `Bid ${formatTrust(p.amountWei)} TRUST, delivery in ${p.deliveryDays} day(s), on job ${p.jobId}`,
      };
    }
    case "withdraw_bid": {
      const bidId = requireUuid(payload.bidId, "Bid");
      return { normalized: { bidId }, summary: `Withdraw bid ${bidId}` };
    }
    case "select_bid": {
      const jobId = requireUuid(payload.jobId, "Job");
      const bidId = requireUuid(payload.bidId, "Bid");
      return { normalized: { jobId, bidId }, summary: `Select bid ${bidId} for job ${jobId}` };
    }
    case "cancel_job": {
      const jobId = requireUuid(payload.jobId, "Job");
      return { normalized: { jobId }, summary: `Cancel job ${jobId}` };
    }
    case "list_bids": {
      const jobId = requireUuid(payload.jobId, "Job");
      return { normalized: { jobId }, summary: `View the bids on job ${jobId}` };
    }
    case "my_bids":
      return { normalized: {}, summary: "View my bids" };
  }
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export function buildChallengeMessage(args: {
  operation: SignedOperation;
  wallet: string;
  summary: string;
  payloadHash: string;
  issuedAt: string;
  expiresAt: string;
  nonce: string;
}): string {
  return [
    "ServicePortal job board",
    "Sign to confirm this request. Signing is free and sends no transaction.",
    "",
    `Action: ${args.operation}`,
    `Request: ${args.summary}`,
    `Wallet: ${args.wallet}`,
    `Request hash: ${args.payloadHash}`,
    `Issued at: ${args.issuedAt}`,
    `Expires at: ${args.expiresAt}`,
    `Nonce: ${args.nonce}`,
  ].join("\n");
}

export function buildSpecText(
  job: { id: string; title: string; description: string; review_days: number },
  bid: { amount_wei: string; delivery_days: number },
): string {
  const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
  return [
    `ServicePortal job ${job.id}`,
    `Title: ${oneLine(job.title)}`,
    `Description: ${oneLine(job.description)}`,
    `Agreed price: ${formatTrust(bid.amount_wei)} TRUST`,
    `Delivery period: ${bid.delivery_days} day(s)`,
    `Review period: ${job.review_days} day(s)`,
  ].join(" | ");
}

export type OnChainEngagement = {
  client: string;
  provider: string;
  status: number;
  amount: bigint;
  specHash: string;
  deliveryPeriod: number;
  reviewPeriod: number;
};

export function engagementMismatches(
  engagement: OnChainEngagement,
  expected: {
    client: string;
    provider: string;
    amountWei: string;
    specHash: string;
    deliveryDays: number;
    reviewDays: number;
  },
): string[] {
  const problems: string[] = [];
  if (engagement.status === 0) return ["engagement does not exist"];
  if (engagement.client.toLowerCase() !== expected.client.toLowerCase()) problems.push("client wallet");
  if (engagement.provider.toLowerCase() !== expected.provider.toLowerCase()) problems.push("provider wallet");
  if (engagement.amount !== BigInt(expected.amountWei)) problems.push("amount");
  if (engagement.specHash.toLowerCase() !== expected.specHash.toLowerCase()) problems.push("specification hash");
  if (Number(engagement.deliveryPeriod) !== expected.deliveryDays * DAY_SECONDS) problems.push("delivery period");
  if (Number(engagement.reviewPeriod) !== expected.reviewDays * DAY_SECONDS) problems.push("review period");
  return problems;
}

export function requireEngagementId(value: unknown): string {
  const text = typeof value === "bigint" ? value.toString() : String(value ?? "").trim();
  if (!/^[1-9][0-9]{0,30}$/.test(text)) throw new RequestError("Engagement ID must be a positive whole number.");
  return text;
}
