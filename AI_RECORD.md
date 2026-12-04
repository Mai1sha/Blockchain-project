# AI Usage Record


| Field | Entry |
| --- | --- |
| **Tools used ** | ChatGPT , claude|
| **What We asked for** | We took AI's help in breaking down the milestone1 requirements. AI helped to understand the DIDLab read-only verification activity; organizing and referencing the A3 trust-boundary diagram; developing and refining the B3 suitability verdict and verifier sentence; converting the completed proposal into Markdown; and using Git to add documentation, integrate teammate commits, resolve conflicts, and keep the original proposal separate from the new Milestone 1 proposal. A2, B2, C2, and C3 were completed by Maisha Islam with AI's help and Sadia Alam contributed to A1, B1, C1, D3, B3, E2 and compiled the contract, ran the four tests, gathered the D3 evidence, added the DIDLab verification script, and updated the README. Both of us did the verdict(B3) and milestone planning(E1) together with a solid discussion along AI's help.
| **What it produced** | The AI produced breakdown of the M1, explanations of the DIDLab verification steps, suggested wording and structure for the B3 verdict and verifier sentence, guidance for storing and referencing the trust-boundary diagram, Markdown formatting for the proposal, and Git commands for staging files, rebasing, resolving conflicts, restoring a previous file version, and pushing changes. |
| **How you verified it** | The team reviewed the AI-assisted wording against the course requirements and the actual project design. The chain ID was checked directly on DIDLab, the Solidity contract was compiled, and all four tests were run successfully. The team checked file locations and Markdown rendering in VS Code and GitHub, reviewed `git status` and `git log`, and confirmed that `INITIAL_ACT_PROPOSAL.md` retained its original text while `PROPOSAL.md` remained a separate Milestone 1 file. |
| **What it got wrong** | AI guidance initially contributed to incorrect proposal file placement and an unintended change to the initial proposal. The team identified the problem, restored the original proposal from Git history, and added the new proposal separately. Some suggested image references needed adjustment to match the repository. The team also rejected any implication that blockchain registration proves real-world authorship; the final design only verifies the recorded file commitment and ownership-transfer history. |

## Guided Lab 3 — Adversarial Security Audit (Sadia Alam)

| Field | Entry |
| --- | --- |
| **Tools used (or "none")** | Claude (Anthropic) as a guided assistant throughout the lab. For the Activity 8 audit: [tool and model used], run in a fresh session with no project history. |
| **What you asked for** | From Claude: a walkthrough of all eleven activities; diagnosis of the Activity 3 reentrancy test failure; drafts of the Activity 6 five-class analysis of ProviderVerify and EngagementEscrow, the Activity 7 adversarial tests (`test/adversarial.test.js`, `contracts/test/RejectingProvider.sol`) and the Activity 9 verification tests (`test/ai-verification.test.js`); the PV-1, PV-2 and 5d fixes to `ProviderVerify.sol`; report sections for Activities 6–10, `docs/SECURITY_REVIEW.md` and a README note; and the Git commands for the branch. From the Activity 8 tool: an independent security audit of the two contracts across the five classes, with exploit scenarios and severities, given only the contract source and the lab prompt. |
| **What it produced** | Claude explained that Solidity 0.8 checked arithmetic was reverting the handout's reentrancy attack (panic 0x11) and suggested `unchecked` in the teaching contract only. It drafted the findings tables (EE-1, X-1, EE-2, EE-3, PV-1, PV-2, PV-3), 25 adversarial tests and 5 AI-verification tests, the three `ProviderVerify` fixes with regression tests, and the report text. After reading the repository it identified the deploy scripts' zero `adminDelay`, the migration cost of redeploying, and the wallets named in the Checkpoint 2 report. The Activity 8 audit produced six findings and a "reviewed, no issues found" list; its complete output is in the appendix below. |
| **How you verified it** | I ran every test in my own environment: 67 passing after the vault activities, 90 after the adversarial tests, 95 after the AI-verification tests, and 97 with the fixed contract. For the fix, I ran the suite against the old `ProviderVerify.sol` from `main` (94 passing, 3 failing: exactly the three `[FIXED]` tests) and against the fixed version (97 passing). I checked each finding against the contract source and confirmed the wallet holders myself (my wallet `0x8Cd7…e121` is the admin and a verifier; Maisha and the instructor also hold verifier wallets). I made the decision not to redeploy after weighing the migration cost for our live project. Every claim from the Activity 8 audit was verified with a test or refuted with a line-by-line reason (report section 9). |
| **What it got wrong** | **Claude:** its first PV-2 fix capped expiry at 365 days, which would have made every KYC approval in our app revert, because `KycReview.tsx` sends browser time plus exactly 365 days. It caught this only after reading the frontend, and changed the cap to 366 days with a test. One regression test initially left a pending transaction when run against the old contract, which made two unrelated tests fail; this was fixed. It also drafted the Activity 7 mutation-check paragraph as a first-person claim before I had run the check myself, and flagged that I must either run it or delete it. **Activity 8 audit tool:** it overstated three claims (rated EE-1 High using a minimum review window the client chooses; treated permanent revocation, which is intended, as a risk; omitted that self-dealing needs an already-verified provider) and missed three findings (EE-2, EE-3, PV-3). It stated that the admin transfer has "a delay" when the deployment uses zero. |

