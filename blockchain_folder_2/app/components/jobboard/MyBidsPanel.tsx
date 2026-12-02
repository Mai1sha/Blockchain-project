"use client";

import { useState } from "react";
import {
  announceJobsChanged,
  BID_STATUS_LABEL,
  BID_STATUS_PILL,
  callSigned,
  fmtDate,
  shortAddr,
  timeLeft,
  trust,
  type MyBid,
} from "../../lib/jobBoard";
import { openEngagement } from "../../lib/useView";
import { useWallet } from "../../lib/useWallet";
import Icon from "../ui/Icon";

function nextStep(bid: MyBid): string {
  const job = bid.job;
  if (!job) return "";
  if (bid.status === "active") {
    if (job.status === "cancelled") return "The client cancelled this job.";
    const left = timeLeft(job.bid_deadline);
    return left === "closed"
      ? "Bidding has closed. Waiting for the client to choose."
      : `Waiting for the client to choose. Bidding closes ${left}.`;
  }
  if (bid.status === "selected") {
    if (job.status === "awarded") return "You were selected. Waiting for the client to fund the escrow.";
    if (job.status === "funded") return `Escrow funded as engagement #${job.engagement_id}. Accept it within 7 days of funding.`;
    if (job.status === "cancelled") return "You were selected, but the client cancelled the job before funding it.";
  }
  if (bid.status === "not_selected") return "The client chose another bid.";
  if (bid.status === "withdrawn") return "You withdrew this bid.";
  return "";
}

export default function MyBidsPanel() {
  const wallet = useWallet();
  const [result, setResult] = useState<{ account: string; bids: MyBid[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [withdrawing, setWithdrawing] = useState<string | null>(null);

  async function load() {
    setError("");
    setBusy(true);
    try {
      const { bids } = await callSigned<{ bids: MyBid[] }>("my_bids");
      setResult({ account: wallet.account ?? "", bids });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load your bids.");
    } finally {
      setBusy(false);
    }
  }

  async function withdraw(bidId: string) {
    setError("");
    setWithdrawing(bidId);
    try {
      await callSigned("withdraw_bid", { bidId });
      announceJobsChanged();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not withdraw the bid.");
    } finally {
      setWithdrawing(null);
    }
  }

  if (!wallet.account) {
    return <p className="py-6 text-center text-[13px] text-muted">Connect your wallet to see the bids you have placed.</p>;
  }

  const bids =
    result && result.account.toLowerCase() === wallet.account.toLowerCase() ? result.bids : null;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13px] text-muted">
          Bids placed by <span className="mono">{shortAddr(wallet.account)}</span>. Only you and the client can see them.
        </p>
        <button onClick={load} disabled={busy} className="btn btn-sm btn-secondary">
          {busy ? "Loading…" : bids ? "Refresh" : "Load my bids"}
        </button>
      </div>

      {error && (
        <p role="alert" className="msg-error">
          {error}
        </p>
      )}
      {bids && bids.length === 0 && (
        <div className="empty">
          <span className="empty-icon">
            <Icon name="inbox" />
          </span>
          <p className="font-medium text-ink">No bids from this wallet yet</p>
          <p>Find work under Open jobs.</p>
        </div>
      )}

      <ul className="divide-y divide-line-soft border-t border-line-soft">
        {(bids ?? []).map((bid) => (
          <li key={bid.id} className="py-4">
            <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
              <h3 className="text-[15px] font-semibold">{bid.job?.title ?? "Job removed"}</h3>
              {bid.job?.status === "cancelled" && bid.status !== "withdrawn" ? (
                <span className="pill pill-neutral">Job cancelled</span>
              ) : (
                <span className={`pill ${BID_STATUS_PILL[bid.status]}`}>{BID_STATUS_LABEL[bid.status]}</span>
              )}
            </div>
            <div className="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted">
              <span className="chip">{trust(bid.amount_wei)} TRUST</span>
              <span>
                {bid.delivery_days} {bid.delivery_days === 1 ? "day" : "days"} delivery
              </span>
              <span>Placed {fmtDate(bid.created_at)}</span>
            </div>
            <p className="mt-2 text-[13px] text-muted">{nextStep(bid)}</p>

            {bid.status === "selected" && bid.job?.status === "funded" && bid.job.engagement_id && (
              <button onClick={() => openEngagement(bid.job!.engagement_id!)} className="btn btn-sm btn-primary mt-3">
                Open engagement #{bid.job.engagement_id}
              </button>
            )}
            {bid.status === "active" && bid.job?.status === "open" && (
              <button
                onClick={() => withdraw(bid.id)}
                disabled={withdrawing !== null}
                className="btn-link mt-2 text-muted hover:text-neg"
              >
                {withdrawing === bid.id ? "Withdrawing…" : "Withdraw bid"}
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
