"use client";

import { useCallback, useEffect, useState } from "react";
import type { Address } from "viem";
import { publicClient } from "../../lib/chain";
import { REGISTRY_ADDRESS } from "../../escrowConfig";
import {
  announceJobsChanged,
  callPublic,
  callSigned,
  JOBS_CHANGED,
  shortAddr,
  timeLeft,
  trust,
  type Job,
} from "../../lib/jobBoard";
import { useWallet } from "../../lib/useWallet";
import Blockie from "../ui/Blockie";
import Icon from "../ui/Icon";
import { sameAddress } from "../../lib/escrow";
import type { Role } from "../../lib/session";
import { goTo } from "../../lib/useView";

const registryAbi = [
  {
    type: "function",
    name: "isVerifiedProvider",
    stateMutability: "view",
    inputs: [{ name: "provider", type: "address" }],
    outputs: [{ name: "", type: "bool" }],
  },
] as const;

function useProviderVerified(account: Address | null) {
  const [result, setResult] = useState<{ account: Address; verified: boolean | null } | null>(null);

  useEffect(() => {
    if (!account) return;
    let cancelled = false;
    publicClient
      .readContract({ address: REGISTRY_ADDRESS, abi: registryAbi, functionName: "isVerifiedProvider", args: [account] })
      .then((v) => !cancelled && setResult({ account, verified: v as boolean }))
      .catch(() => !cancelled && setResult({ account, verified: null }));
    return () => {
      cancelled = true;
    };
  }, [account]);

  return account && result && sameAddress(result.account, account) ? result.verified : undefined;
}

