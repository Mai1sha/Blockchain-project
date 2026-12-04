# Security Review — Service Portal contracts

Guided Lab 3 · Checkpoint 4 · DIDLab chain 252501
Author: Sadia Alam · Branch: `security-audit-sadia` (based on `main` at `982bec0`)

---

## 1. Scope

| Item | Detail |
| --- | --- |
| Contracts in scope | `contracts/ProviderVerify.sol`, `contracts/EngagementEscrow.sol`, `contracts/interfaces/IProviderRegistry.sol` |
| Out of scope | `ServiceRegistry.sol` and `ProjectAnchor.sol` (earlier labs; not deployed or called by the Service Portal). The Next.js frontend and Supabase edge functions were read only where they call the contracts or hold keys; they were not audited. |
| Compiler | Solidity 0.8.26 (as set in `hardhat.config.js`), optimizer on, EVM target `paris` |
| Deployed versions reviewed | ProviderVerify `0x74483FA46Fc8ee453E0fE03485254dB6D24B1080` (tx `0x47c0ce3d…5745`, block 6681710) · EngagementEscrow `0x3fbeE1dBC1929620cAcdcc3C0DA4F2B60f473C88` (tx `0x39ff8edf…d194`, block 6682519) |
| Source reviewed | `main` at commit `982bec0`, which matches the deployed contracts. Fixes in Section 5 exist only on `security-audit-sadia` and are **not deployed**. |

## 2. Method

1. **Manual audit** of every state-changing function, including constructors and inherited OpenZeppelin role functions, against five classes: access control, input validation, reentrancy, unchecked external calls and state-ordering. Every "no finding" entry gives a reason.
2. **Adversarial testing** (`test/adversarial.test.js`, 25 tests): role boundaries probed from the wrong role, hostile inputs, exact deadline boundaries, out-of-order calls, a recipient that rejects ETH, and tests documenting each finding. A mutation check (deliberately breaking the contracts four ways) confirmed each break was caught by its test.
3. **AI-assisted audit** in a fresh session with no project context. Every claim was verified with a test (`test/ai-verification.test.js`, 5 tests) or refuted with a line-by-line reason.
4. **Integration check**: before choosing the fix for PV-2, the frontend's calls to `verifyProvider` were read, which changed the fix (Section 5).

Result: **97 tests passing** on `security-audit-sadia` (61 project + 6 vault lab + 25 adversarial + 5 AI verification).

## 3. Findings

| ID | Contract · function | Class | Scenario | Severity | Status |
| --- | --- | --- | --- | --- | --- |
| EE-1 | Escrow · `submitDelivery` → `completeAfterReviewWindow` | State-ordering | After the provider submits any non-zero hash, the client has no exit (cancel, cancel-overdue and refund all revert in `Delivered`); funds release to the provider after `reviewBy`. Test `[FINDING EE-1]`. | Medium | Accepted |
| X-1 | ProviderVerify roles → Escrow | Access control | A compromised VERIFIER or ADMIN key can verify an attacker-controlled wallet; combined with EE-1, a client who engages it can lose funds. Revocation does not stop engagements already accepted. | Medium (key-dependent) | Accepted, mitigated by Section 7 |
| PV-3 | ProviderVerify · constructor | Access control (configuration) | `scripts/deploy-provider-verify.js` hardcodes `adminDelay = 0`, and `scripts/deploy.js` defaults to 0. Admin handover therefore has no waiting period in which a malicious transfer could be noticed. | Low | Accepted (requires redeploy) |
| PV-1 | ProviderVerify · `verifyProvider` | Input validation | Zero `credentialHash` accepted, so no credential is committed. | Low | Fixed in source, not deployed |
| PV-2 | ProviderVerify · `verifyProvider` | Input validation | No upper bound on `expiresAt`; uint48-max makes verification effectively permanent. | Low | Fixed in source, not deployed |
| EE-2 | Escrow · `createEngagement` | Input validation | No minimum amount; anyone can open 1-wei engagements against any verified provider (griefing). | Low | Accepted |
| EE-3 | Escrow · `withdraw` / `withdrawRefund` | Unchecked external calls (handled) | Payout goes only to `msg.sender`; a recipient that cannot receive ETH, or a lost key, locks those funds permanently. Failure is handled correctly (reverts, nothing marked paid). | Low | Accepted |
| AI-3 | Escrow · `acceptDelivery` / `completeAfterReviewWindow` | State-ordering | After `reviewBy`, a third party can front-run the client's late confirmation, so `clientConfirmed` is recorded as `false`. No funds move. | Low | Accepted |
| AI-4 | Escrow · (no function) | State-ordering | No cancel path from `Accepted`, even by agreement; funds wait until `deliverBy` (up to 180 days). | Low | Accepted |
| 5d | ProviderVerify | Maintainability | Did not declare `is IProviderRegistry`. | Informational | Fixed in source, not deployed |
| AI-5b | ProviderVerify · `verifyProvider` | Input validation | Renewal overwrites `verifiedAt`; original date remains in event history. | Informational | Accepted |
| AI-6 | Escrow · `createEngagement` | Input validation | A verified provider with a second wallet can build `clientConfirmed = true` records. | Informational | Accepted |
| AI-5c | ProviderVerify · `revokeProvider` | — | Revocation is permanent. | — | Not a vulnerability (by design) |

