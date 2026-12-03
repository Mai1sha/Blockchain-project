"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatEther, keccak256, stringToHex, type Log } from "viem";
import { publicClient, shortHex, txUrl } from "../lib/chain";
import {
  ESCROW,
  Status,
  STATUS,
  decodeEscrowLog,
  describeEvent,
  escrowAbi,
  fmtTime,
  readEngagement,
  readHistory,
  readLastId,
  sameAddress,
  type DecodedEvent,
  type Engagement,
} from "../lib/escrow";
import { NETWORK_LABEL } from "../escrowConfig";
import { useTransaction } from "../lib/useTransaction";
import { useWallet } from "../lib/useWallet";
import TxStatus from "./TxStatus";
import Blockie from "./ui/Blockie";

type Action = {
  key: string;
  label: string;
  functionName: string;
  needsDeliverable?: boolean;
  tone: "primary" | "danger" | "neutral";
  blockedReason?: string;
};

const STATUS_PILL: Record<number, string> = {
  1: "pill-warn",
  2: "pill-info",
  3: "pill-info",
  4: "pill-ok",
  5: "pill-ok",
  6: "pill-bad",
  7: "pill-neutral",
};

const BUTTON: Record<Action["tone"], string> = {
  primary: "btn-primary",
  danger: "btn-danger",
  neutral: "btn-secondary",
};

function actionsFor(e: Engagement, account: string | null, now: number): Action[] {
  const isClient = sameAddress(account, e.client);
  const isProvider = sameAddress(account, e.provider);
  const out: Action[] = [];

  switch (e.status) {
    case Status.Requested:
      if (isProvider) {
        out.push({
          key: "accept",
          label: "Accept engagement",
          functionName: "acceptEngagement",
          tone: "primary",
          blockedReason: now > e.acceptBy ? "The 7-day acceptance window has closed." : undefined,
        });
        out.push({ key: "decline", label: "Decline", functionName: "declineEngagement", tone: "danger" });
      }
      if (isClient) {
        out.push({ key: "cancel", label: "Cancel engagement", functionName: "cancelEngagement", tone: "danger" });
      }
      break;
    case Status.Accepted:
      if (isProvider) {
        out.push({
          key: "deliver",
          label: "Submit delivery",
          functionName: "submitDelivery",
          needsDeliverable: true,
          tone: "primary",
          blockedReason: now > e.deliverBy ? "The delivery deadline has passed." : undefined,
        });
      }
      if (isClient) {
        out.push({
          key: "overdue",
          label: "Cancel (delivery overdue)",
          functionName: "cancelOverdue",
          tone: "danger",
          blockedReason:
            now <= e.deliverBy ? `Available after the delivery deadline (${fmtTime(e.deliverBy)}).` : undefined,
        });
      }
      break;
    case Status.Delivered:
      if (isClient) {
        out.push({ key: "approve", label: "Accept delivery", functionName: "acceptDelivery", tone: "primary" });
      }
      if (account) {
        out.push({
          key: "timeout",
          label: "Complete after review window",
          functionName: "completeAfterReviewWindow",
          tone: "neutral",
          blockedReason:
            now <= e.reviewBy ? `Available after the review deadline (${fmtTime(e.reviewBy)}).` : undefined,
        });
      }
      break;
    case Status.Completed:
      if (isProvider) {
        out.push({ key: "withdraw", label: "Withdraw payment", functionName: "withdraw", tone: "primary" });
      }
      break;
    case Status.Cancelled:
      if (isClient) {
        out.push({ key: "refund", label: "Withdraw refund", functionName: "withdrawRefund", tone: "primary" });
      }
      break;
  }
  return out;
}

function nextStepHint(e: Engagement): string {
  switch (e.status) {
    case Status.Requested:
      return "Waiting for the provider to accept or decline. The client may cancel until then.";
    case Status.Accepted:
      return "Waiting for the provider to submit the delivery.";
    case Status.Delivered:
      return "Waiting for the client to accept the delivery, or for the review window to pass.";
    case Status.Completed:
      return "Payment is released. Waiting for the provider to withdraw it.";
    case Status.Settled:
      return "Finished: the provider has been paid.";
    case Status.Cancelled:
      return "Cancelled. Waiting for the client to withdraw the refund.";
    case Status.Refunded:
      return "Finished: the client has been refunded.";
    default:
      return "";
  }
}

