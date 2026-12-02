"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Abi, Address, Hash } from "viem";
import abi from "../../../abi.json";
import { REGISTRY_ADDRESS } from "../../escrowConfig";
import { addressUrl, txUrl } from "../../lib/chain";
import { callSession, shortAddr } from "../../lib/jobBoard";
import {
  ID_TYPE_LABEL,
  KYC_STATUS_LABEL,
  KYC_STATUS_PILL,
  credentialHash,
  fmtDay,
  verificationExpiry,
  type KycApplication,
  type KycStatus,
} from "../../lib/kyc";
import { sessionFor } from "../../lib/session";
import { useTransaction } from "../../lib/useTransaction";
import {
  PROVIDER_LABEL,
  PROVIDER_PILL,
  announceProviderChanged,
  formatDate,
  readProvider,
  type ProviderRecord,
} from "../../lib/useProviderRecord";
import { useWallet } from "../../lib/useWallet";
import TxStatus from "../TxStatus";
import Blockie from "../ui/Blockie";
import Icon from "../ui/Icon";
import DocumentPreview from "./DocumentPreview";

const registryAbi = abi as Abi;

const FILTERS: { id: KycStatus | "all"; label: string }[] = [
  { id: "submitted", label: "Waiting" },
  { id: "approved", label: "Approved" },
  { id: "rejected", label: "Rejected" },
  { id: "all", label: "All" },
];

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[130px_minmax(0,1fr)] gap-3 py-2 text-[13px]">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function Detail({ id, me, onChanged }: { id: string; me: string; onChanged: () => void }) {
  const wallet = useWallet();
  const isAdmin = !!sessionFor(wallet.account)?.isAdmin;
  const { tx, send, reset, busy: txBusy } = useTransaction();
  const [app, setApp] = useState<KycApplication | null>(null);
  const [provider, setProvider] = useState<ProviderRecord | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await callSession<{ application: KycApplication; provider: ProviderRecord | null }>("kyc_get", { id }, me);
      setApp(res.application);
      setProvider(res.provider);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the application.");
    }
  }, [id, me]);

  useEffect(() => {
    const timer = setTimeout(load, 0);
    return () => clearTimeout(timer);
  }, [load]);

  async function refresh() {
    if (app) setProvider(await readProvider(app.wallet).catch(() => provider));
    await load();
    announceProviderChanged();
    onChanged();
  }

  async function recordOnChain(target: KycApplication): Promise<boolean> {
    if (!target.credential_id) return false;
    const receipt = await send({
      label: "Verify provider",
      address: REGISTRY_ADDRESS,
      abi: registryAbi,
      functionName: "verifyProvider",
      args: [target.wallet, verificationExpiry(), credentialHash(target.credential_id)],
    });
    if (receipt?.status !== "success") return false;
    await callSession("kyc_record_chain", { id: target.id, txHash: receipt.transactionHash as Hash }, me);
    return true;
  }

  async function run(task: () => Promise<string | null>) {
    setError("");
    setDone("");
    setBusy(true);
    try {
      const message = await task();
      if (message) setDone(message);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The action failed.");
    } finally {
      setBusy(false);
      await refresh().catch(() => undefined);
    }
  }

  const approve = () =>
    run(async () => {
      const res = await callSession<{ application: KycApplication }>("kyc_review", { id, decision: "approve", note: note.trim() }, me);
      setNote("");
      const recorded = await recordOnChain(res.application);
      return recorded
        ? "Approved and recorded on chain. The provider can now bid."
        : "Approved. The on-chain record was not completed; use Record on chain to finish.";
    });

  const reject = () =>
    run(async () => {
      if (note.trim().length < 5) throw new Error("Write a reason for the provider (at least 5 characters).");
      await callSession("kyc_review", { id, decision: "reject", note: note.trim() }, me);
      setNote("");
      return "Rejected. The provider can see your note and apply again.";
    });

  const record = () =>
    run(async () => (app && (await recordOnChain(app)) ? "Recorded on chain. The provider can now bid." : null));

  const chainOnly = (label: string, functionName: string, message: string) =>
    run(async () => {
      if (!app) return null;
      const receipt = await send({ label, address: REGISTRY_ADDRESS, abi: registryAbi, functionName, args: [app.wallet] });
      return receipt?.status === "success" ? message : null;
    });

  if (!app) {
    return (
      <div className="panel panel-body text-[13px] text-muted">{error ? <span className="msg-error">{error}</span> : "Loading application…"}</div>
    );
  }

  const own = wallet.account?.toLowerCase() === app.wallet.toLowerCase();
  const state = provider?.state ?? "none";
  const working = busy || txBusy;

  return (
    <div className="panel">
      <div className="panel-head flex items-start gap-3">
        <Blockie address={app.wallet} size={32} />
        <div className="min-w-0 flex-1">
          <h2 className="panel-title">{app.legal_name}</h2>
          <a href={addressUrl(app.wallet)} target="_blank" rel="noopener noreferrer" className="mono block truncate text-[12px] text-accent hover:underline">
            {app.wallet}
          </a>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <span className={`pill ${KYC_STATUS_PILL[app.status]}`}>{KYC_STATUS_LABEL[app.status]}</span>
          <span className={`pill ${PROVIDER_PILL[state]}`}>{PROVIDER_LABEL[state]}</span>
        </div>
      </div>

      <div className="panel-body space-y-5">
        <dl className="divide-y divide-line-soft">
          <Row label="Email">{app.email}</Row>
          <Row label="Date of birth">{fmtDay(app.date_of_birth)}</Row>
          <Row label="Country">{app.country}</Row>
          <Row label="Document">{ID_TYPE_LABEL[app.id_type]}</Row>
          <Row label="Number">
            <span className="mono">{app.id_number}</span>
          </Row>
          <Row label="Submitted">{fmtDay(app.created_at)}</Row>
          {app.reviewed_at && (
            <Row label="Reviewed">
              {fmtDay(app.reviewed_at)} by <span className="mono">{app.reviewer_wallet ? shortAddr(app.reviewer_wallet) : "—"}</span>
            </Row>
          )}
          {app.review_note && <Row label="Note">{app.review_note}</Row>}
          {app.chain_tx && (
            <Row label="On-chain record">
              <a href={txUrl(app.chain_tx)} target="_blank" rel="noopener noreferrer" className="mono text-accent hover:underline">
                {app.chain_tx.slice(0, 18)}…
              </a>
            </Row>
          )}
          {provider && provider.expiresAt > 0 && <Row label="Expires">{formatDate(provider.expiresAt)}</Row>}
        </dl>

        <div>
          <h3 className="mb-2 text-[13px] font-semibold">ID document</h3>
          <DocumentPreview id={app.id} wallet={me} />
        </div>

        {own && <p className="callout callout-warn">This is your own application. Another verifier must review it.</p>}

        {app.status === "submitted" && !own && (
          <div className="space-y-3 border-t border-line-soft pt-4">
            <label htmlFor="kyc-note" className="label">
              Note to the provider (required to reject)
            </label>
            <textarea id="kyc-note" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className="input" />
            <div className="flex flex-wrap gap-2">
              <button onClick={approve} disabled={working} className="btn btn-primary">
                <Icon name="check" size={16} />
                Approve and verify on chain
              </button>
              <button onClick={reject} disabled={working} className="btn btn-danger">
                Reject
              </button>
            </div>
            <p className="text-xs text-muted">
              Approving records the wallet in ProviderVerify for one year. MetaMask asks you to confirm the transaction.
            </p>
          </div>
        )}

        {app.status === "approved" && (
          <div className="flex flex-wrap gap-2 border-t border-line-soft pt-4">
            {(!app.chain_tx || state === "suspended" || state === "expired" || state === "none") && state !== "revoked" && (
              <button onClick={record} disabled={working} className="btn btn-primary">
                {state === "suspended" ? "Reinstate on chain" : state === "expired" ? "Renew on chain" : "Record on chain"}
              </button>
            )}
            {state === "verified" && (
              <button onClick={() => chainOnly("Suspend provider", "suspendProvider", "Provider suspended.")} disabled={working} className="btn btn-secondary">
                Suspend
              </button>
            )}
            {isAdmin && state !== "none" && state !== "revoked" && (
              <button onClick={() => chainOnly("Revoke provider", "revokeProvider", "Provider revoked permanently.")} disabled={working} className="btn btn-danger">
                Revoke permanently
              </button>
            )}
          </div>
        )}

        {error && (
          <p role="alert" className="msg-error">
            {error}
          </p>
        )}
        {done && (
          <p role="status" className="msg-ok">
            {done}
          </p>
        )}
        <TxStatus tx={tx} onDismiss={reset} />
      </div>
    </div>
  );
}

