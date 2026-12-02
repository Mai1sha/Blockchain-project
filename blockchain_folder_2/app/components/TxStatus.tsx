"use client";

import { txUrl } from "../lib/chain";
import type { TxState } from "../lib/useTransaction";
import { useWallet } from "../lib/useWallet";

const STYLE: Record<string, { box: string; title: string }> = {
  simulating: { box: "callout-info", title: "Checking" },
  "awaiting-signature": { box: "callout-warn", title: "Confirm in MetaMask" },
  pending: { box: "callout-info", title: "Pending" },
  confirmed: { box: "callout-ok", title: "Confirmed" },
  reverted: { box: "callout-error", title: "Reverted" },
  rejected: { box: "callout-warn", title: "Rejected in wallet" },
  failed: { box: "callout-error", title: "Not sent" },
};

export default function TxStatus({ tx, onDismiss }: { tx: TxState; onDismiss?: () => void }) {
  const wallet = useWallet();
  if (tx.phase === "idle") return null;
  const done = !["simulating", "awaiting-signature", "pending"].includes(tx.phase);
  if (done && tx.account && wallet.account && tx.account.toLowerCase() !== wallet.account.toLowerCase()) return null;
  const s = STYLE[tx.phase];

  return (
    <div role="status" aria-live="polite" className={`callout mt-4 ${s.box}`}>
      <div className="flex items-start justify-between gap-3">
        <p className="font-medium">
          {tx.label}: {s.title}
        </p>
        {done && onDismiss && (
          <button onClick={onDismiss} className="btn-link text-muted">
            Dismiss
          </button>
        )}
      </div>
      <p className="mt-1 break-words text-muted">{tx.message}</p>
      {tx.hash && (
        <p className="mt-1 break-all">
          <a href={txUrl(tx.hash)} target="_blank" rel="noopener noreferrer" className="mono text-accent hover:underline">
            {tx.hash}
          </a>
        </p>
      )}
      {tx.blockNumber !== undefined && (
        <dl className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted">
          <div>
            Block <span className="text-ink">{tx.blockNumber.toString()}</span>
          </div>
          <div>
            Gas used <span className="text-ink">{tx.gasUsed?.toString()}</span>
          </div>
          <div>
            Confirmed in <span className="text-ink">{((tx.confirmMs ?? 0) / 1000).toFixed(1)} s</span>
          </div>
        </dl>
      )}
    </div>
  );
}
