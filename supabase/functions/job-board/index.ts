import { createClient } from "npm:@supabase/supabase-js@2";
import { createPublicClient, decodeEventLog, http, keccak256, sha256, stringToHex, verifyMessage, verifyTypedData } from "npm:viem@2";
import {
  buildChallengeMessage,
  buildSpecText,
  canonicalJson,
  engagementMismatches,
  isSignedOperation,
  LIMITS,
  normalizeSignedPayload,
  normalizeWallet,
  RequestError,
  requireEngagementId,
  requireUuid,
  type SignedOperation,
} from "./logic.ts";
import { credentialPreimage, encodeBase64, KYC_LIMITS, providerState, validateKyc, validateReview } from "./kyc.ts";
import { issueSession, readSession, SIGN_IN_STATEMENT, SIGN_IN_TYPES, signInDomain } from "./session.ts";

const RPC_URL = Deno.env.get("DIDLAB_RPC") ?? "https://eth.didlab.org";
const REGISTRY_ADDRESS = (Deno.env.get("REGISTRY_ADDRESS") ??
  "0x74483FA46Fc8ee453E0fE03485254dB6D24B1080") as `0x${string}`;
const ESCROW_ADDRESS = (Deno.env.get("ESCROW_ADDRESS") ??
  "0x3fbeE1dBC1929620cAcdcc3C0DA4F2B60f473C88") as `0x${string}`;
const ALLOWED_ORIGIN = Deno.env.get("ALLOWED_ORIGIN") ?? "*";

const serviceKey =
  Deno.env.get("JOB_BOARD_SERVICE_KEY") ??
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ??
  Deno.env.get("SUPABASE_SECRET_KEY");
if (!serviceKey) throw new Error("No service key configured for the job-board function.");

const db = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const chain = createPublicClient({ transport: http(RPC_URL) });

const SESSION_SECRET = Deno.env.get("JOB_BOARD_SESSION_SECRET") ?? sha256(stringToHex(`${serviceKey}:session`));
const KYC_BUCKET = "kyc-documents";
const VERIFIER_ROLE = keccak256(stringToHex("VERIFIER_ROLE"));
const ADMIN_ROLE = `0x${"00".repeat(32)}` as `0x${string}`;

let chainIdCache: number | null = null;
async function chainId(): Promise<number> {
  if (chainIdCache === null) chainIdCache = await chain.getChainId();
  return chainIdCache;
}