export default function KycReview({ me }: { me: string }) {
  const [filter, setFilter] = useState<KycStatus | "all">("submitted");
  const [apps, setApps] = useState<KycApplication[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const latest = useRef(0);
  const current = useRef(filter);

  const load = useCallback(async () => {
    const request = ++latest.current;
    const shown = current.current;
    setLoading(true);
    try {
      const { applications } = await callSession<{ applications: KycApplication[] }>(
        "kyc_list",
        shown === "all" ? {} : { status: shown },
        me
      );
      if (request !== latest.current) return;
      setApps(applications);
      setError("");
    } catch (e) {
      if (request === latest.current) setError(e instanceof Error ? e.message : "Could not load applications.");
    } finally {
      if (request === latest.current) setLoading(false);
    }
  }, [me]);

  useEffect(() => {
    current.current = filter;
    const timer = setTimeout(load, 0);
    return () => clearTimeout(timer);
  }, [filter, load]);

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="panel min-w-0">
        <div role="tablist" aria-label="Applications" className="tabs">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              role="tab"
              aria-selected={filter === f.id}
              onClick={() => {
                setFilter(f.id);
                setSelected(null);
              }}
              className="tab"
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="panel-body">
          <div className="mb-3 flex items-center justify-between gap-3">
            <p className="text-[13px] text-muted">Identity checks submitted by providers.</p>
            <button onClick={load} disabled={loading} className="btn btn-sm btn-secondary">
              {loading ? "Loading…" : "Refresh"}
            </button>
          </div>
          {error && (
            <p role="alert" className="msg-error">
              {error}
            </p>
          )}
          {apps && apps.length === 0 && (
            <div className="empty">
              <span className="empty-icon">
                <Icon name="inbox" />
              </span>
              <p className="font-medium text-ink">Nothing here</p>
              <p>{filter === "submitted" ? "No applications are waiting for review." : "No applications match this filter."}</p>
            </div>
          )}
          <ul className="divide-y divide-line-soft border-t border-line-soft">
            {(apps ?? []).map((a) => (
              <li key={a.id}>
                <button
                  onClick={() => setSelected(a.id)}
                  aria-current={selected === a.id}
                  className={`flex w-full items-center gap-3 px-2 py-3 text-left hover:bg-canvas ${selected === a.id ? "bg-accent-soft" : ""}`}
                >
                  <Blockie address={a.wallet as Address} size={24} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-medium">{a.legal_name}</span>
                    <span className="block text-xs text-muted">
                      <span className="mono">{shortAddr(a.wallet)}</span>, {a.country}, {fmtDay(a.created_at)}
                    </span>
                  </span>
                  <span className="flex flex-col items-end gap-1">
                    <span className={`pill ${KYC_STATUS_PILL[a.status]}`}>{KYC_STATUS_LABEL[a.status]}</span>
                    {a.provider && a.provider.state !== "none" && (
                      <span className={`pill ${PROVIDER_PILL[a.provider.state]}`}>{PROVIDER_LABEL[a.provider.state]}</span>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="min-w-0">
        {selected ? (
          <Detail key={selected} id={selected} me={me} onChanged={load} />
        ) : (
          <div className="panel">
            <div className="empty">
              <span className="empty-icon">
                <Icon name="idcard" />
              </span>
              <p className="font-medium text-ink">Select an application</p>
              <p>Its details, the ID document and the review actions appear here.</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
