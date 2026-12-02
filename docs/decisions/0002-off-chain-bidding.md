# 0002 — Bidding off-chain; escrow funded only after a bid is selected

**Status:** Accepted, 2026-11-28 (before the Checkpoint 4 freeze)

## Context

Until now a client had to know a provider's wallet address in advance, agree the price outside the portal, and
lock TRUST in `EngagementEscrow.createEngagement` immediately. Discovery happened outside the product, and the
client paid before seeing any alternative offers.

The goal was: a client posts the work (no payment), several verified providers bid a price and delivery time,
the client compares the bids and selects one, and only then is the escrow funded.

## Options considered

1. **Remove the payment from `createEngagement`.** Rejected: providers would accept work with no guarantee of
   payment, which removes the escrow guarantee that justifies the blockchain (objective 6 of the specification).
   It would also require redeploying the escrow and invalidating the existing evidence.
2. **New on-chain `JobBoard` contract** for jobs and bids. Rejected for this release: a new contract, test suite,
   deployment and evidence set could not be built and verified safely before the freeze, and bids are
   marketplace data, which the specification already places off-chain ("listings, proposals").
3. **Bids off-chain in Supabase, existing escrow unchanged.** Chosen.

## Decision

Jobs and bids live in Supabase behind the `job-board` edge function (`supabase/`). Every protected action is
authorised by a MetaMask signature over a single-use, payload-bound challenge. The function checks
`ProviderVerify.isVerifiedProvider` on chain before accepting or selecting a bid. When the client selects a bid,
the agreed specification text is fixed and its `keccak256` becomes the `specHash`. The client then funds the
**unchanged** escrow with the bid's provider, amount and delivery period. The function links the job to the
engagement only after reading the engagement from chain and confirming that every field matches the bid.

## Consequences

* Posting a job and bidding cost nothing and need no transaction; TRUST is locked only for the chosen bid.
* Contracts, contract addresses, contract tests and previously recorded evidence are unchanged.
* The on-chain record still proves who funded, accepted, delivered, confirmed and was paid. It does not prove
  that the funded amount was the winning bid; that link is checked off-chain and is reproducible by anyone
  holding the spec text (its hash is on chain).
* The marketplace operator (Supabase) can see and could withhold bids. It cannot move funds or alter the
  engagement history. This matches the trust boundary in §2 and §5 of the report.
* The direct "Hire a known provider" form is kept as an optional shortcut.

## Suggested report entries (for the team to review and adapt)

**§7 Features:** Job board: clients post jobs without payment; verified providers bid; clients compare and select
a bid; the escrow is funded with the selected bid's price and linked after an on-chain check.

**§15 Change log (CP3 → CP4):** Added off-chain bidding (Supabase table + edge function, wallet-signature
authorisation, on-chain verification and funding checks). Reason: clients previously had to find a provider and
lock funds before seeing any offers. Contracts unchanged.

**§13 Limitations:** the bid–escrow link is enforced off-chain; job descriptions are public to browsing
providers; no re-awarding without reposting.
