"use client";

import { useCallback, useEffect, useState } from "react";
import type { Address, Log } from "viem";
import { decodeEscrowLog, ESCROW, escrowAbi } from "../../lib/escrow";
import {
  announceJobsChanged,
  BID_STATUS_LABEL,
  callPublic,
  callSigned,
  DAY_SECONDS,
  fmtDate,
  JOB_STATUS_LABEL,
  JOB_STATUS_PILL,
  JOBS_CHANGED,
  shortAddr,
  timeLeft,
  trust,
  type Bid,
  type Job,
} from "../../lib/jobBoard";
import { useTransaction } from "../../lib/useTransaction";
import { openEngagement } from "../../lib/useView";
import { useWallet } from "../../lib/useWallet";
import Blockie from "../ui/Blockie";
import Icon from "../ui/Icon";
import TxStatus from "../TxStatus";

function BidsTable({ job }: { job: Job }) {
  const [bids, setBids] = useState<Bid[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState<string | null>(null);

  async function loadBids() {
    setError("");
    setBusy(true);
    try {
      const { bids } = await callSigned<{ bids: Bid[] }>("list_bids", { jobId: job.id });
      setBids(bids);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load bids.");
    } finally {
      setBusy(false);
    }
  }

  async function select(bidId: string) {
    setError("");
    setBusy(true);
    try {
      await callSigned("select_bid", { jobId: job.id, bidId });
      setConfirming(null);
      announceJobsChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not select the bid.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-center gap-3">
        <button onClick={loadBids} disabled={busy} className="btn btn-sm btn-secondary">
          {busy && !bids ? "Loading…" : bids ? "Refresh bids" : `View bids (${job.bid_count})`}
        </button>
        <span className="text-xs text-muted">Bids are private and visible only to you.</span>
      </div>

      {error && (
        <p role="alert" className="msg-error mt-2">
          {error}
        </p>
      )}
      {bids && bids.length === 0 && <p className="mt-3 text-[13px] text-muted">No bids yet.</p>}
      {bids && bids.length > 0 && (
        <div className="mt-3 overflow-x-auto rounded-md border border-line-soft">
          <table className="data-table">
            <thead>
              <tr>
                <th>Provider</th>
                <th>Price</th>
                <th>Delivery</th>
                <th>Proposal</th>
                <th className="text-right">
                  <span className="sr-only">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {bids.map((bid) => (
                <tr key={bid.id}>
                  <td>
                    <span className="inline-flex items-center gap-2" title={bid.provider_wallet}>
                      <Blockie address={bid.provider_wallet} size={18} />
                      <span className="mono">{shortAddr(bid.provider_wallet)}</span>
                    </span>
                    <span className="mt-1 block">
                      {bid.provider_verified === true ? (
                        <span className="pill pill-ok">Verified</span>
                      ) : bid.provider_verified === false ? (
                        <span className="pill pill-bad">Not verified</span>
                      ) : (
                        <span className="pill pill-neutral">Unknown</span>
                      )}
                    </span>
                  </td>
                  <td className="whitespace-nowrap">
                    <span className="chip">{trust(bid.amount_wei)} TRUST</span>
                  </td>
                  <td className="whitespace-nowrap">
                    {bid.delivery_days} {bid.delivery_days === 1 ? "day" : "days"}
                  </td>
                  <td className="max-w-xs whitespace-pre-wrap text-muted">{bid.message || "No proposal"}</td>
                  <td className="text-right">
                    {bid.status !== "active" ? (
                      <span className="text-xs text-muted">{BID_STATUS_LABEL[bid.status]}</span>
                    ) : confirming === bid.id ? (
                      <span className="inline-flex flex-col items-end gap-1">
                        <button onClick={() => select(bid.id)} disabled={busy} className="btn btn-sm btn-primary">
                          Confirm
                        </button>
                        <button onClick={() => setConfirming(null)} className="btn-link text-muted">
                          Cancel
                        </button>
                      </span>
                    ) : (
                      <button
                        onClick={() => setConfirming(bid.id)}
                        disabled={busy || bid.provider_verified === false}
                        className="btn btn-sm btn-secondary"
                      >
                        Select
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {bids && bids.length > 0 && (
        <p className="hint">Selecting a bid closes bidding. Nothing is paid until you fund the escrow.</p>
      )}
    </div>
  );
}

function FundPanel({ job, account }: { job: Job; account: Address | null }) {
  const { tx, send, reset, busy } = useTransaction();
  const [linkError, setLinkError] = useState("");
  const [linking, setLinking] = useState(false);
  const [manualId, setManualId] = useState("");
  const [copied, setCopied] = useState(false);
  const bid = job.selected_bid;

  const link = useCallback(
    async (engagementId: string, txHash?: string) => {
      setLinkError("");
      setLinking(true);
      try {
        await callPublic("link_engagement", { jobId: job.id, engagementId, txHash });
        announceJobsChanged();
        openEngagement(engagementId);
      } catch (e) {
        setLinkError(e instanceof Error ? e.message : "Could not link the engagement.");
      } finally {
        setLinking(false);
      }
    },
    [job.id],
  );

  if (!bid || !job.spec_hash) return null;

  async function fund() {
    if (!bid || !job.spec_hash) return;
    setLinkError("");
    const receipt = await send({
      label: "Fund escrow",
      address: ESCROW,
      abi: escrowAbi,
      functionName: "createEngagement",
      args: [bid.provider_wallet, job.spec_hash, bid.delivery_days * DAY_SECONDS, job.review_days * DAY_SECONDS],
      value: BigInt(bid.amount_wei),
    });
    if (receipt?.status !== "success") return;
    const created = receipt.logs.map((l) => decodeEscrowLog(l as Log)).find((e) => e?.name === "EngagementCreated");
    if (!created) {
      setLinkError("The escrow was funded, but its engagement ID could not be read. Enter it below to link it.");
      return;
    }
    await link(created.engagementId.toString(), receipt.transactionHash);
  }

  async function copySpec() {
    try {
      await navigator.clipboard.writeText(job.spec_text ?? "");
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  const isClient = !!account && account.toLowerCase() === job.client_wallet.toLowerCase();

  return (
    <div className="mt-3 rounded-md border border-line-soft bg-canvas/60 p-4">
      <dl className="kv">
        <div>
          <dt>Selected provider</dt>
          <dd className="mono flex items-center gap-2">
            <Blockie address={bid.provider_wallet} size={18} />
            {bid.provider_wallet}
          </dd>
        </div>
        <div>
          <dt>Price and delivery</dt>
          <dd>
            {trust(bid.amount_wei)} TRUST, {bid.delivery_days} {bid.delivery_days === 1 ? "day" : "days"}
          </dd>
        </div>
      </dl>
      <p className="mt-3 text-[13px] text-muted">
        Funding locks this amount in the escrow contract. The provider then has 7 days to accept. If they decline or
        do not respond, you can withdraw a full refund.
      </p>

      {job.spec_text && (
        <details className="mt-3 text-[13px]">
          <summary className="cursor-pointer font-medium text-accent">Agreed specification</summary>
          <p className="mono mt-2 rounded-md border border-line-soft bg-surface p-2 text-xs break-words">{job.spec_text}</p>
          <p className="mono mt-1 text-xs break-all text-muted">Hash: {job.spec_hash}</p>
          <button onClick={copySpec} className="btn-link mt-1">
            {copied ? "Copied" : "Copy text"}
          </button>
        </details>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button onClick={fund} disabled={busy || linking || !isClient} className="btn btn-primary">
          {busy ? "Working…" : linking ? "Linking…" : `Fund escrow: ${trust(bid.amount_wei)} TRUST`}
        </button>
        {!isClient && <span className="text-xs text-muted">Switch to the wallet that posted this job.</span>}
      </div>
      <TxStatus tx={tx} onDismiss={reset} />

      {linkError && (
        <p role="alert" className="msg-error mt-2">
          {linkError}
        </p>
      )}

      <details className="mt-4 text-xs">
        <summary className="cursor-pointer text-muted">Already funded? Link the engagement by ID</summary>
        <div className="mt-2 flex gap-2">
          <input
            type="text"
            inputMode="numeric"
            value={manualId}
            onChange={(e) => setManualId(e.target.value)}
            placeholder="Engagement ID"
            className="input h-8 w-36"
          />
          <button
            onClick={() => link(manualId.trim())}
            disabled={linking || !/^[1-9]\d*$/.test(manualId.trim())}
            className="btn btn-sm btn-secondary"
          >
            Link
          </button>
        </div>
        <p className="hint">The engagement is checked on chain against the selected bid before it is linked.</p>
      </details>
    </div>
  );
}

function ClientJobCard({ job, account }: { job: Job; account: Address | null }) {
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState("");
  const [confirmCancel, setConfirmCancel] = useState(false);

  async function cancel() {
    setCancelError("");
    setCancelBusy(true);
    try {
      await callSigned("cancel_job", { jobId: job.id });
      announceJobsChanged();
    } catch (e) {
      setCancelError(e instanceof Error ? e.message : "Could not cancel the job.");
    } finally {
      setCancelBusy(false);
      setConfirmCancel(false);
    }
  }

  return (
    <li className={`py-4 ${job.status === "cancelled" ? "opacity-60" : ""}`}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <h3 className="text-[15px] font-semibold">{job.title}</h3>
        <span className={`pill ${JOB_STATUS_PILL[job.status]}`}>{JOB_STATUS_LABEL[job.status]}</span>
      </div>
      <div className="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted">
        <span>Posted {fmtDate(job.created_at)}</span>
        {job.status === "open" && (
          <span>
            Bidding closes <span className="text-ink">{timeLeft(job.bid_deadline)}</span>
          </span>
        )}
        <span>
          {job.bid_count} {job.bid_count === 1 ? "bid" : "bids"}
        </span>
        <span>{job.budget_wei ? `Budget ${trust(job.budget_wei)} TRUST` : "Open budget"}</span>
      </div>

      {job.status === "open" && <BidsTable job={job} />}
      {job.status === "awarded" && <FundPanel job={job} account={account} />}
      {job.status === "funded" && job.engagement_id && (
        <div className="mt-3 flex flex-wrap items-center gap-3 text-[13px]">
          <span>
            Escrow funded as engagement <strong>#{job.engagement_id}</strong>
            {job.selected_bid && <> for {trust(job.selected_bid.amount_wei)} TRUST</>}.
          </span>
          <button onClick={() => openEngagement(job.engagement_id!)} className="btn btn-sm btn-secondary">
            Open engagement
          </button>
        </div>
      )}

      {(job.status === "open" || job.status === "awarded") && (
        <div className="mt-3 text-xs">
          {confirmCancel ? (
            <span className="flex flex-wrap items-center gap-3">
              <span>Cancel this job? Bidding stops and nothing is paid.</span>
              <button onClick={cancel} disabled={cancelBusy} className="btn-link text-neg">
                {cancelBusy ? "Cancelling…" : "Cancel job"}
              </button>
              <button onClick={() => setConfirmCancel(false)} className="btn-link text-muted">
                Keep it
              </button>
            </span>
          ) : (
            <button onClick={() => setConfirmCancel(true)} className="btn-link text-muted hover:text-neg">
              Cancel job
            </button>
          )}
          {cancelError && (
            <p role="alert" className="msg-error mt-1">
              {cancelError}
            </p>
          )}
        </div>
      )}
    </li>
  );
}

export default function MyJobsPanel() {
  const wallet = useWallet();
  const account = wallet.account;
  const [result, setResult] = useState<{ account: string; jobs: Job[] } | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!account) return;
    setLoading(true);
    try {
      const { jobs } = await callPublic<{ jobs: Job[] }>("list_jobs", { clientWallet: account });
      setResult({ account, jobs });
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load your jobs.");
    } finally {
      setLoading(false);
    }
  }, [account]);

  useEffect(() => {
    const timer = setTimeout(load, 0);
    window.addEventListener(JOBS_CHANGED, load);
    return () => {
      clearTimeout(timer);
      window.removeEventListener(JOBS_CHANGED, load);
    };
  }, [load]);

  if (!account) {
    return <p className="py-6 text-center text-[13px] text-muted">Connect your wallet to see the jobs you have posted.</p>;
  }

  const jobs = result && result.account === account ? result.jobs : null;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13px] text-muted">
          Jobs posted by <span className="mono">{shortAddr(account)}</span>. Compare bids, select one, then fund the
          escrow.
        </p>
        <button onClick={load} disabled={loading} className="btn btn-sm btn-secondary">
          {loading ? "Loading…" : "Refresh"}
        </button>
      </div>
      {error && (
        <p role="alert" className="msg-error">
          {error}
        </p>
      )}
      {jobs === null && !error && <p className="py-6 text-center text-[13px] text-muted">Loading your jobs…</p>}
      {jobs && jobs.length === 0 && (
        <div className="empty">
          <span className="empty-icon">
            <Icon name="briefcase" />
          </span>
          <p className="font-medium text-ink">No jobs from this wallet yet</p>
          <p>Post a job to start receiving bids. Posting is free.</p>
          <button
            onClick={() => window.dispatchEvent(new CustomEvent("jobboard:tab", { detail: "post" }))}
            className="btn btn-sm btn-primary mt-2"
          >
            Post a job
          </button>
        </div>
      )}
      <ul className="divide-y divide-line-soft border-t border-line-soft">
        {(jobs ?? []).map((job) => (
          <ClientJobCard key={job.id} job={job} account={account} />
        ))}
      </ul>
    </div>
  );
}