const registryAbi = [
  {
    type: "function",
    name: "hasRole",
    stateMutability: "view",
    inputs: [
      { name: "role", type: "bytes32" },
      { name: "account", type: "address" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    type: "function",
    name: "getProvider",
    stateMutability: "view",
    inputs: [{ name: "provider", type: "address" }],
    outputs: [
      {
        name: "",
        type: "tuple",
        components: [
          { name: "status", type: "uint8" },
          { name: "verifiedAt", type: "uint48" },
          { name: "expiresAt", type: "uint48" },
        ],
      },
    ],
  },
  {
    type: "event",
    name: "ProviderVerified",
    inputs: [
      { name: "provider", type: "address", indexed: true },
      { name: "expiresAt", type: "uint48", indexed: false },
      { name: "credentialHash", type: "bytes32", indexed: false },
    ],
  },
  {
    type: "function",
    name: "isVerifiedProvider",
    stateMutability: "view",
    inputs: [{ name: "provider", type: "address" }],
    outputs: [{ name: "", type: "bool" }],
  },
] as const;

const escrowAbi = [
  {
    type: "function",
    name: "getEngagement",
    stateMutability: "view",
    inputs: [{ name: "id", type: "uint256" }],
    outputs: [
      {
        name: "",
        type: "tuple",
        components: [
          { name: "client", type: "address" },
          { name: "status", type: "uint8" },
          { name: "clientConfirmed", type: "bool" },
          { name: "createdAt", type: "uint48" },
          { name: "provider", type: "address" },
          { name: "acceptBy", type: "uint48" },
          { name: "deliveryPeriod", type: "uint32" },
          { name: "deliverBy", type: "uint48" },
          { name: "reviewBy", type: "uint48" },
          { name: "completedAt", type: "uint48" },
          { name: "reviewPeriod", type: "uint32" },
          { name: "amount", type: "uint256" },
          { name: "specHash", type: "bytes32" },
          { name: "deliverableHash", type: "bytes32" },
        ],
      },
    ],
  },
] as const;

const FUNDED_STATUSES = new Set([1, 2, 3, 4, 5]);

const corsHeaders = {
  "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function payloadHash(operation: SignedOperation, wallet: string, normalized: Record<string, unknown>): string {
  return sha256(stringToHex(canonicalJson({ operation, wallet, payload: normalized })));
}

async function isVerified(wallet: string): Promise<boolean> {
  try {
    return (await chain.readContract({
      address: REGISTRY_ADDRESS,
      abi: registryAbi,
      functionName: "isVerifiedProvider",
      args: [wallet as `0x${string}`],
    })) as boolean;
  } catch (error) {
    console.error("isVerifiedProvider failed", error);
    throw new RequestError("Could not reach the DIDLab chain to check verification. Try again.", 503);
  }
}

function dbFail(error: { message: string; code?: string } | null, context: string): never {
  console.error(context, error);
  throw new RequestError("Database error. Please try again.", 500);
}

const JOB_COLUMNS =
  "id, client_wallet, title, description, budget_wei, bid_deadline, review_days, status, " +
  "selected_bid_id, spec_text, spec_hash, engagement_id, funded_tx, created_at";

type JobRow = {
  id: string;
  client_wallet: string;
  title: string;
  description: string;
  budget_wei: string | null;
  bid_deadline: string;
  review_days: number;
  status: "open" | "awarded" | "funded" | "cancelled";
  selected_bid_id: string | null;
  spec_text: string | null;
  spec_hash: string | null;
  engagement_id: string | null;
  funded_tx: string | null;
  created_at: string;
};

type BidRow = {
  id: string;
  job_id: string;
  provider_wallet: string;
  amount_wei: string;
  delivery_days: number;
  message: string;
  status: "active" | "withdrawn" | "selected" | "not_selected";
  created_at: string;
  updated_at: string;
};

async function getJob(jobId: string): Promise<JobRow> {
  const { data, error } = await db.from("jb_jobs").select(JOB_COLUMNS).eq("id", jobId).maybeSingle();
  if (error) dbFail(error, "getJob");
  if (!data) throw new RequestError("Job not found.", 404);
  return data as unknown as JobRow;
}

async function getBid(bidId: string): Promise<BidRow> {
  const { data, error } = await db.from("jb_bids").select("*").eq("id", bidId).maybeSingle();
  if (error) dbFail(error, "getBid");
  if (!data) throw new RequestError("Bid not found.", 404);
  return data as BidRow;
}

const biddingOpen = (job: JobRow, nowMs = Date.now()) =>
  job.status === "open" && Date.parse(job.bid_deadline) > nowMs;

async function publicJobs(jobs: JobRow[]) {
  if (jobs.length === 0) return [];
  const ids = jobs.map((j) => j.id);
  const { data: bids, error } = await db
    .from("jb_bids")
    .select("id, job_id, provider_wallet, amount_wei, delivery_days, status")
    .in("job_id", ids)
    .in("status", ["active", "selected", "not_selected"]);
  if (error) dbFail(error, "publicJobs");

  const now = Date.now();
  return jobs.map((job) => {
    const jobBids = (bids ?? []).filter((b) => b.job_id === job.id);
    const selected = job.selected_bid_id ? jobBids.find((b) => b.id === job.selected_bid_id) : undefined;
    return {
      ...job,
      bidding_open: biddingOpen(job, now),
      bid_count: jobBids.length,
      selected_bid: selected
        ? {
            id: selected.id,
            provider_wallet: selected.provider_wallet,
            amount_wei: selected.amount_wei,
            delivery_days: selected.delivery_days,
          }
        : null,
    };
  });
}

async function createChallenge(body: Record<string, unknown>) {
  const operation = body.operation;
  if (!isSignedOperation(operation)) throw new RequestError("Unknown operation.");
  const wallet = normalizeWallet(body.wallet);
  const { normalized, summary } = normalizeSignedPayload(operation, asObject(body.payload), Date.now());

  const since = new Date(Date.now() - 60_000).toISOString();
  const { count, error: countError } = await db
    .from("jb_nonces")
    .select("nonce", { count: "exact", head: true })
    .eq("wallet", wallet)
    .gte("created_at", since);
  if (countError) dbFail(countError, "challenge rate limit");
  if ((count ?? 0) >= 20) throw new RequestError("Too many requests. Wait a minute and try again.", 429);

  const nonce = crypto.randomUUID();
  const issuedAt = new Date();
  const expiresAt = new Date(issuedAt.getTime() + LIMITS.challengeTtlMs);
  const hash = payloadHash(operation, wallet, normalized);
  const message = buildChallengeMessage({
    operation,
    wallet,
    summary,
    payloadHash: hash,
    issuedAt: issuedAt.toISOString(),
    expiresAt: expiresAt.toISOString(),
    nonce,
  });

  const { error } = await db.from("jb_nonces").insert({
    nonce,
    wallet,
    operation,
    payload_hash: hash,
    message,
    expires_at: expiresAt.toISOString(),
  });
  if (error) dbFail(error, "challenge insert");

  return { message, nonce, expiresAt: expiresAt.toISOString() };
}

async function sessionWallet(body: Record<string, unknown>): Promise<string> {
  const claims = await readSession(SESSION_SECRET, body.token, Date.now());
  return claims.wallet;
}

async function authorize(operation: SignedOperation, body: Record<string, unknown>) {
  if (body.token !== undefined) {
    const wallet = await sessionWallet(body);
    const { normalized } = normalizeSignedPayload(operation, asObject(body.payload), Date.now());
    return { wallet, payload: normalized };
  }
  const wallet = normalizeWallet(body.wallet);
  const nonce = requireUuid(body.nonce, "Nonce");
  const signature = body.signature;
  if (typeof signature !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(signature)) {
    throw new RequestError("Missing or malformed signature.", 401);
  }

  const { normalized } = normalizeSignedPayload(operation, asObject(body.payload), Date.now());
  const hash = payloadHash(operation, wallet, normalized);

  const { data: row, error } = await db.from("jb_nonces").select("*").eq("nonce", nonce).maybeSingle();
  if (error) dbFail(error, "authorize lookup");
  if (!row) throw new RequestError("Signing request not found. Please try again.", 401);
  if (row.used_at) throw new RequestError("This signature was already used. Please try again.", 401);
  if (Date.parse(row.expires_at) < Date.now()) throw new RequestError("Signing request expired. Please try again.", 401);
  if (row.wallet !== wallet || row.operation !== operation || row.payload_hash !== hash) {
    throw new RequestError("The signed request does not match this action.", 401);
  }

  let valid = false;
  try {
    valid = await verifyMessage({ address: wallet as `0x${string}`, message: row.message, signature: signature as `0x${string}` });
  } catch {
    valid = false;
  }
  if (!valid) throw new RequestError("Signature does not belong to this wallet.", 401);

  const { data: burned, error: burnError } = await db
    .from("jb_nonces")
    .update({ used_at: new Date().toISOString() })
    .eq("nonce", nonce)
    .is("used_at", null)
    .select("nonce");
  if (burnError) dbFail(burnError, "authorize burn");
  if (!burned || burned.length === 0) throw new RequestError("This signature was already used. Please try again.", 401);

  return { wallet, payload: normalized };
}

async function postJob(wallet: string, p: Record<string, unknown>) {
  const { count, error: countError } = await db
    .from("jb_jobs")
    .select("id", { count: "exact", head: true })
    .eq("client_wallet", wallet)
    .in("status", ["open", "awarded"]);
  if (countError) dbFail(countError, "postJob count");
  if ((count ?? 0) >= LIMITS.maxOpenJobsPerClient) {
    throw new RequestError(`You already have ${LIMITS.maxOpenJobsPerClient} open jobs. Close some first.`, 409);
  }

  const { data, error } = await db
    .from("jb_jobs")
    .insert({
      client_wallet: wallet,
      title: p.title,
      description: p.description,
      budget_wei: p.budgetWei,
      bid_deadline: p.bidDeadline,
      review_days: p.reviewDays,
    })
    .select(JOB_COLUMNS)
    .single();
  if (error) dbFail(error, "postJob insert");
  return { job: (await publicJobs([data as unknown as JobRow]))[0] };
}

async function submitBid(wallet: string, p: Record<string, unknown>) {
  const job = await getJob(p.jobId as string);
  if (job.status !== "open") throw new RequestError("This job is no longer accepting bids.", 409);
  if (Date.parse(job.bid_deadline) <= Date.now()) throw new RequestError("Bidding on this job has closed.", 409);
  if (job.client_wallet === wallet) throw new RequestError("You cannot bid on your own job.", 403);
  if (job.budget_wei && BigInt(p.amountWei as string) > BigInt(job.budget_wei)) {
    throw new RequestError("Your bid is above the client's budget for this job.", 400);
  }
  if (!(await isVerified(wallet))) {
    throw new RequestError("Only verified providers can bid. This wallet is not verified on chain.", 403);
  }

  const { data: existing, error: existingError } = await db
    .from("jb_bids")
    .select("*")
    .eq("job_id", job.id)
    .eq("provider_wallet", wallet)
    .in("status", ["active", "selected"])
    .maybeSingle();
  if (existingError) dbFail(existingError, "submitBid existing");

  const fields = {
    amount_wei: p.amountWei,
    delivery_days: p.deliveryDays,
    message: p.message,
    updated_at: new Date().toISOString(),
  };

  if (existing) {
    if (existing.status !== "active") throw new RequestError("Your bid was already selected.", 409);
    const { data, error } = await db
      .from("jb_bids")
      .update(fields)
      .eq("id", existing.id)
      .eq("status", "active")
      .select("*")
      .single();
    if (error) dbFail(error, "submitBid update");
    return { bid: data, updated: true };
  }

  const { data, error } = await db
    .from("jb_bids")
    .insert({ ...fields, job_id: job.id, provider_wallet: wallet })
    .select("*")
    .single();
  if (error?.code === "23505") throw new RequestError("You already have a bid on this job.", 409);
  if (error) dbFail(error, "submitBid insert");
  return { bid: data, updated: false };
}

async function withdrawBid(wallet: string, p: Record<string, unknown>) {
  const bid = await getBid(p.bidId as string);
  if (bid.provider_wallet !== wallet) throw new RequestError("Only the provider who placed this bid can withdraw it.", 403);
  if (bid.status !== "active") throw new RequestError("Only an active bid can be withdrawn.", 409);
  const job = await getJob(bid.job_id);
  if (job.status !== "open") throw new RequestError("The client has already closed this job.", 409);

  const { data, error } = await db
    .from("jb_bids")
    .update({ status: "withdrawn", updated_at: new Date().toISOString() })
    .eq("id", bid.id)
    .eq("status", "active")
    .select("*");
  if (error) dbFail(error, "withdrawBid");
  if (!data || data.length === 0) throw new RequestError("The bid changed in the meantime. Refresh and try again.", 409);
  return { bid: data[0] };
}

async function selectBid(wallet: string, p: Record<string, unknown>) {
  const job = await getJob(p.jobId as string);
  if (job.client_wallet !== wallet) throw new RequestError("Only the client who posted this job can select a bid.", 403);
  if (job.status !== "open") throw new RequestError("A bid has already been selected, or the job was cancelled.", 409);

  const bid = await getBid(p.bidId as string);
  if (bid.job_id !== job.id) throw new RequestError("That bid is not for this job.", 400);
  if (bid.status !== "active") throw new RequestError("That bid is no longer active.", 409);
  if (!(await isVerified(bid.provider_wallet))) {
    throw new RequestError("This provider is no longer verified on chain, so the escrow would refuse them.", 409);
  }

  const specText = buildSpecText(job, bid);
  const specHash = keccak256(stringToHex(specText));

  const { error } = await db.rpc("jb_select_bid", {
    p_job_id: job.id,
    p_bid_id: bid.id,
    p_client: wallet,
    p_spec_text: specText,
    p_spec_hash: specHash,
  });
  if (error) {
    const known: Record<string, [string, number]> = {
      JOB_NOT_FOUND: ["Job not found.", 404],
      NOT_JOB_CLIENT: ["Only the client who posted this job can select a bid.", 403],
      JOB_NOT_OPEN: ["A bid has already been selected, or the job was cancelled.", 409],
      BID_NOT_FOUND: ["Bid not found.", 404],
      BID_NOT_ACTIVE: ["That bid is no longer active.", 409],
    };
    const hit = Object.keys(known).find((k) => error.message?.includes(k));
    if (hit) throw new RequestError(known[hit][0], known[hit][1]);
    dbFail(error, "selectBid rpc");
  }

  return { job: (await publicJobs([await getJob(job.id)]))[0] };
}

async function cancelJob(wallet: string, p: Record<string, unknown>) {
  const job = await getJob(p.jobId as string);
  if (job.client_wallet !== wallet) throw new RequestError("Only the client who posted this job can cancel it.", 403);
  if (job.status !== "open" && job.status !== "awarded") {
    throw new RequestError(
      job.status === "funded"
        ? "This job is already funded on chain. Cancel the escrow from the Engagements view instead."
        : "This job is already cancelled.",
      409,
    );
  }
  const { data, error } = await db
    .from("jb_jobs")
    .update({ status: "cancelled", updated_at: new Date().toISOString() })
    .eq("id", job.id)
    .in("status", ["open", "awarded"])
    .select(JOB_COLUMNS);
  if (error) dbFail(error, "cancelJob");
  if (!data || data.length === 0) throw new RequestError("The job changed in the meantime. Refresh and try again.", 409);
  return { job: (await publicJobs(data as unknown as JobRow[]))[0] };
}

async function listBids(wallet: string, p: Record<string, unknown>) {
  const job = await getJob(p.jobId as string);
  if (job.client_wallet !== wallet) throw new RequestError("Only the client who posted this job can see its bids.", 403);

  const { data, error } = await db
    .from("jb_bids")
    .select("*")
    .eq("job_id", job.id)
    .in("status", ["active", "selected", "not_selected"]);
  if (error) dbFail(error, "listBids");

  const bids = (data ?? []) as BidRow[];
  const verified = await Promise.all(
    bids.map((b) => isVerified(b.provider_wallet).then((v) => v, () => null)),
  );
  const rows = bids
    .map((b, i) => ({ ...b, provider_verified: verified[i] }))
    .sort((a, b) => {
      const diff = BigInt(a.amount_wei) - BigInt(b.amount_wei);
      return diff < 0n ? -1 : diff > 0n ? 1 : a.delivery_days - b.delivery_days;
    });
  return { job: (await publicJobs([job]))[0], bids: rows };
}

async function myBids(wallet: string) {
  const { data, error } = await db
    .from("jb_bids")
    .select(
      "*, job:jb_jobs!jb_bids_job_id_fkey(id, title, status, bid_deadline, review_days, engagement_id, selected_bid_id, client_wallet)",
    )
    .eq("provider_wallet", wallet)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) dbFail(error, "myBids");
  return { bids: data ?? [] };
}

async function listJobs(p: Record<string, unknown>) {
  let query = db.from("jb_jobs").select(JOB_COLUMNS).order("created_at", { ascending: false }).limit(100);
  if (p.clientWallet) {
    query = query.eq("client_wallet", normalizeWallet(p.clientWallet, "clientWallet"));
  } else {
    query = query.eq("status", "open").gt("bid_deadline", new Date().toISOString());
  }
  const { data, error } = await query;
  if (error) dbFail(error, "listJobs");
  return { jobs: await publicJobs((data ?? []) as unknown as JobRow[]) };
}

async function linkEngagement(p: Record<string, unknown>) {
  const jobId = requireUuid(p.jobId, "Job");
  const engagementId = requireEngagementId(p.engagementId);
  const txHash =
    typeof p.txHash === "string" && /^0x[0-9a-fA-F]{64}$/.test(p.txHash) ? p.txHash.toLowerCase() : null;

  const job = await getJob(jobId);
  if (job.status === "funded" && job.engagement_id === engagementId) {
    return { job: (await publicJobs([job]))[0], alreadyLinked: true };
  }
  if (job.status !== "awarded" || !job.selected_bid_id || !job.spec_hash) {
    throw new RequestError("This job is not waiting for escrow funding.", 409);
  }
  const bid = await getBid(job.selected_bid_id);

  let engagement;
  try {
    engagement = await chain.readContract({
      address: ESCROW_ADDRESS,
      abi: escrowAbi,
      functionName: "getEngagement",
      args: [BigInt(engagementId)],
    });
  } catch (error) {
    console.error("getEngagement failed", error);
    throw new RequestError(`Engagement #${engagementId} was not found on chain (or the chain is unreachable).`, 404);
  }

  const problems = engagementMismatches(
    {
      client: engagement.client,
      provider: engagement.provider,
      status: Number(engagement.status),
      amount: engagement.amount,
      specHash: engagement.specHash,
      deliveryPeriod: Number(engagement.deliveryPeriod),
      reviewPeriod: Number(engagement.reviewPeriod),
    },
    {
      client: job.client_wallet,
      provider: bid.provider_wallet,
      amountWei: bid.amount_wei,
      specHash: job.spec_hash,
      deliveryDays: bid.delivery_days,
      reviewDays: job.review_days,
    },
  );
  if (problems.length > 0) {
    throw new RequestError(`Engagement #${engagementId} does not match the selected bid: ${problems.join(", ")}.`, 409);
  }
  if (!FUNDED_STATUSES.has(Number(engagement.status))) {
    throw new RequestError(`Engagement #${engagementId} has already been cancelled on chain.`, 409);
  }

  const { data, error } = await db
    .from("jb_jobs")
    .update({ status: "funded", engagement_id: engagementId, funded_tx: txHash, updated_at: new Date().toISOString() })
    .eq("id", job.id)
    .eq("status", "awarded")
    .select(JOB_COLUMNS);
  if (error?.code === "23505") throw new RequestError(`Engagement #${engagementId} is already linked to another job.`, 409);
  if (error) dbFail(error, "linkEngagement");
  if (!data || data.length === 0) throw new RequestError("The job changed in the meantime. Refresh and try again.", 409);
  return { job: (await publicJobs(data as unknown as JobRow[]))[0], alreadyLinked: false };
}

async function roleFlags(wallet: string) {
  const read = (role: `0x${string}`) =>
    chain
      .readContract({ address: REGISTRY_ADDRESS, abi: registryAbi, functionName: "hasRole", args: [role, wallet as `0x${string}`] })
      .then((v) => v as boolean);
  try {
    const [isVerifier, isAdmin] = await Promise.all([read(VERIFIER_ROLE), read(ADMIN_ROLE)]);
    return { isVerifier, isAdmin };
  } catch (error) {
    console.error("hasRole failed", error);
    throw new RequestError("Could not reach the chain to check roles. Try again.", 503);
  }
}

async function providerOnChain(wallet: string) {
  try {
    const record = (await chain.readContract({
      address: REGISTRY_ADDRESS,
      abi: registryAbi,
      functionName: "getProvider",
      args: [wallet as `0x${string}`],
    })) as { status: number; verifiedAt: number; expiresAt: number };
    return providerState(
      { status: Number(record.status), verifiedAt: Number(record.verifiedAt), expiresAt: Number(record.expiresAt) },
      Math.floor(Date.now() / 1000),
    );
  } catch (error) {
    console.error("getProvider failed", error);
    return null;
  }
}

async function requireVerifier(wallet: string) {
  const { isVerifier } = await roleFlags(wallet);
  if (!isVerifier) throw new RequestError("Only the verifier can review identity checks.", 403);
}

async function signInChallenge(body: Record<string, unknown>) {
  const wallet = normalizeWallet(body.wallet);
  const nonce = crypto.randomUUID();
  const issuedAt = new Date();
  const expiresAt = new Date(issuedAt.getTime() + LIMITS.challengeTtlMs);
  const typedData = {
    domain: signInDomain(await chainId()),
    types: SIGN_IN_TYPES,
    primaryType: "SignIn" as const,
    message: {
      wallet,
      statement: SIGN_IN_STATEMENT,
      nonce,
      issuedAt: issuedAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
    },
  };
  const { error } = await db.from("jb_nonces").insert({
    nonce,
    wallet,
    operation: "sign_in",
    payload_hash: sha256(stringToHex(canonicalJson({ operation: "sign_in", wallet }))),
    message: canonicalJson(typedData),
    expires_at: expiresAt.toISOString(),
  });
  if (error) dbFail(error, "sign-in challenge insert");
  return { typedData, nonce };
}

async function signIn(body: Record<string, unknown>) {
  const wallet = normalizeWallet(body.wallet);
  const nonce = requireUuid(body.nonce, "Nonce");
  const signature = body.signature;
  if (typeof signature !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(signature)) {
    throw new RequestError("Missing or malformed signature.", 401);
  }
  const { data: row, error } = await db.from("jb_nonces").select("*").eq("nonce", nonce).maybeSingle();
  if (error) dbFail(error, "sign-in lookup");
  if (!row || row.operation !== "sign_in" || row.wallet !== wallet) {
    throw new RequestError("Sign-in request not found. Please try again.", 401);
  }
  if (row.used_at) throw new RequestError("This sign-in was already used. Please try again.", 401);
  if (Date.parse(row.expires_at) < Date.now()) throw new RequestError("Sign-in request expired. Please try again.", 401);

  const typedData = JSON.parse(row.message);
  let valid = false;
  try {
    valid = await verifyTypedData({ address: wallet as `0x${string}`, ...typedData, signature: signature as `0x${string}` });
  } catch {
    valid = false;
  }
  if (!valid) throw new RequestError("Signature does not belong to this wallet.", 401);

  const { data: burned, error: burnError } = await db
    .from("jb_nonces")
    .update({ used_at: new Date().toISOString() })
    .eq("nonce", nonce)
    .is("used_at", null)
    .select("nonce");
  if (burnError) dbFail(burnError, "sign-in burn");
  if (!burned || burned.length === 0) throw new RequestError("This sign-in was already used. Please try again.", 401);

  const { token, claims } = await issueSession(SESSION_SECRET, wallet, Date.now());
  return { token, wallet, expiresAt: new Date(claims.exp).toISOString(), ...(await roleFlags(wallet)) };
}

async function whoami(wallet: string) {
  const [flags, provider, latest] = await Promise.all([roleFlags(wallet), providerOnChain(wallet), latestKyc(wallet)]);
  return { wallet, ...flags, provider, kyc: latest ? { id: latest.id, status: latest.status } : null };
}

const KYC_SUMMARY =
  "id, wallet, legal_name, country, id_type, status, review_note, reviewed_at, reviewer_wallet, credential_id, chain_tx, chain_recorded_at, created_at";
const KYC_FULL = `${KYC_SUMMARY}, email, date_of_birth, id_number, document_type, document_path`;

async function latestKyc(wallet: string) {
  const { data, error } = await db
    .from("kyc_applications")
    .select(KYC_FULL)
    .eq("wallet", wallet)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) dbFail(error, "latestKyc");
  return data as Record<string, unknown> | null;
}