**No finding:** reentrancy (ProviderVerify makes no external calls; escrow payouts use `nonReentrant` plus checks-effects-interactions, proven by the `ReentrantProvider` test); unchecked external calls (`_send` reverts on failure); escrow access control (every lifecycle function is restricted to the correct party; `completeAfterReviewWindow` is open by design and gives the caller nothing).

## 4. The AI audit

| AI claim | Verdict | Evidence |
| --- | --- | --- |
| 1. Client cannot reject a delivery (High) | Real (= EE-1); severity kept at Medium | `[FINDING EE-1]` test. The AI's "1 hour" example assumes the client chose the minimum review period. |
| 2. One verifier key decides trust (Medium) | Real, conditional (= X-1, PV-2) | Line 78 gating; `[FINDING PV-2]` test |
| 3. Front-run flips `clientConfirmed` (Low) | Real (missed by my audit) | Test AI-3 |
| 4. No cancel after acceptance (Low) | Real (missed by my audit) | Test AI-4 |
| 5a. Zero hash, no expiry cap | Real (= PV-1, PV-2) | Finding tests |
| 5b. `verifiedAt` overwritten | Real, informational (missed by my audit) | Test AI-5a |
| 5c. Revocation irreversible | Not a vulnerability: by design | Documented "Permanently revoke"; existing test requires it |
| 5d. Missing `is IProviderRegistry` | Real, informational (missed by my audit) | Line 12 |
| 6. Self-dealing reputation | Real but narrower than stated (missed by my audit) | Tests AI-6 and "AI-6 limit": the provider wallet must already be verified |
| "No issues" list | Agrees, except one claim | It stated the admin handover has "a delay". The delay is a deployment parameter, and it is 0 (PV-3). |

**What it missed:** PV-3 (it presented a delay it could not see as a safeguard), EE-3 (it considered only griefing, not honest recipients who cannot receive ETH) and EE-2 (it reviewed `createEngagement` only for self-dealing).

**Summary:** the AI caught the most serious finding and five real issues I had missed; it invented no false defects but overstated three; and it missed three, including a confident claim about deployment configuration it had no way to check.

## 5. Fixes