export default function EngagementActions({ readOnly = false, onSelect }: { readOnly?: boolean; onSelect?: (id: bigint) => void }) {
  const wallet = useWallet();
  const account = readOnly ? null : wallet.account;
  const { tx, send, reset, busy } = useTransaction();

  const [lastId, setLastId] = useState<bigint | null>(null);
  const [idInput, setIdInput] = useState("");
  const [id, setId] = useState<bigint | null>(null);
  const [engagement, setEngagement] = useState<Engagement | null>(null);
  const [history, setHistory] = useState<DecodedEvent[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const selectedRef = useRef<bigint | null>(null);
  const requestRef = useRef(0);
  const onSelectRef = useRef(onSelect);
  useEffect(() => { onSelectRef.current = onSelect; }, [onSelect]);
  useEffect(() => () => { requestRef.current++; }, []);
  const [loadError, setLoadError] = useState("");
  const [loading, setLoading] = useState(false);
  const [deliverable, setDeliverable] = useState("");
  const [deliverableError, setDeliverableError] = useState("");
  const [checkText, setCheckText] = useState("");
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 15000);
    return () => clearInterval(t);
  }, []);

  const load = useCallback(async (target: bigint) => {
    if (selectedRef.current !== target) return;
    const request = ++requestRef.current;
    const current = () => requestRef.current === request && selectedRef.current === target;
    setLoading(true);
    setLoadError("");
    setHistoryLoading(true);
    setHistoryError("");
    let e: Engagement;
    try {
      e = await readEngagement(target);
      if (!current()) return;
      setEngagement(e);
    } catch (err) {
      if (!current()) return;
      console.error(err);
      setEngagement(null);
      setHistory([]);
      setLoadError(`Engagement #${target} does not exist or could not be read from the chain.`);
      setHistoryLoading(false);
      return;
    } finally {
      if (current()) setLoading(false);
    }
    try {
      const h = await readHistory(target, Number(e.createdAt));
      if (current()) setHistory(h);
    } catch (err) {
      if (current()) {
        console.warn("History read failed:", err);
        setHistoryError("Could not refresh transaction history. Please retry.");
      }
    } finally {
      if (current()) setHistoryLoading(false);
    }
  }, []);

  const select = useCallback(
    (target: bigint) => {
      selectedRef.current = target;
      setId(target);
      onSelectRef.current?.(target);
      setEngagement(null);
      setHistory([]);
      setCheckText("");
      setDeliverable("");
      setIdInput(target.toString());
      load(target);
    },
    [load]
  );

  useEffect(() => {
    let active = true;
    readLastId()
      .then((last) => {
        if (!active) return;
        setLastId(last);
        if (last > BigInt(0) && selectedRef.current === null) select(last);
      })
      .catch(() => { if (active) setLoadError("Could not reach the DIDLab RPC to read the escrow contract."); });
    return () => { active = false; };
  }, [select]);

  useEffect(() => {
    const onSelect = (ev: Event) => {
      readLastId().then(setLastId).catch(() => {});
      select((ev as CustomEvent<bigint>).detail);
    };
    window.addEventListener("engagement:select", onSelect);
    return () => window.removeEventListener("engagement:select", onSelect);
  }, [select]);

  useEffect(() => {
    const unwatch = publicClient.watchContractEvent({
      address: ESCROW,
      abi: escrowAbi,
      onLogs: (logs) => {
        const decoded = logs.map((l) => decodeEscrowLog(l as Log)).filter(Boolean) as DecodedEvent[];
        if (decoded.some((d) => d.name === "EngagementCreated")) {
          readLastId().then(setLastId).catch(() => {});
        }
        const current = selectedRef.current;
        if (current !== null && decoded.some((d) => d.engagementId === current)) void load(current);
      },
      onError: (err) => console.error("Escrow event listener error:", err),
    });
    return () => unwatch();
  }, [load]);

  const actions = useMemo(
    () => (engagement ? actionsFor(engagement, account, now) : []),
    [engagement, account, now]
  );

  const role = engagement
    ? sameAddress(account, engagement.client)
      ? "client"
      : sameAddress(account, engagement.provider)
        ? "provider"
        : null
    : null;

  function openId(raw: string) {
    reset();
    if (!/^\d+$/.test(raw.trim()) || BigInt(raw.trim()) === BigInt(0)) {
      setLoadError("Enter a whole-number engagement ID (1 or higher).");
      return;
    }
    select(BigInt(raw.trim()));
  }

  async function run(action: Action) {
    if (id === null) return;
    let args: unknown[] = [id];
    if (action.needsDeliverable) {
      if (!deliverable.trim()) {
        reset();
        setDeliverableError("Describe the delivery (for example a link or file name) before submitting.");
        return;
      }
      setDeliverableError("");
      args = [id, keccak256(stringToHex(deliverable.trim()))];
    }
    const receipt = await send({
      label: action.label,
      address: ESCROW,
      abi: escrowAbi,
      functionName: action.functionName,
      args,
    });
    if (receipt?.status === "success") {
      if (action.needsDeliverable && selectedRef.current === id) setDeliverable("");
      load(id);
    }
  }

  const checkResult = useMemo(() => {
    if (!engagement || !checkText.trim()) return null;
    const h = keccak256(stringToHex(checkText.trim()));
    if (h === engagement.specHash) return { ok: true, text: "Matches the on-chain spec hash." };
    if (h === engagement.deliverableHash) return { ok: true, text: "Matches the on-chain deliverable hash." };
    return { ok: false, text: "Does not match the spec or the deliverable hash." };
  }, [checkText, engagement]);

  const noDelivery = engagement ? /^0x0+$/.test(engagement.deliverableHash) : true;

  return (
    <div className="panel">
      <div className="panel-head flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="panel-title">Engagement</h2>
          <p className="panel-sub">Actions appear only for the wallet allowed to take them.</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <label htmlFor="eng-id" className="sr-only">
            Engagement ID
          </label>
          <span className="text-[13px] text-muted">#</span>
          <input
            id="eng-id"
            inputMode="numeric"
            value={idInput}
            onChange={(e) => setIdInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && openId(idInput)}
            className="input h-8 w-20"
          />
          <button onClick={() => openId(idInput)} className="btn btn-sm btn-secondary">
            Open
          </button>
          <button
            onClick={() => id !== null && id > BigInt(1) && openId((id - BigInt(1)).toString())}
            disabled={id === null || id <= BigInt(1)}
            className="btn btn-sm btn-secondary px-2.5"
            aria-label="Previous engagement"
          >
            Prev
          </button>
          <button
            onClick={() => id !== null && lastId !== null && id < lastId && openId((id + BigInt(1)).toString())}
            disabled={id === null || lastId === null || id >= lastId}
            className="btn btn-sm btn-secondary px-2.5"
            aria-label="Next engagement"
          >
            Next
          </button>
          <button onClick={() => lastId && openId(lastId.toString())} disabled={!lastId} className="btn btn-sm btn-secondary">
            Latest
          </button>
        </div>
      </div>

      <div className="panel-body">
        {loading && <p className="text-[13px] text-muted">Reading the chain…</p>}
        {lastId === BigInt(0) && <p className="text-[13px] text-muted">No engagements exist yet.</p>}
        {loadError && (
          <p role="alert" className="msg-error">
            {loadError}
          </p>
        )}

        {engagement && id !== null && (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-[17px] font-semibold">#{id.toString()}</span>
              <span className={`pill ${STATUS_PILL[engagement.status] ?? "pill-neutral"}`}>
                {STATUS[engagement.status] ?? engagement.status}
              </span>
              <span className="text-[13px] text-muted">
                {role
                  ? `You are the ${role}.`
                  : account
                    ? "Your wallet is not a party to this engagement."
                    : "Connect a wallet to act."}
              </span>
            </div>
            <p className="mt-1 text-[13px] text-muted">{nextStepHint(engagement)}</p>

            <dl className="kv mt-4">
              <div>
                <dt>Client</dt>
                <dd className="mono flex items-center gap-2">
                  <Blockie address={engagement.client} size={18} />
                  {engagement.client}
                </dd>
              </div>
              <div>
                <dt>Provider</dt>
                <dd className="mono flex items-center gap-2">
                  <Blockie address={engagement.provider} size={18} />
                  {engagement.provider}
                </dd>
              </div>
              <div>
                <dt>Escrowed</dt>
                <dd>
                  <span className="chip">{formatEther(engagement.amount)} TRUST</span>
                </dd>
              </div>
              <div>
                <dt>Created</dt>
                <dd>{fmtTime(engagement.createdAt)}</dd>
              </div>
              <div>
                <dt>Accept by</dt>
                <dd>{fmtTime(engagement.acceptBy)}</dd>
              </div>
              <div>
                <dt>Deliver by</dt>
                <dd>
                  {engagement.deliverBy
                    ? fmtTime(engagement.deliverBy)
                    : `${engagement.deliveryPeriod / 86400} days after acceptance`}
                </dd>
              </div>
              <div>
                <dt>Review by</dt>
                <dd>
                  {engagement.reviewBy
                    ? fmtTime(engagement.reviewBy)
                    : `${engagement.reviewPeriod / 86400} days after delivery`}
                </dd>
              </div>
              <div>
                <dt>Completed</dt>
                <dd>
                  {engagement.completedAt
                    ? `${fmtTime(engagement.completedAt)} (${engagement.clientConfirmed ? "client accepted" : "review window passed"})`
                    : "Not yet"}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt>Spec hash</dt>
                <dd className="mono">{engagement.specHash}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt>Deliverable hash</dt>
                <dd className={noDelivery ? "text-muted" : "mono"}>
                  {noDelivery ? "Not delivered yet" : engagement.deliverableHash}
                </dd>
              </div>
            </dl>

            <div className="mt-5 rounded-md border border-line-soft bg-canvas/60 p-4">
              <h3 className="mb-2 text-[13px] font-semibold">Your next step</h3>

              {!wallet.hasWallet && wallet.ready && (
                <p className="text-[13px] text-muted">Install MetaMask to act on engagements. You can still read them.</p>
              )}
              {wallet.hasWallet && !account && (
                <p className="text-[13px] text-muted">Sign in (top right) to see your actions.</p>
              )}
              {account && !wallet.onDidlab && (
                <p className="msg-error">Switch MetaMask to {NETWORK_LABEL} to act.</p>
              )}
              {account && wallet.onDidlab && actions.length === 0 && (
                <p className="text-[13px] text-muted">
                  {role ? "Nothing for you to do right now." : "Only the client or the provider can act on this engagement."}
                </p>
              )}

              {actions.some((a) => a.needsDeliverable && !a.blockedReason) && (
                <div className="mb-3">
                  <label htmlFor="deliverable" className="label">
                    Delivery reference
                  </label>
                  <input
                    id="deliverable"
                    value={deliverable}
                    onChange={(e) => setDeliverable(e.target.value)}
                    placeholder="final-logo-v3.zip, shared via the agreed channel"
                    className="input"
                  />
                  <p className="hint">A link, file name or summary. No personal information; only its hash goes on chain.</p>
                  {deliverableError && <p className="msg-error mt-1">{deliverableError}</p>}
                  {deliverable.trim() && (
                    <p className="mono mt-1 break-all text-xs text-muted">
                      Hash: {keccak256(stringToHex(deliverable.trim()))}
                    </p>
                  )}
                </div>
              )}

              <div className="flex flex-wrap gap-3">
                {actions.map((a) =>
                  a.blockedReason ? (
                    <div key={a.key} className="text-xs text-muted">
                      <button disabled className={`btn ${BUTTON[a.tone]}`}>
                        {a.label}
                      </button>
                      <p className="mt-1">{a.blockedReason}</p>
                    </div>
                  ) : (
                    <button
                      key={a.key}
                      onClick={() => run(a)}
                      disabled={busy || !wallet.canTransact}
                      className={`btn ${BUTTON[a.tone]}`}
                    >
                      {busy && tx.label === a.label ? "Working…" : a.label}
                    </button>
                  )
                )}
              </div>

              <TxStatus tx={tx} onDismiss={reset} />
            </div>

            <h3 className="mt-6 mb-2 text-[13px] font-semibold">On-chain history</h3>
            {historyLoading && <p className="text-[13px] text-muted">Reading transaction history…</p>}
            {historyError && <p role="alert" className="msg-error">{historyError} <button className="btn btn-sm btn-secondary" onClick={() => void load(id)}>Retry</button></p>}
            {history.length === 0 ? (
              !historyLoading && !historyError && <p className="text-[13px] text-muted">No events found for this engagement.</p>
            ) : (
              <div className="overflow-x-auto rounded-md border border-line-soft">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Event</th>
                      <th>Block</th>
                      <th>Transaction</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((h, i) => (
                      <tr key={`${h.txHash}-${i}`}>
                        <td>
                          {describeEvent(h, formatEther)}
                          <span className="block text-xs text-muted">{h.name}</span>
                        </td>
                        <td>{h.blockNumber?.toString()}</td>
                        <td>
                          {h.txHash && (
                            <a
                              href={txUrl(h.txHash)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="mono text-accent hover:underline"
                            >
                              {shortHex(h.txHash)}
                            </a>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <h3 className="mt-6 mb-1 text-[13px] font-semibold">Verify a description</h3>
            <p className="mb-2 text-xs text-muted">
              Paste the agreed specification or the delivery reference. It is hashed in your browser and compared with
              the hashes on chain. Nothing is sent anywhere.
            </p>
            <input
              value={checkText}
              onChange={(e) => setCheckText(e.target.value)}
              placeholder="Paste text to verify"
              className="input"
            />
            {checkResult && <p className={`mt-2 ${checkResult.ok ? "msg-ok" : "msg-error"}`}>{checkResult.text}</p>}
          </>
        )}
      </div>
    </div>
  );
}