async function getKyc(id: string) {
  const { data, error } = await db.from("kyc_applications").select(KYC_FULL).eq("id", id).maybeSingle();
  if (error) dbFail(error, "getKyc");
  if (!data) throw new RequestError("Application not found.", 404);
  return data as Record<string, unknown>;
}

function publicKyc(row: Record<string, unknown>) {
  const { document_path: _path, ...rest } = row;
  return rest;
}

async function kycSubmit(wallet: string, payload: Record<string, unknown>) {
  const input = validateKyc(payload, Date.now());

  const latest = await latestKyc(wallet);
  if (latest?.status === "submitted") throw new RequestError("You already have an application waiting for review.", 409);
  const onChain = await providerOnChain(wallet);
  if (onChain?.state === "revoked") throw new RequestError("This wallet's verification was revoked and cannot be renewed.", 403);
  if (onChain?.state === "verified" && onChain.expiresAt * 1000 - Date.now() > 30 * 24 * 60 * 60 * 1000) {
    throw new RequestError("This wallet is already verified.", 409);
  }

  const path = `${wallet}/${crypto.randomUUID()}.${input.document.extension}`;
  const { error: uploadError } = await db.storage
    .from(KYC_BUCKET)
    .upload(path, input.document.bytes, { contentType: input.document.type, upsert: false });
  if (uploadError) {
    console.error("kyc upload", uploadError);
    throw new RequestError("The document could not be stored. Try again.", 500);
  }

  const { data, error } = await db
    .from("kyc_applications")
    .insert({
      wallet,
      legal_name: input.legalName,
      email: input.email,
      country: input.country,
      date_of_birth: input.dateOfBirth,
      id_type: input.idType,
      id_number: input.idNumber,
      document_path: path,
      document_type: input.document.type,
    })
    .select(KYC_FULL)
    .single();
  if (error?.code === "23505") throw new RequestError("You already have an application waiting for review.", 409);
  if (error) dbFail(error, "kyc insert");
  return { application: publicKyc(data as Record<string, unknown>), provider: onChain };
}