| Field | Value |
| --- | --- |
| finding | PV-1, PV-2 (input validation), 5d (maintainability) |
| fix | `ProviderVerify.sol`: inherits `IProviderRegistry`; new `InvalidCredential` error rejects a zero hash; new `MAX_VERIFICATION_PERIOD = 366 days` caps expiry |
| regression_test | `[FIXED PV-1] rejects a zero credential hash`; `[FIXED PV-2] rejects an expiry at the uint48 maximum`; `[FIXED PV-2] expiry is capped at exactly 366 days from now`; `accepts the app's KYC expiry … browser clock runs ahead of the chain`. For 5d, the compiler is the check. |
| before | Old contract (from `main`): 94 passing, 3 failing (the three `[FIXED]` tests) |
| after | Fixed contract: 97 passing |
| old_contract | ProviderVerify `0x74483FA46Fc8ee453E0fE03485254dB6D24B1080` (deployed, unchanged) |
| new_contract | Not redeployed |
| deploy_tx | Not applicable |

**Why 366 days.** `KycReview.tsx` (via `lib/kyc.ts`) sets the expiry to browser time plus exactly 365 days, while the contract measures from the block timestamp, which usually lags the browser. A 365-day cap made that call revert in testing. The one-day margin keeps KYC approval working.

**Why not redeployed.** `EngagementEscrow` stores the registry address as `immutable`, so a fixed ProviderVerify also needs a new escrow. That migration would require new addresses in `blockchain_folder_2/app/escrowConfig.ts`, in both edge functions (`engagement-data` hardcodes the escrow address), in both READMEs and in the committed builds; a new `abi.json`; re-approving every KYC-approved provider; and reconciling the job-board table, whose unique `engagement_id` would collide when a new escrow restarts IDs at 1. For three Low/Informational fixes that the app already satisfies in practice, that cost is not justified. The fixed source stays on `security-audit-sadia` and is not merged into `main`, so `main` keeps matching the deployed bytecode.

## 6. Residual risk

| Risk | Why it is acceptable for this project |
| --- | --- |
| **EE-1** no dispute path | The client chooses the review period (up to 180 days) and can confirm or wait. Fixing it needs an arbiter role and dispute rules, which is a new trusted party and a larger design than this course project. Providers are KYC-verified off-chain before they can be engaged, which limits who can exploit it. **Would not be acceptable with real money; first change for any production version.** |
| **X-1** trust in verification keys | Inherent to a registry-gated design. Mitigated by key custody (Section 7). |
| **PV-3** zero admin delay | Can only be fixed by redeploying. Mitigated by keeping the admin key offline from day-to-day use (Section 7). Any future redeploy must set `ADMIN_DELAY_SECONDS`. |
| **PV-1, PV-2, 5d** fixed in source only | The app already sends a non-zero credential hash and a 30- or 365-day expiry, so the gap is reachable only by someone calling the contract directly with the VERIFIER key, which is X-1. |
| **EE-2, EE-3, AI-3, AI-4, AI-5b, AI-6** | No loss of other users' funds: each is griefing, a delay, a flag, or affects only the party's own funds or reputation data. |
| **Testnet context** | Chain 252501 is a course testnet; recorded engagements carry small test amounts (e.g. 0.01 TRUST). The accepted risks above are judged against that value. |

## 7. Key management

