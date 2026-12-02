import { createPublicClient, createWalletClient, http, keccak256, parseEther, stringToHex, type Address, type Hex, decodeEventLog } from "npm:viem@2";
import { hardhat } from "npm:viem@2/chains";

const REPO = new URL("../../../", import.meta.url).pathname;
const FN = "http://127.0.0.1:8000";
const transport = http("http://127.0.0.1:8545");
const pub = createPublicClient({ chain: hardhat, transport });
const accounts = (await pub.request({ method: "eth_accounts" })) as Address[];
const [deployer, client, providerA, providerB, stranger, applicant2] = accounts;
const w = (a: Address) => createWalletClient({ chain: hardhat, transport, account: a });

const art = (p: string) => JSON.parse(Deno.readTextFileSync(`${REPO}/artifacts/contracts/${p}`));
const PV = art("ProviderVerify.sol/ProviderVerify.json");
const EE = art("EngagementEscrow.sol/EngagementEscrow.json");

let passed = 0;
function ok(cond: unknown, label: string) {
  if (!cond) throw new Error(`FAIL: ${label}`);
  passed++;
  console.log(`  ✔ ${label}`);
}

async function deploy(a: typeof PV, args: unknown[]) {
  const hash = await w(deployer).deployContract({ abi: a.abi, bytecode: a.bytecode as Hex, args });
  const r = await pub.waitForTransactionReceipt({ hash });
  return r.contractAddress as Address;
}
async function write(from: Address, address: Address, abi: unknown[], functionName: string, args: unknown[], value?: bigint) {
  const hash = await w(from).writeContract({ address, abi, functionName, args, value } as never);
  return await pub.waitForTransactionReceipt({ hash });
}

const registry = await deploy(PV, [0, deployer, deployer]);
const escrow = await deploy(EE, [registry]);
const block = await pub.getBlock();
for (const p of [providerA, providerB]) {
  await write(deployer, registry, PV.abi, "verifyProvider", [p, Number(block.timestamp) + 30 * 86400, keccak256(stringToHex("cred"))]);
}
await Deno.writeTextFile(Deno.env.get("ADDRESSES_FILE") ?? "addresses.json", JSON.stringify({ registry, escrow }));
console.log("deployed", { registry, escrow });