async function kycMine(wallet: string) {
  const latest = await latestKyc(wallet);
  return { application: latest ? publicKyc(latest) : null, provider: await providerOnChain(wallet) };
}

async function kycList(wallet: string, payload: Record<string, unknown>) {
  await requireVerifier(wallet);
  const status = payload.status;
  let query = db.from("kyc_applications").select(KYC_SUMMARY).order("created_at", { ascending: false }).limit(100);
  if (status === "submitted" || status === "approved" || status === "rejected") query = query.eq("status", status);
  const { data, error } = await query;
  if (error) dbFail(error, "kycList");
  const rows = (data ?? []) as Record<string, unknown>[];
  const states = await Promise.all(rows.map((r) => providerOnChain(r.wallet as string)));
  return { applications: rows.map((r, i) => ({ ...r, provider: states[i] })) };
}

async function kycGet(wallet: string, payload: Record<string, unknown>) {
  await requireVerifier(wallet);
  const row = await getKyc(requireUuid(payload.id, "Application"));
  return { application: publicKyc(row), provider: await providerOnChain(row.wallet as string) };
}

async function kycDocument(wallet: string, payload: Record<string, unknown>) {
  const row = await getKyc(requireUuid(payload.id, "Application"));
  if (row.wallet !== wallet) await requireVerifier(wallet);
  const { data, error } = await db.storage.from(KYC_BUCKET).download(row.document_path as string);
  if (error || !data) {
    console.error("kyc download", error);
    throw new RequestError("The document could not be loaded.", 500);
  }
  const bytes = new Uint8Array(await data.arrayBuffer());
  return { type: row.document_type, data: encodeBase64(bytes) };
}