function BidForm({ job }: { job: Job }) {
  const [amount, setAmount] = useState("");
  const [days, setDays] = useState("7");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  async function submit() {
    setError("");
    setDone("");
    if (!/^\d+(\.\d{1,18})?$/.test(amount.trim()) || Number(amount) <= 0) {
      return setError("Enter your price in TRUST, for example 0.25.");
    }
    const d = Number(days);
    if (!Number.isInteger(d) || d < 1 || d > 180) return setError("Delivery time must be 1 to 180 whole days.");

    setBusy(true);
    try {
      const { updated } = await callSigned<{ updated: boolean }>("submit_bid", {
        jobId: job.id,
        amount: amount.trim(),
        deliveryDays: d,
        message: message.trim(),
      });
      setDone(updated ? "Bid updated." : "Bid submitted. Track it under My bids.");
      announceJobsChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not submit the bid.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 rounded-md border border-line-soft bg-canvas/60 p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={`bid-amt-${job.id}`} className="label">
            Your price (TRUST)
          </label>
          <input
            id={`bid-amt-${job.id}`}
            type="text"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder={job.budget_wei ? `Up to ${trust(job.budget_wei)}` : "0.25"}
            className="input"
          />
        </div>
        <div>
          <label htmlFor={`bid-days-${job.id}`} className="label">
            Delivery time (days after accepting)
          </label>
          <input
            id={`bid-days-${job.id}`}
            type="number"
            min={1}
            max={180}
            value={days}
            onChange={(e) => setDays(e.target.value)}
            className="input"
          />
        </div>
      </div>
      <label htmlFor={`bid-msg-${job.id}`} className="label mt-3">
        Proposal (optional)
      </label>
      <textarea
        id={`bid-msg-${job.id}`}
        rows={2}
        maxLength={2000}
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        placeholder="How you will do the work. No personal contact details."
        className="input"
      />
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button onClick={submit} disabled={busy} className="btn btn-primary">
          {busy ? "Sending…" : "Submit bid"}
        </button>
        <span className="text-xs text-muted">Bidding is free. Bidding again replaces your earlier bid.</span>
      </div>
      {error && (
        <p role="alert" className="msg-error mt-2">
          {error}
        </p>
      )}
      {done && (
        <p role="status" className="msg-ok mt-2">
          {done}
        </p>
      )}
    </div>
  );
}

export default function OpenJobsList({ role }: { role: Role | null }) {
  const wallet = useWallet();
  const isProvider = role === "provider";
  const verified = useProviderVerified(isProvider ? wallet.account : null);
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [openForm, setOpenForm] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { jobs } = await callPublic<{ jobs: Job[] }>("list_jobs");
      setJobs(jobs);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load jobs.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(load, 0);
    window.addEventListener(JOBS_CHANGED, load);
    return () => {
      clearTimeout(timer);
      window.removeEventListener(JOBS_CHANGED, load);
    };
  }, [load]);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13px] text-muted">Jobs accepting bids. Only verified provider wallets can bid.</p>
        <button onClick={load} disabled={loading} className="btn btn-sm btn-secondary">
          {loading ? "Loading…" : "Refresh"}
        </button>
      </div>

      {isProvider && verified !== undefined && (
        <div
          className={`callout mb-4 flex flex-wrap items-center justify-between gap-3 ${
            verified ? "callout-ok" : verified === null ? "callout-warn" : "callout-info"
          }`}
        >
          <span>
            {verified === null
              ? "Could not check your verification status on chain right now."
              : verified
                ? "Your wallet is a verified provider. You can bid."
                : "Only verified providers can bid. Complete the identity check to start bidding."}
          </span>
          {verified === false && (
            <button onClick={() => goTo("verification")} className="btn btn-sm btn-primary">
              Get verified
            </button>
          )}
        </div>
      )}
      {role === "client" && (
        <p className="callout callout-info mb-4">You are signed in as a client. Switch to Provider in the account menu to bid.</p>
      )}

      {error && (
        <p role="alert" className="msg-error">
          {error}
        </p>
      )}
      {jobs === null && !error && <p className="py-6 text-center text-[13px] text-muted">Loading jobs…</p>}
      {jobs && jobs.length === 0 && (
        <div className="empty">
          <span className="empty-icon">
            <Icon name="inbox" />
          </span>
          <p className="font-medium text-ink">No open jobs right now</p>
          <p>New jobs appear here as soon as a client posts them.</p>
          {role === "client" && (
            <button
              onClick={() => window.dispatchEvent(new CustomEvent("jobboard:tab", { detail: "post" }))}
              className="btn btn-sm btn-primary mt-2"
            >
              Post a job
            </button>
          )}
        </div>
      )}

      <ul className="divide-y divide-line-soft border-t border-line-soft">
        {(jobs ?? []).map((job) => {
          const mine = sameAddress(job.client_wallet, wallet.account);
          return (
            <li key={job.id} className="py-4">
              <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                <h3 className="text-[15px] font-semibold">{job.title}</h3>
                <span className="chip">{job.budget_wei ? `Up to ${trust(job.budget_wei)} TRUST` : "Open budget"}</span>
              </div>
              <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-[13px] text-muted">{job.description}</p>
              <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted">
                <span>
                  Closes <span className="text-ink">{timeLeft(job.bid_deadline)}</span>
                </span>
                <span>
                  {job.bid_count} {job.bid_count === 1 ? "bid" : "bids"}
                </span>
                <span>Review {job.review_days} {job.review_days === 1 ? "day" : "days"}</span>
                <span className="inline-flex items-center gap-1.5">
                  <Blockie address={job.client_wallet} size={14} />
                  <span className="mono">{shortAddr(job.client_wallet)}</span>
                </span>
              </div>
              {mine ? (
                <p className="mt-2 text-xs text-muted">Posted by you. Bids are in My jobs.</p>
              ) : !isProvider ? null : openForm === job.id ? (
                <BidForm key={wallet.account ?? "none"} job={job} />
              ) : (
                <button onClick={() => setOpenForm(job.id)} disabled={verified === false} className="btn btn-sm btn-secondary mt-3">
                  Place a bid
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