for (let i = 0; i < 900; i++) {
  try { await fetch(FN, { method: "OPTIONS" }); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
}

async function post(body: Record<string, unknown>) {
  const res = await fetch(FN, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}
async function signed(wallet: Address, operation: string, payload: Record<string, unknown> = {}) {
  const ch = await post({ action: "challenge", operation, wallet, payload });
  if (ch.status !== 200) return ch;
  const signature = await w(wallet).signMessage({ account: wallet, message: ch.body.message });
  const res = await post({ action: operation, wallet, payload, nonce: ch.body.nonce, signature });
  return { ...res, nonce: ch.body.nonce, signature };
}

console.log("job board flow");
const deadline = new Date(Date.now() + 86400_000).toISOString();
const jobPayload = { title: "Landing page", description: "One page site, two revisions.", budget: "0.5", bidDeadline: deadline, reviewDays: 3 };

const posted = await signed(client, "post_job", jobPayload);
ok(posted.status === 200 && posted.body.job.status === "open", "client posts a job with a signature, no transaction");
const jobId = posted.body.job.id;

const listed = await post({ action: "list_jobs" });
ok(listed.status === 200 && listed.body.jobs.length === 1 && listed.body.jobs[0].bid_count === 0, "anyone can list open jobs");

let r = await signed(stranger, "submit_bid", { jobId, amount: "0.2", deliveryDays: 5 });
ok(r.status === 403 && /verified/.test(r.body.error), "unverified wallet cannot bid");

r = await signed(client, "submit_bid", { jobId, amount: "0.2", deliveryDays: 5 });
ok(r.status === 403 && /own job/.test(r.body.error), "client cannot bid on own job");

r = await signed(providerA, "submit_bid", { jobId, amount: "0.6", deliveryDays: 5 });
ok(r.status === 400 && /budget/.test(r.body.error), "bid above budget is refused");

const bidA1 = await signed(providerA, "submit_bid", { jobId, amount: "0.4", deliveryDays: 7, message: "I can do it" });
ok(bidA1.status === 200 && bidA1.body.updated === false, "verified provider A bids");

const replay = await post({ action: "submit_bid", wallet: providerA, payload: { jobId, amount: "0.4", deliveryDays: 7, message: "I can do it" }, nonce: bidA1.nonce, signature: bidA1.signature });
ok(replay.status === 401 && /already used/.test(replay.body.error), "a signature cannot be replayed");

const ch = await post({ action: "challenge", operation: "submit_bid", wallet: providerA, payload: { jobId, amount: "0.35", deliveryDays: 6 } });
const sig = await w(providerA).signMessage({ account: providerA, message: ch.body.message });
const tampered = await post({ action: "submit_bid", wallet: providerA, payload: { jobId, amount: "0.01", deliveryDays: 6 }, nonce: ch.body.nonce, signature: sig });
ok(tampered.status === 401 && /does not match/.test(tampered.body.error), "a signature only authorises the exact payload shown");

const forged = await post({ action: "submit_bid", wallet: providerB, payload: { jobId, amount: "0.35", deliveryDays: 6 }, nonce: ch.body.nonce, signature: sig });
ok(forged.status === 401, "another wallet cannot use someone else's challenge");

const bidA2 = await signed(providerA, "submit_bid", { jobId, amount: "0.35", deliveryDays: 6 });
ok(bidA2.status === 200 && bidA2.body.updated === true && bidA2.body.bid.id === bidA1.body.bid.id, "re-bidding updates the same bid");

const bidB = await signed(providerB, "submit_bid", { jobId, amount: "0.3", deliveryDays: 9 });
ok(bidB.status === 200, "verified provider B bids");

r = await signed(providerB, "list_bids", { jobId });
ok(r.status === 403, "a provider cannot see the bids on someone else's job");

const bids = await signed(client, "list_bids", { jobId });
ok(bids.status === 200 && bids.body.bids.length === 2 && bids.body.bids[0].provider_wallet === providerB.toLowerCase() && bids.body.bids.every((b: { provider_verified: boolean }) => b.provider_verified === true), "client sees both bids, cheapest first, with live verification");

r = await signed(providerB, "select_bid", { jobId, bidId: bidB.body.bid.id });
ok(r.status === 403, "only the client can select a bid");

const sel = await signed(client, "select_bid", { jobId, bidId: bidA2.body.bid.id });
ok(sel.status === 200 && sel.body.job.status === "awarded" && sel.body.job.selected_bid.amount_wei === parseEther("0.35").toString(), "client selects provider A's bid");
const job = sel.body.job;
ok(job.spec_hash === keccak256(stringToHex(job.spec_text)) && !/\n/.test(job.spec_text), "spec hash is keccak256 of the one-line spec text");

r = await signed(client, "select_bid", { jobId, bidId: bidB.body.bid.id });
ok(r.status === 409, "a second selection is refused");

r = await signed(providerB, "withdraw_bid", { bidId: bidB.body.bid.id });
ok(r.status === 409, "a losing bid cannot be withdrawn after the award");

r = await signed(providerA, "submit_bid", { jobId, amount: "0.2", deliveryDays: 3 });
ok(r.status === 409, "no new bids after the award");

r = await post({ action: "link_engagement", payload: { jobId, engagementId: "99" } });
ok(r.status === 404, "linking a non-existent engagement fails");

const createArgs = (provider: Address, amount: bigint, days = 6) => ({
  args: [provider, job.spec_hash, days * 86400, 3 * 86400],
  value: amount,
});
const created = async (from: Address, provider: Address, amount: bigint, days?: number) => {
  const a = createArgs(provider, amount, days);
  const rc = await write(from, escrow, EE.abi, "createEngagement", a.args, a.value);
  const ev = rc.logs.map((l) => { try { return decodeEventLog({ abi: EE.abi, data: l.data, topics: l.topics }); } catch { return null; } }).find((e) => e?.eventName === "EngagementCreated");
  return ((ev!.args as { engagementId: bigint }).engagementId).toString();
};

const wrongAmount = await created(client, providerA, parseEther("0.3"));
r = await post({ action: "link_engagement", payload: { jobId, engagementId: wrongAmount } });
ok(r.status === 409 && /amount/.test(r.body.error), "an engagement with the wrong amount is not linked");

const wrongProvider = await created(client, providerB, parseEther("0.35"));
r = await post({ action: "link_engagement", payload: { jobId, engagementId: wrongProvider } });
ok(r.status === 409 && /provider wallet/.test(r.body.error), "an engagement with the wrong provider is not linked");

const byStranger = await created(stranger, providerA, parseEther("0.35"));
r = await post({ action: "link_engagement", payload: { jobId, engagementId: byStranger } });
ok(r.status === 409 && /client wallet/.test(r.body.error), "an engagement funded by another wallet is not linked");

const good = await created(client, providerA, parseEther("0.35"));
const link = await post({ action: "link_engagement", payload: { jobId, engagementId: good } });
ok(link.status === 200 && link.body.job.status === "funded" && link.body.job.engagement_id === good, "the matching engagement is linked and the job becomes funded");

r = await post({ action: "link_engagement", payload: { jobId, engagementId: good } });
ok(r.status === 200 && r.body.alreadyLinked === true, "linking again is harmless");

r = await signed(client, "cancel_job", { jobId });
ok(r.status === 409 && /already funded/.test(r.body.error), "a funded job cannot be cancelled off-chain");

const mine = await signed(providerA, "my_bids");
ok(mine.status === 200 && mine.body.bids[0].status === "selected" && mine.body.bids[0].job.engagement_id === good, "provider A sees the selected bid and the engagement id");

const theirs = await signed(providerB, "my_bids");
ok(theirs.status === 200 && theirs.body.bids[0].status === "not_selected", "provider B sees they were not selected");

console.log("existing escrow lifecycle on the linked engagement");
const id = BigInt(good);
await write(providerA, escrow, EE.abi, "acceptEngagement", [id]);
await write(providerA, escrow, EE.abi, "submitDelivery", [id, keccak256(stringToHex("work"))]);
await write(client, escrow, EE.abi, "acceptDelivery", [id]);
const before = await pub.getBalance({ address: escrow });
await write(providerA, escrow, EE.abi, "withdraw", [id]);
const after = await pub.getBalance({ address: escrow });
ok(before - after === parseEther("0.35"), "provider accepts, delivers, client accepts, provider withdraws the bid amount");

console.log("cancellation paths");
const j2 = await signed(client, "post_job", { ...jobPayload, title: "Second job", budget: "" });
r = await signed(providerA, "submit_bid", { jobId: j2.body.job.id, amount: "5", deliveryDays: 2 });
ok(r.status === 200, "no budget means any price can be bid");
r = await signed(providerA, "withdraw_bid", { bidId: r.body.bid.id });
ok(r.status === 200 && r.body.bid.status === "withdrawn", "provider withdraws an active bid");
r = await signed(providerA, "submit_bid", { jobId: j2.body.job.id, amount: "4", deliveryDays: 2 });
ok(r.status === 200 && r.body.updated === false, "provider can bid again after withdrawing");
r = await signed(stranger, "cancel_job", { jobId: j2.body.job.id });
ok(r.status === 403, "only the client can cancel a job");
r = await signed(client, "cancel_job", { jobId: j2.body.job.id });
ok(r.status === 200 && r.body.job.status === "cancelled", "client cancels an open job");
const open = await post({ action: "list_jobs" });
ok(open.body.jobs.length === 0, "cancelled and awarded jobs leave the open list");
const clientJobs = await post({ action: "list_jobs", payload: { clientWallet: client } });
ok(clientJobs.body.jobs.length === 2, "client still sees all their jobs");

r = await post({ action: "challenge", operation: "post_job", wallet: client, payload: { ...jobPayload, bidDeadline: new Date(Date.now() + 60_000).toISOString() } });
ok(r.status === 400 && /15 minutes/.test(r.body.error), "invalid input is refused before anything is signed");
r = await post({ action: "drop_tables" });
ok(r.status === 400, "unknown actions are refused");

console.log("sign-in and sessions");
async function signIn(wallet: Address) {
  const ch = await post({ action: "challenge", operation: "sign_in", wallet });
  const signature = await w(wallet).signTypedData({ account: wallet, ...ch.body.typedData });
  return post({ action: "sign_in", wallet, nonce: ch.body.nonce, signature });
}
const session = async (wallet: Address) => (await signIn(wallet)).body.token as string;
const as = (token: string, action: string, payload: Record<string, unknown> = {}) => post({ action, token, payload });

let s = await signIn(stranger);
ok(s.status === 200 && typeof s.body.token === "string" && s.body.isVerifier === false, "a wallet signs in with an EIP-712 signature");
const strangerToken = s.body.token;

const chS = await post({ action: "challenge", operation: "sign_in", wallet: stranger });
const sigS = await w(stranger).signTypedData({ account: stranger, ...chS.body.typedData });
r = await post({ action: "sign_in", wallet: providerA, nonce: chS.body.nonce, signature: sigS });
ok(r.status === 401, "a sign-in challenge cannot be used for another wallet");
r = await post({ action: "sign_in", wallet: stranger, nonce: chS.body.nonce, signature: sigS });
ok(r.status === 200, "the matching wallet completes that sign-in");
r = await post({ action: "sign_in", wallet: stranger, nonce: chS.body.nonce, signature: sigS });
ok(r.status === 401, "a sign-in signature cannot be replayed");

r = await as(strangerToken.slice(0, -2) + "xx", "whoami");
ok(r.status === 401, "a tampered session token is refused");
r = await as(strangerToken, "whoami");
ok(r.status === 200 && r.body.wallet === stranger.toLowerCase() && r.body.provider.state === "none" && r.body.kyc === null, "whoami reports the wallet, roles, on-chain and KYC status");

const verifierSession = await signIn(deployer);
ok(verifierSession.body.isVerifier === true && verifierSession.body.isAdmin === true, "the deployer is recognised as verifier and admin");
const verifierToken = verifierSession.body.token;

const clientToken = await session(client);
r = await as(clientToken, "post_job", { ...jobPayload, title: "Session job" });
ok(r.status === 200 && r.body.job.client_wallet === client.toLowerCase(), "job-board actions work with the session instead of per-action signatures");

console.log("KYC");
const png = (seed: number) => btoa(String.fromCharCode(137, 80, 78, 71, 13, 10, 26, 10, seed, seed + 1, seed + 2));
const kycForm = (seed = 1) => ({
  legalName: "Jane Provider",
  email: "jane@example.com",
  country: "Kenya",
  dateOfBirth: "1995-06-15",
  idType: "passport",
  idNumber: "AB1234567",
  consent: true,
  document: { type: "image/png", data: png(seed) },
});

r = await as(strangerToken, "kyc_submit", { ...kycForm(), consent: false });
ok(r.status === 400 && /agree/.test(r.body.error), "an application without consent is refused");
r = await post({ action: "kyc_submit", payload: kycForm() });
ok(r.status === 401, "KYC needs a signed-in session");
r = await as(strangerToken, "kyc_submit", kycForm());
ok(r.status === 200 && r.body.application.status === "submitted" && !("document_path" in r.body.application), "a provider submits an application with an ID document");
const appId = r.body.application.id;
r = await as(strangerToken, "kyc_submit", kycForm(2));
ok(r.status === 409, "a second pending application is refused");

r = await as(strangerToken, "kyc_list");
ok(r.status === 403, "a non-verifier cannot list applications");
r = await as((await session(providerA)), "kyc_document", { id: appId });
ok(r.status === 403, "another wallet cannot download someone's ID document");
r = await as(strangerToken, "kyc_document", { id: appId });
ok(r.status === 200 && r.body.data === png(1), "the applicant can see their own document");

r = await as(verifierToken, "kyc_list", { status: "submitted" });
ok(r.status === 200 && r.body.applications.some((a: { id: string }) => a.id === appId), "the verifier sees the pending application");
r = await as(verifierToken, "kyc_get", { id: appId });
ok(r.status === 200 && r.body.application.legal_name === "Jane Provider" && r.body.application.id_number === "AB1234567", "the verifier opens the full application");
r = await as(verifierToken, "kyc_document", { id: appId });
ok(r.status === 200 && r.body.type === "image/png" && r.body.data === png(1), "the verifier views the ID document");

r = await as(verifierToken, "kyc_review", { id: appId, decision: "approve" });
ok(r.status === 200 && r.body.application.status === "approved" && /^0x[0-9a-f]{64}$/.test(r.body.onChain.credentialHash), "the verifier approves and gets the credential hash to record");
const { credentialHash } = r.body.onChain;
r = await as(verifierToken, "kyc_review", { id: appId, decision: "reject", note: "changed my mind" });
ok(r.status === 409, "a reviewed application cannot be reviewed again");

r = await as(verifierToken, "kyc_record_chain", { id: appId, txHash: "0x" + "11".repeat(32) });
ok(r.status === 404, "recording needs a real transaction");
const now2 = Number((await pub.getBlock()).timestamp);
const wrongTx = await write(deployer, registry, PV.abi, "verifyProvider", [stranger, now2 + 86400, keccak256(stringToHex("other"))]);
r = await as(verifierToken, "kyc_record_chain", { id: appId, txHash: wrongTx.transactionHash });
ok(r.status === 409 && /credential/.test(r.body.error), "a verification with a different credential is not accepted as this approval");
const goodTx = await write(deployer, registry, PV.abi, "verifyProvider", [stranger, now2 + 365 * 86400, credentialHash]);
r = await as(verifierToken, "kyc_record_chain", { id: appId, txHash: goodTx.transactionHash });
ok(r.status === 200 && r.body.application.chain_tx === goodTx.transactionHash && r.body.provider.state === "verified", "the on-chain verification is linked to the approved application");

r = await as(strangerToken, "whoami");
ok(r.body.provider.state === "verified" && r.body.kyc.status === "approved", "the provider now shows as verified");
const openJob = (await as(clientToken, "post_job", { ...jobPayload, title: "Job after KYC" })).body.job;
r = await as(strangerToken, "submit_bid", { jobId: openJob.id, amount: "0.2", deliveryDays: 3 });
ok(r.status === 200, "after KYC and on-chain verification the provider can bid");
r = await as(strangerToken, "kyc_submit", kycForm(3));
ok(r.status === 409 && /already verified/.test(r.body.error), "a verified provider does not need to reapply");

const applicantToken = await session(applicant2);
r = await as(applicantToken, "kyc_submit", kycForm(4));
const app2 = r.body.application.id;
r = await as(verifierToken, "kyc_review", { id: app2, decision: "reject", note: "no" });
ok(r.status === 400 && /reason/.test(r.body.error), "a rejection needs a reason");
r = await as(verifierToken, "kyc_review", { id: app2, decision: "reject", note: "The ID photo is unreadable." });
ok(r.status === 200 && r.body.application.status === "rejected" && r.body.onChain === null, "the verifier rejects with a reason");
r = await as(applicantToken, "kyc_mine");
ok(r.body.application.status === "rejected" && r.body.application.review_note === "The ID photo is unreadable.", "the applicant sees the rejection and the reason");
r = await as(applicantToken, "kyc_submit", kycForm(5));
ok(r.status === 200 && r.body.application.status === "submitted", "a rejected applicant can apply again");

await write(deployer, registry, PV.abi, "suspendProvider", [stranger]);
r = await as(strangerToken, "whoami");
ok(r.body.provider.state === "suspended", "a suspension on chain shows in the provider's status");
r = await as(strangerToken, "submit_bid", { jobId: openJob.id, amount: "0.25", deliveryDays: 3 });
ok(r.status === 403, "a suspended provider can no longer bid");

console.log(`\nALL ${passed} CHECKS PASSED`);