async function kycReview(wallet: string, payload: Record<string, unknown>) {
  await requireVerifier(wallet);
  const id = requireUuid(payload.id, "Application");
  const { decision, note } = validateReview(payload);
  const row = await getKyc(id);
  if (row.status !== "submitted") throw new RequestError("This application has already been reviewed.", 409);
  if (row.wallet === wallet) throw new RequestError("You cannot review your own application.", 403);

  const update: Record<string, unknown> = {
    status: decision === "approve" ? "approved" : "rejected",
    review_note: note || null,
    reviewer_wallet: wallet,
    reviewed_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  if (decision === "approve") update.credential_id = crypto.randomUUID();

  const { data, error } = await db
    .from("kyc_applications")
    .update(update)
    .eq("id", id)
    .eq("status", "submitted")
    .select(KYC_FULL);
  if (error) dbFail(error, "kycReview");
  if (!data || data.length === 0) throw new RequestError("This application changed in the meantime. Refresh and try again.", 409);
  const saved = data[0] as Record<string, unknown>;
  return { application: publicKyc(saved), onChain: decision === "approve" ? chainCall(saved) : null };
}

function chainCall(row: Record<string, unknown>) {
  return {
    provider: row.wallet,
    credentialHash: keccak256(stringToHex(credentialPreimage(row.credential_id as string))),
    expiresInDays: KYC_LIMITS.verificationDays,
  };
}

async function kycRecordChain(wallet: string, payload: Record<string, unknown>) {
  await requireVerifier(wallet);
  const row = await getKyc(requireUuid(payload.id, "Application"));
  if (row.status !== "approved") throw new RequestError("Only an approved application can be recorded on chain.", 409);
  const txHash = typeof payload.txHash === "string" && /^0x[0-9a-fA-F]{64}$/.test(payload.txHash) ? payload.txHash.toLowerCase() : null;
  if (!txHash) throw new RequestError("A transaction hash is required.");

  let receipt;
  try {
    receipt = await chain.getTransactionReceipt({ hash: txHash as `0x${string}` });
  } catch {
    throw new RequestError("That transaction was not found on chain yet. Try again in a moment.", 404);
  }
  if (receipt.status !== "success") throw new RequestError("That transaction reverted.", 409);

  const expected = chainCall(row);
  const matches = receipt.logs.some((log) => {
    if (log.address.toLowerCase() !== REGISTRY_ADDRESS.toLowerCase()) return false;
    try {
      const event = decodeEventLog({ abi: registryAbi, data: log.data, topics: log.topics });
      if (event.eventName !== "ProviderVerified") return false;
      const args = event.args as { provider: string; credentialHash: string };
      return args.provider.toLowerCase() === row.wallet && args.credentialHash === expected.credentialHash;
    } catch {
      return false;
    }
  });
  if (!matches) {
    throw new RequestError("That transaction did not verify this provider with this application's credential.", 409);
  }

  const { data, error } = await db
    .from("kyc_applications")
    .update({ chain_tx: txHash, chain_recorded_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("id", row.id as string)
    .select(KYC_FULL);
  if (error) dbFail(error, "kycRecordChain");
  return { application: publicKyc((data ?? [row])[0] as Record<string, unknown>), provider: await providerOnChain(row.wallet as string) };
}

const SESSION_ACTIONS: Record<string, (wallet: string, payload: Record<string, unknown>) => Promise<unknown>> = {
  whoami: (wallet) => whoami(wallet),
  kyc_submit: kycSubmit,
  kyc_mine: (wallet) => kycMine(wallet),
  kyc_list: kycList,
  kyc_get: kycGet,
  kyc_document: kycDocument,
  kyc_review: kycReview,
  kyc_record_chain: kycRecordChain,
};

async function handle(body: Record<string, unknown>) {
  const action = body.action;
  if (action === "challenge" && body.operation === "sign_in") return signInChallenge(body);
  if (action === "sign_in") return signIn(body);
  if (typeof action === "string" && action in SESSION_ACTIONS) {
    return SESSION_ACTIONS[action](await sessionWallet(body), asObject(body.payload));
  }
  if (action === "challenge") return createChallenge(body);
  if (action === "list_jobs") return listJobs(asObject(body.payload));
  if (action === "link_engagement") return linkEngagement(asObject(body.payload));

  if (!isSignedOperation(action)) throw new RequestError("Unknown action.");
  const { wallet, payload } = await authorize(action, body);
  switch (action) {
    case "post_job":
      return postJob(wallet, payload);
    case "submit_bid":
      return submitBid(wallet, payload);
    case "withdraw_bid":
      return withdrawBid(wallet, payload);
    case "select_bid":
      return selectBid(wallet, payload);
    case "cancel_job":
      return cancelJob(wallet, payload);
    case "list_bids":
      return listBids(wallet, payload);
    case "my_bids":
      return myBids(wallet);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);

  let body: Record<string, unknown>;
  try {
    body = asObject(await req.json());
  } catch {
    return json({ error: "Request body must be JSON." }, 400);
  }

  try {
    return json(await handle(body));
  } catch (error) {
    if (error instanceof RequestError) return json({ error: error.message }, error.status);
    console.error("job-board unexpected error", error);
    return json({ error: "Unexpected server error." }, 500);
  }
});
