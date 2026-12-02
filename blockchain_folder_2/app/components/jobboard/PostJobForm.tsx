"use client";

import { useState } from "react";
import { announceJobsChanged, callSigned, type Job } from "../../lib/jobBoard";
import { useWallet } from "../../lib/useWallet";

const BIDDING_WINDOWS = [
  { label: "1 hour", ms: 60 * 60 * 1000 },
  { label: "6 hours", ms: 6 * 60 * 60 * 1000 },
  { label: "1 day", ms: 24 * 60 * 60 * 1000 },
  { label: "3 days", ms: 3 * 24 * 60 * 60 * 1000 },
  { label: "7 days", ms: 7 * 24 * 60 * 60 * 1000 },
  { label: "14 days", ms: 14 * 24 * 60 * 60 * 1000 },
  { label: "30 days", ms: 30 * 24 * 60 * 60 * 1000 },
];

export default function PostJobForm({ onPosted }: { onPosted?: (job: Job) => void }) {
  const wallet = useWallet();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [budget, setBudget] = useState("");
  const [windowIndex, setWindowIndex] = useState(3);
  const [reviewDays, setReviewDays] = useState("3");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [posted, setPosted] = useState<Job | null>(null);

  async function submit() {
    setError("");
    setPosted(null);

    if (title.trim().length < 3) return setError("Enter a title of at least 3 characters.");
    if (description.trim().length < 10) return setError("Describe the work in at least 10 characters.");
    if (budget.trim() && !/^\d+(\.\d{1,18})?$/.test(budget.trim())) {
      return setError("Budget must be a TRUST amount like 0.5, or left empty.");
    }
    const review = Number(reviewDays);
    if (!Number.isInteger(review) || review < 1 || review > 30) {
      return setError("Review period must be a whole number of days from 1 to 30.");
    }

    setBusy(true);
    try {
      const { job } = await callSigned<{ job: Job }>("post_job", {
        title: title.trim(),
        description: description.trim(),
        budget: budget.trim(),
        bidDeadline: new Date(Date.now() + BIDDING_WINDOWS[windowIndex].ms).toISOString(),
        reviewDays: review,
      });
      setPosted(job);
      setTitle("");
      setDescription("");
      setBudget("");
      announceJobsChanged();
      onPosted?.(job);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not post the job.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="max-w-2xl space-y-4">
      <p className="text-[13px] text-muted">
        Posting is free. No transaction is sent and no TRUST is locked. You fund the
        escrow later, with the price of the bid you select.
      </p>

      <div>
        <label htmlFor="pj-title" className="label">
          Title
        </label>
        <input
          id="pj-title"
          type="text"
          maxLength={120}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Logo design for a coffee shop"
          className="input"
        />
      </div>

      <div>
        <label htmlFor="pj-desc" className="label">
          Description
        </label>
        <textarea
          id="pj-desc"
          rows={5}
          maxLength={4000}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Scope, deliverables, number of revisions, file formats"
          className="input"
        />
        <p className="hint">
          Visible to everyone browsing jobs. Leave out names, emails, phone numbers and other personal details.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <label htmlFor="pj-budget" className="label">
            Budget (TRUST)
          </label>
          <input
            id="pj-budget"
            type="text"
            inputMode="decimal"
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
            placeholder="Optional"
            className="input"
          />
          <p className="hint">Bids above it are refused.</p>
        </div>
        <div>
          <label htmlFor="pj-window" className="label">
            Bidding open for
          </label>
          <select
            id="pj-window"
            value={windowIndex}
            onChange={(e) => setWindowIndex(Number(e.target.value))}
            className="input"
          >
            {BIDDING_WINDOWS.map((w, i) => (
              <option key={w.label} value={i}>
                {w.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="pj-review" className="label">
            Review period (days)
          </label>
          <input
            id="pj-review"
            type="number"
            min={1}
            max={30}
            value={reviewDays}
            onChange={(e) => setReviewDays(e.target.value)}
            className="input"
          />
          <p className="hint">Time you get to check the delivery.</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button onClick={submit} disabled={busy || !wallet.hasWallet || !wallet.account} className="btn btn-primary">
          {busy ? "Posting…" : "Post job"}
        </button>
        {wallet.ready && (!wallet.hasWallet || !wallet.account) && (
          <span className="text-[13px] text-muted">
            {!wallet.hasWallet ? "Install MetaMask to post a job." : "Connect your wallet to post a job."}
          </span>
        )}
      </div>

      {error && (
        <p role="alert" className="msg-error">
          {error}
        </p>
      )}
      {posted && (
        <p role="status" className="msg-ok">
          Posted. Bids are open until {new Date(posted.bid_deadline).toLocaleString()}.
        </p>
      )}
    </div>
  );
}