| Key / secret | Address | What it controls | Where it lives | If it leaks |
| --- | --- | --- | --- | --- |
| **ProviderVerify ADMIN** (`DEFAULT_ADMIN_ROLE`, also the deployer) **and a VERIFIER** | `0x8Cd7F85acC2c2D5bc69b448d09DB06664ef4e121` | Revoke providers; grant/revoke `VERIFIER_ROLE`; start an admin handover; and, as a verifier, verify, renew, suspend and reinstate providers | Held by **Sadia Alam** in MetaMask; also `DEPLOYER_KEY` in a local, git-ignored `.env` if used for deployment | Attacker grants itself VERIFIER → verifies its own wallets → EE-1 drain path (X-1). It can also **permanently** revoke every legitimate provider; because revocation is irreversible and the escrow's registry is immutable, recovery means redeploying both contracts. With `adminDelay = 0` it can take over the admin role with no waiting period. It **cannot** move escrowed funds directly. |
| **VERIFIER** (`VERIFIER_ROLE`), three holders | Sadia's admin wallet `0x8Cd7…e121` (above); a wallet held by **Maisha Islam**; a wallet held by **the course instructor** | Verify, renew, suspend and reinstate providers | Each holder's own MetaMask; `VERIFIER_KEY` in a local `.env` for scripts | Any one of the three can verify attacker wallets (up to uint48-max expiry on the deployed contract, PV-2) → X-1, so the chance of a leak grows with each holder. A verifier can also suspend legitimate providers, which blocks new acceptances but causes no fund loss (clients can still cancel and refund). The admin can revoke the role from any verifier. |
| **Escrow deployer** | `0xAEA4eF37a02A3Db6E2D8D71c68e3941064c59EC1` | Nothing in the escrow, which has no owner or admin | MetaMask; `DEPLOYER_KEY` when deploying | No contract privilege. This wallet is also the team's verified **test provider**, so a leak exposes that provider's own engagements and payouts. |
| **Client / provider test keys** | e.g. `0x5513…4d61` (client in `WalletAuthTest.tsx`) | Only their own engagements | MetaMask; `CLIENT_KEY` / `PROVIDER_KEY` in local `.env` | Only that party's engagements and funds. |
| **Supabase service-role key** | — | Full database and storage access, including KYC personal data (names, dates of birth, ID numbers, documents) | Supabase Edge Function secrets only; never in the repo or frontend | Off-chain but the highest privacy impact: all KYC data exposed. If `JOB_BOARD_SESSION_SECRET` is not set, the session secret is derived from this key, so an attacker could also forge sign-in sessions for any wallet. Rotate the key immediately. |
| **`JOB_BOARD_SESSION_SECRET`** (optional) | — | Signs sign-in sessions | Supabase secrets | Forge sessions for any wallet; rotate to invalidate all sessions. |

**Controls already in place**
- `.env` is listed in `.gitignore`, and no `.env` file is tracked (`git ls-files`); `.env.example` holds names only.
- No AI tool handled a private key; every on-chain transaction was approved by a team member in MetaMask (Checkpoint 2 report).
- Admin handover is two-step (`beginDefaultAdminTransfer` → `acceptDefaultAdminTransfer`), and the admin role cannot be granted with `grantRole` (adversarial test).
- Revocation is admin-only, separate from the verifier role (adversarial test).

**Weaknesses and what we would change for production**
1. Admin and deployer keys may sit in a plaintext `.env` on a laptop. Remove them from `.env` after deployment and keep the admin key in a hardware wallet.
2. The admin wallet is also a day-to-day verifier, so the key used routinely for KYC approvals is the same key that can revoke providers and grant roles. Use a separate wallet for verification and keep the admin key for rare admin actions only.
3. There are three verifier keys, one held outside the team. Each adds a way to reach X-1. Keep verifier roles to the minimum needed, and revoke the instructor's role once grading is finished.
4. `adminDelay = 0`. Redeploy with `ADMIN_DELAY_SECONDS` of several days (the test suite already uses 3 days).
5. A single admin key. Move admin to a multisig so no one person's leak is fatal.

**Incident response if a VERIFIER key leaks** (Maisha's or the instructor's): the admin revokes that wallet's `VERIFIER_ROLE`, then reviews recent `ProviderVerified` events and suspends any provider the attacker verified. The admin can permanently revoke those addresses if needed.

**Incident response if the ADMIN key leaks:** because the admin wallet is also a verifier, assume both powers are compromised. If still in control, Sadia immediately revokes `VERIFIER_ROLE` from any unknown address and checks for a pending admin transfer. Because the delay is 0, there is little time to react, so in practice the response is to warn clients not to create new engagements, deploy fresh ProviderVerify and EngagementEscrow contracts with a non-zero admin delay, re-verify legitimate providers, and point the frontend and edge functions at the new addresses. Funds already in the old escrow stay withdrawable by their own clients and providers, because the admin has no power over them.