### Appendix — Activity 8: complete, unedited AI audit output

Reproduced in full from the tool's output (converted from .docx to Markdown; headings shifted one level so they nest under this section; text unchanged).


#### EngagementEscrow & ProviderVerify Security Audit


##### Summary

The main problem is high severity: after a provider submits a delivery, the client cannot reject it, so the escrow pays out for any non-zero hash. The other findings are medium, low or informational.

Scope: EngagementEscrow.sol, ProviderVerify.sol and IProviderRegistry.sol. This was a manual review. The contracts were not compiled and no tests were run, so the exploit paths are reasoned out, not executed.

| \#  | Severity             | Contract         | Function(s)                                         | Class                               |
|-----|----------------------|------------------|-----------------------------------------------------|-------------------------------------|
| 1   | High                 | EngagementEscrow | submitDelivery, completeAfterReviewWindow, withdraw | State-ordering (missing transition) |
| 2   | Medium (conditional) | ProviderVerify   | verifyProvider                                      | Access control                      |
| 3   | Low                  | EngagementEscrow | acceptDelivery / completeAfterReviewWindow          | State-ordering                      |
| 4   | Low                  | EngagementEscrow | none (missing provider cancel after Accepted)       | State-ordering                      |
| 5   | Informational        | ProviderVerify   | verifyProvider, revokeProvider                      | Input validation                    |
| 6   | Informational        | EngagementEscrow | createEngagement                                    | Input validation                    |

##### Findings

###### 1. High: the client cannot reject a delivery, so the provider is paid for anything

- **Functions:** EngagementEscrow.submitDelivery, completeAfterReviewWindow, withdraw

- **Class:** State-ordering. Strictly, this is a design flaw outside the five listed classes: there is no transition from Delivered to a rejected or disputed state. Both ways out of Delivered, acceptDelivery and the timeout, end in Completed.

- **Exploit:**

  1.  The provider calls acceptEngagement(id).

  2.  The provider immediately calls submitDelivery(id, keccak256("anything")). The only check on the hash is that it is not zero.

  3.  The provider waits out reviewPeriod, which can be as short as 1 hour (MIN_PERIOD).

  4.  Anyone calls completeAfterReviewWindow(id), and then the provider calls withdraw(id) for the full amount.

- After step 2 the client has no recourse. Revoking or suspending the provider changes nothing, because verification is only checked when an engagement is created and accepted. That matches the contract's own comment, but it also means a provider exposed as fraudulent partway through still gets paid.

- **Fix:** Add a client-only rejectDelivery/dispute callable before reviewBy. It should move the engagement to a Disputed state that resolves only through an arbiter, a refund or a split. Without it, the escrow stops protecting the client once anything is "delivered".

###### 2. Medium (conditional on key compromise or misuse): one verifier key decides who is trusted

- **Function:** ProviderVerify.verifyProvider

- **Class:** Access control

- **Exploit:** Whoever holds VERIFIER_ROLE can verify any address, with an expiry as late as the uint48 maximum, and the admin plays no part. If that key is compromised, the attacker verifies wallets they control, gets clients to engage them, and drains each escrow through Finding 1. The same key can also suspend a provider between createEngagement and acceptEngagement. That blocks acceptance but causes no loss, because the client can still cancel and take a refund.

