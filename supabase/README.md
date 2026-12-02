# Job board backend (Supabase)

The job board (post a job → verified providers bid → client selects a bid → client funds the escrow) keeps
jobs and bids off-chain in Supabase. The smart contracts are **unchanged**: once a bid is selected, the client
funds the existing `EngagementEscrow` with `createEngagement`, exactly as before, using the bid's provider,
price and delivery time.

| Piece | File |
|---|---|
| Tables, constraints, award function | `migrations/20261128000000_job_board.sql` |
| KYC applications table and private document bucket | `migrations/20261201000000_kyc.sql` |
| Sign-in sessions (EIP-712, HMAC tokens) | `functions/job-board/session.ts` |
| KYC rules (validation, review, provider state) | `functions/job-board/kyc.ts`, tests in `kyc.test.ts` |
| Edge function (HTTP API) | `functions/job-board/index.ts` |
| Pure rules (validation, spec text, funding check) | `functions/job-board/logic.ts` |
| Unit tests for the rules | `functions/job-board/logic.test.ts` (`npm run test:jobboard` from the repo root) |
| End-to-end test and local in-memory database | `tests/e2e/` (`npm run test:jobboard:e2e`, `npm run local`; need [Deno 2](https://deno.com)) |

## How it works

* **Sign in once.** The site asks for one EIP-712 signature (`SignIn`: wallet, nonce, issue and expiry time, bound to
  the chain ID). The function verifies it with `viem.verifyTypedData`, burns the nonce and returns an HMAC-signed
  session token valid for 8 hours. Signed-in requests send the token instead of a per-action signature. The
  response also reports whether the wallet holds `VERIFIER_ROLE` or the admin role, read from ProviderVerify.
* **Posting is free** (no transaction, no gas, no TRUST locked).
* **Only verified providers can bid.** The function calls `ProviderVerify.isVerifiedProvider` on chain 252501
  before accepting a bid, and again before a bid can be selected.
* **Without a session, every protected action is signed.** The browser asks for a challenge bound to the wallet, the action and the
  exact request; the user signs it; the function checks the signature (`viem.verifyMessage`) and burns the
  single-use nonce. A signature cannot be replayed, reused by another wallet, or applied to a different payload.
* **Bids are private** to the bidder and the job's client.
* **KYC.** `kyc_submit` validates the form (age 18+, document type and size), stores the document in the private
  `kyc-documents` bucket and the details in `kyc_applications` (one pending application per wallet). Only the
  owner and verifier wallets can download the document. `kyc_review` (verifier only, not their own) approves or
  rejects with a note; approval returns the `verifyProvider` arguments. `kyc_record_chain` accepts the
  transaction only if its receipt contains a `ProviderVerified` event for that wallet with the application's
  credential hash.
* **Selecting a bid** stores the agreed specification text. Its `keccak256` hash is the `specHash` the client
  passes to `createEngagement`.
* **Linking the funded engagement** needs no signature: `link_engagement` reads `getEngagement(id)` from the
  chain and only marks the job funded if the client, provider, amount, delivery period, review period and spec
  hash all match the selected bid.
* **Row level security** is on with no policies, so the public key cannot read or write the tables directly; only
  the edge function (service role) can.
* **No personal data on chain.** Job text and bids stay in Supabase. Only the spec hash goes on chain, as before.

## Tests

* `npm run test:jobboard` — 28 unit tests of the rules (amount parsing, input limits, spec text, funding match,
  sessions, KYC validation and review).
* `npm run local` — runs the whole app on your computer with this function and an in-memory database, so you
  can click through it in the browser without a Supabase project. See "Run Everything Locally" in the main README.
* `npm run test:jobboard:e2e` — 70 end-to-end checks, including sign-in, sessions and the KYC flow through to
  the on-chain record, (Windows, macOS or Linux). It deploys the real ProviderVerify and EngagementEscrow
  to a local Hardhat node, runs the real edge function under Deno with an in-memory database, and drives the
  whole flow with test wallets: post, bid, select, fund, link, then the escrow lifecycle through to withdrawal.
  It includes adversarial cases: unverified bidder, bidding on your own job, replayed signature, signature
  reused for a different payload or by a different wallet, reading or selecting someone else's bids, second
  selection, and linking engagements with the wrong amount, provider or client.

The e2e test does not exercise the real Postgres policies; the migration was checked separately against
PostgreSQL 16 (constraints, the one-live-bid index, `jb_select_bid`, and that the public role cannot read the
tables or call the function).

## Deploy (one time, about 10 minutes)

You need access to the team's Supabase project (the same one the `engagement-data` function runs in).

### 1. Create the tables

Supabase dashboard → **SQL Editor** → **New query** → paste the whole of
`migrations/20261128000000_job_board.sql` → **Run**. Then do the same with `migrations/20261201000000_kyc.sql`
(it also creates the private `kyc-documents` storage bucket). Both are safe to run again.

(CLI alternative: `npx supabase link --project-ref <ref>` then `npx supabase db push`.)

### 2. Deploy the edge function

**Dashboard:** **Edge Functions** → **Deploy a new function** → **Via Editor**. Name it exactly `job-board`.
Create four files, `index.ts`, `logic.ts`, `kyc.ts` and `session.ts`, with the contents of the files in `functions/job-board/`.
Then open the function's **Details / Settings** and turn **off** "Enforce JWT verification" (users authenticate
with a wallet signature, not a Supabase login). Deploy.

**CLI:**

```bash
npx supabase login
npx supabase functions deploy job-board --no-verify-jwt --project-ref <project-ref>
```

### 3. Optional secrets

The defaults match the live deployment, so nothing is required. Set these under **Edge Functions → Secrets**
only if something changes:

| Secret | Default | Purpose |
|---|---|---|
| `DIDLAB_RPC` | `https://eth.didlab.org` | Chain 252501 RPC |
| `REGISTRY_ADDRESS` | `0x74483FA46Fc8ee453E0fE03485254dB6D24B1080` | ProviderVerify |
| `ESCROW_ADDRESS` | `0x3fbeE1dBC1929620cAcdcc3C0DA4F2B60f473C88` | EngagementEscrow |
| `ALLOWED_ORIGIN` | `*` | Set to `https://teamms.didlab.org` to restrict browser origins |
| `JOB_BOARD_SERVICE_KEY` | Supabase's built-in service key | Only if the project has no `SUPABASE_SERVICE_ROLE_KEY` |
| `JOB_BOARD_SESSION_SECRET` | Derived from the service key | Key that signs session tokens. Set a long random value to rotate sessions independently |

Never put the service key or the session secret in the frontend or in the repository.

**KYC data.** Names, dates of birth, ID numbers and documents are personal data. They are reachable only through
the function (row level security with no policies, private bucket). Decide with the course staff how long to
keep them, and delete test applications and their files after the demo.

### 4. Check it

```bash
curl -s -X POST "https://<project-ref>.supabase.co/functions/v1/job-board" \
  -H "Content-Type: application/json" \
  -H "apikey: <publishable key>" \
  -d '{"action":"list_jobs"}'
# → {"jobs":[]}
```

Then run the full flow on the site with two wallets (see the main README, "Job board").

## Recovery and known limitations

* **Funded but the job still says "waiting for escrow funding"** (for example the browser closed after the
  transaction): open *Jobs*, then *My jobs*, expand "Already funded? Link the engagement by ID", enter the engagement ID.
  The function re-checks it on chain before linking.
* **Wrong amount or provider funded by mistake:** the job is not linked. The engagement is still a normal escrow:
  the client can cancel it in the *Engagements* view before the provider accepts and withdraw a full refund.
* **Re-awarding:** a selection cannot be undone. Cancel the job and post it again.
* **The contract does not know about bids.** That the funded amount equals the winning bid is enforced by this
  function and by the UI, not by the contract; a provider who is funded a different amount can decline.
* **Job descriptions are visible to anyone browsing open jobs.** Users are warned not to include personal data.
* Basic abuse limits only: 20 signing requests per wallet per minute and 20 open jobs per client.