- **Fix:** Put the verifier behind a multisig or timelock and cap expiresAt (for example, 1 year or less). Consider requiring an admin co-signature on new verifications.

###### 3. Low: anyone can front-run a late confirmation and flip clientConfirmed to false

- **Functions:** acceptDelivery / completeAfterReviewWindow

- **Class:** State-ordering

- **Exploit:** After reviewBy has passed, a client who calls acceptDelivery late can be front-run by anyone calling completeAfterReviewWindow. The engagement still completes, but it is recorded as a timeout (clientConfirmed = false). No funds are lost. The damage is to any reputation system that reads the flag, and a competitor could do this on purpose.

- **Fix:** Accept the behavior, or reserve completeAfterReviewWindow for the provider during a short grace period.

###### 4. Low: nobody can cancel after acceptance, even when both sides agree

- **Functions:** none; the gap lies between acceptEngagement and cancelOverdue

- **Class:** State-ordering

- **Scenario:** After accepting, the provider has no way to cancel or refund. If they cannot do the work, the client's funds stay locked until deliverBy, which can be up to 180 days away, and only then can the client call cancelOverdue. No funds are stolen, but they are frozen for no reason.

- **Fix:** Add a providerWithdraw callable from Accepted that refunds the client.

###### 5. Informational: input validation in ProviderVerify

- verifyProvider accepts a credentialHash of zero and puts no upper limit on expiresAt. Each renewal also overwrites verifiedAt, so the original verification date is lost.

- revokeProvider cannot be undone. If the admin revokes the wrong address by mistake, that wallet can never be verified again.

- ProviderVerify does not declare is IProviderRegistry. It works because the function signatures match today, but the compiler will not catch it if they diverge.

###### 6. Informational: fake reputation

- createEngagement only rejects a client and provider at the same address. One person with two wallets can engage themselves repeatedly and build up clientConfirmed = true records. Anything that uses that flag as reputation should account for this.

##### Reviewed, no issues found

| Area                           | Result                                                                                                                                                                                                                                                                                                                              |
|--------------------------------|-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Reentrancy                     | Not found. withdraw and withdrawRefund are nonReentrant and set a terminal status (Settled/Refunded) before sending ETH. Re-entering any function for the same id fails its status check. Re-entering for a different id only reaches the caller's own funds. getEngagement already returns the terminal state during the callback. |
| Unchecked external calls       | Not found. \_send checks the return value and reverts on failure. Its only recipient is msg.sender, so returndata or gas griefing harms only the attacker. The registry call is a view on an immutable address whose code is checked in the constructor.                                                                            |
| Escrow access control          | Not found. Every state-changing function is gated to the correct party. completeAfterReviewWindow is open to anyone by design. No admin, owner or upgrade path can move escrowed funds.                                                                                                                                             |
| Double payment and accounting  | Not found. Completed is reachable only from Delivered, and Cancelled only from Requested or Accepted. Settled and Refunded are terminal, so each id pays out once. There is no receive/fallback, so ETH enters only through createEngagement, apart from harmless forced sends.                                                     |
| Deadline boundaries            | Not found. submitDelivery is allowed up to and including deliverBy, and cancelOverdue only after it, so the two never overlap and never both fail. reviewBy works the same way. A Requested engagement past acceptBy can still be cancelled by the client.                                                                          |
| Overflow and casts             | Not found. Adding at most 180 days or 7 days to a uint48 timestamp cannot overflow, and 0.8 arithmetic is checked.                                                                                                                                                                                                                  |
| Escrow input validation        | Covered: zero address, provider equal to client, zero value, zero hashes and period bounds.                                                                                                                                                                                                                                         |
| Struct packing comment         | Correct: 6 slots, with the packed slots holding 28, 30 and 22 bytes.                                                                                                                                                                                                                                                                |
| "Revocation never traps funds" | The claim holds. Accepted engagements finish normally, and requested ones can always be cancelled by the client.                                                                                                                                                                                                                    |
| ProviderVerify roles           | Not found. Revoke is admin-only, suspend and verify are verifier-only, revoked addresses cannot be re-verified, and the admin handover uses OpenZeppelin's two-step transfer with a delay.                                                                                                                                          |
