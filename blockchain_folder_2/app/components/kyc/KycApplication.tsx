"use client";

import { useCallback, useEffect, useState } from "react";
import { txUrl } from "../../lib/chain";
import { callSession } from "../../lib/jobBoard";
import {
  DOCUMENT_TYPES,
  ID_TYPE_LABEL,
  KYC_STATUS_LABEL,
  KYC_STATUS_PILL,
  MAX_DOCUMENT_BYTES,
  fmtDay,
  readFileAsBase64,
  type IdType,
  type KycApplication as Application,
} from "../../lib/kyc";
import { PROVIDER_CHANGED, PROVIDER_LABEL, PROVIDER_PILL, formatDate, type ProviderRecord } from "../../lib/useProviderRecord";
import { goTo } from "../../lib/useView";
import Icon from "../ui/Icon";
import DocumentPreview from "./DocumentPreview";

type Mine = { application: Application | null; provider: ProviderRecord | null };

const RENEW_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

function canApply(mine: Mine): boolean {
  const { application, provider } = mine;
  if (provider?.state === "revoked") return false;
  if (application?.status === "submitted") return false;
  if (provider?.state === "verified" && provider.expiresAt * 1000 - Date.now() > RENEW_WINDOW_MS) return false;
  if (application?.status === "approved" && !application.chain_tx && provider?.state !== "verified") return false;
  return true;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[150px_minmax(0,1fr)] gap-3 py-2 text-[13px]">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function StatusCard({ mine, me }: { mine: Mine; me: string }) {
  const { application: app, provider } = mine;
  const [showDoc, setShowDoc] = useState(false);
  const state = provider?.state ?? "none";

  let headline = "You have not completed an identity check yet.";
  let tone = "callout-info";
  if (state === "verified") {
    headline = `You are a verified provider until ${formatDate(provider!.expiresAt)}. You can bid on open jobs.`;
    tone = "callout-ok";
  } else if (state === "revoked") {
    headline = "Your verification was revoked by the platform administrator. This wallet cannot be verified again.";
    tone = "callout-error";
  } else if (state === "suspended") {
    headline = "Your verification is suspended. Bids from this wallet are refused until the verifier reinstates it.";
    tone = "callout-warn";
  } else if (app?.status === "submitted") {
    headline = "Your application is waiting for the verifier. You will be able to bid once it is approved and recorded on chain.";
  } else if (app?.status === "approved") {
    headline = "Your application was approved. The verifier still needs to record it on chain.";
  } else if (app?.status === "rejected") {
    headline = "Your last application was rejected. Read the reason below and apply again.";
    tone = "callout-warn";
  } else if (state === "expired") {
    headline = "Your verification has expired. Apply again to keep bidding.";
    tone = "callout-warn";
  }

  return (
    <div className="panel">
      <div className="panel-head flex items-start justify-between gap-3">
        <div>
          <h2 className="panel-title">Verification status</h2>
          <p className="panel-sub">Read from the ProviderVerify contract and your latest application.</p>
        </div>
        <span className={`pill ${PROVIDER_PILL[state]}`}>{PROVIDER_LABEL[state]}</span>
      </div>
      <div className="panel-body">
        <p className={`callout ${tone}`}>{headline}</p>
        {state === "verified" && (
          <button onClick={() => goTo("jobs")} className="btn btn-sm btn-primary mt-3">
            Browse open jobs
          </button>
        )}

        {app && (
          <dl className="mt-4 divide-y divide-line-soft border-t border-line-soft">
            <Row label="Application">
              <span className={`pill ${KYC_STATUS_PILL[app.status]}`}>{KYC_STATUS_LABEL[app.status]}</span>
            </Row>
            <Row label="Submitted">{fmtDay(app.created_at)}</Row>
            <Row label="Name">{app.legal_name}</Row>
            <Row label="Document">
              {ID_TYPE_LABEL[app.id_type]}, {app.country}
            </Row>
            {app.reviewed_at && <Row label="Reviewed">{fmtDay(app.reviewed_at)}</Row>}
            {app.review_note && <Row label="Verifier note">{app.review_note}</Row>}
            {app.chain_tx && (
              <Row label="On chain">
                <a href={txUrl(app.chain_tx)} target="_blank" rel="noopener noreferrer" className="mono text-accent hover:underline">
                  {app.chain_tx.slice(0, 18)}…
                </a>
              </Row>
            )}
            {provider && provider.verifiedAt > 0 && <Row label="Verified since">{formatDate(provider.verifiedAt)}</Row>}
          </dl>
        )}

        {app && (
          <div className="mt-3">
            <button onClick={() => setShowDoc((v) => !v)} className="btn btn-sm btn-secondary">
              <Icon name="eye" size={14} />
              {showDoc ? "Hide my document" : "View my document"}
            </button>
            {showDoc && (
              <div className="mt-3">
                <DocumentPreview id={app.id} wallet={me} />
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function KycForm({ me, previous, onSubmitted }: { me: string; previous: Application | null; onSubmitted: () => void }) {
  const [form, setForm] = useState({
    legalName: previous?.legal_name ?? "",
    email: previous?.email ?? "",
    country: previous?.country ?? "",
    dateOfBirth: previous?.date_of_birth ?? "",
    idType: (previous?.id_type ?? "passport") as IdType,
    idNumber: previous?.id_number ?? "",
  });
  const [file, setFile] = useState<File | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  function pickFile(e: React.ChangeEvent<HTMLInputElement>) {
    setError("");
    const chosen = e.target.files?.[0] ?? null;
    if (chosen && !DOCUMENT_TYPES.includes(chosen.type)) {
      setFile(null);
      return setError("The document must be a PDF, JPG or PNG file.");
    }
    if (chosen && chosen.size > MAX_DOCUMENT_BYTES) {
      setFile(null);
      return setError("The document must be 3 MB or smaller.");
    }
    setFile(chosen);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (!file) return setError("Attach a photo or scan of your ID document.");
    if (!consent) return setError("Tick the box to agree to the identity check.");
    setBusy(true);
    try {
      const data = await readFileAsBase64(file);
      await callSession("kyc_submit", { ...form, consent, document: { type: file.type, data } }, me);
      onSubmitted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The application could not be sent.");
    } finally {
      setBusy(false);
    }
  }

  const [maxDob] = useState(() => new Date(Date.now() - 18 * 365.25 * 24 * 3600 * 1000).toISOString().slice(0, 10));

  return (
    <form onSubmit={submit} className="panel" noValidate>
      <div className="panel-head">
        <h2 className="panel-title">Identity check</h2>
        <p className="panel-sub">Use the details exactly as they appear on your ID document.</p>
      </div>
      <div className="panel-body space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label htmlFor="kyc-name" className="label">
              Full legal name
            </label>
            <input id="kyc-name" className="input" autoComplete="name" value={form.legalName} onChange={set("legalName")} required maxLength={120} />
          </div>
          <div>
            <label htmlFor="kyc-email" className="label">
              Email
            </label>
            <input id="kyc-email" type="email" className="input" autoComplete="email" value={form.email} onChange={set("email")} required />
          </div>
          <div>
            <label htmlFor="kyc-dob" className="label">
              Date of birth
            </label>
            <input id="kyc-dob" type="date" className="input" max={maxDob} value={form.dateOfBirth} onChange={set("dateOfBirth")} required />
          </div>
          <div>
            <label htmlFor="kyc-country" className="label">
              Country that issued the document
            </label>
            <input id="kyc-country" className="input" autoComplete="country-name" value={form.country} onChange={set("country")} required maxLength={60} />
          </div>
          <div>
            <label htmlFor="kyc-type" className="label">
              Document type
            </label>
            <select id="kyc-type" className="input" value={form.idType} onChange={set("idType")}>
              {(Object.keys(ID_TYPE_LABEL) as IdType[]).map((t) => (
                <option key={t} value={t}>
                  {ID_TYPE_LABEL[t]}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="kyc-number" className="label">
              Document number
            </label>
            <input id="kyc-number" className="input mono" value={form.idNumber} onChange={set("idNumber")} required maxLength={40} />
          </div>
        </div>

        <div>
          <span className="label">Photo or scan of the document</span>
          <label
            htmlFor="kyc-file"
            className="flex cursor-pointer items-center gap-3 rounded-md border border-dashed border-line bg-canvas p-4 hover:border-accent"
          >
            <Icon name="upload" className="text-muted" />
            <span className="min-w-0 text-[13px]">
              {file ? (
                <>
                  <span className="block truncate font-medium">{file.name}</span>
                  <span className="text-muted">{(file.size / 1024).toFixed(0)} KB. Click to choose another file.</span>
                </>
              ) : (
                <>
                  <span className="block font-medium">Choose a file</span>
                  <span className="text-muted">PDF, JPG or PNG, up to 3 MB</span>
                </>
              )}
            </span>
          </label>
          <input id="kyc-file" type="file" accept="application/pdf,image/jpeg,image/png" onChange={pickFile} className="sr-only" />
        </div>

        <label className="flex items-start gap-2.5 text-[13px]">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 size-4 accent-[var(--color-accent)]" />
          <span>
            I agree that ServicePortal stores these details and the document privately so the verifier can check my
            identity. Only a hash of the approval is written on chain.
          </span>
        </label>

        {error && (
          <p role="alert" className="msg-error">
            {error}
          </p>
        )}

        <button type="submit" disabled={busy} className="btn btn-primary">
          {busy ? "Sending…" : "Submit for review"}
        </button>
      </div>
    </form>
  );
}

export default function KycApplication({ me }: { me: string }) {
  const [mine, setMine] = useState<Mine | null>(null);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);

  const load = useCallback(async () => {
    try {
      setMine(await callSession<Mine>("kyc_mine", {}, me));
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load your verification status.");
    }
  }, [me]);

  useEffect(() => {
    const timer = setTimeout(load, 0);
    window.addEventListener(PROVIDER_CHANGED, load);
    return () => {
      clearTimeout(timer);
      window.removeEventListener(PROVIDER_CHANGED, load);
    };
  }, [load]);

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 space-y-5">
        {error && (
          <p role="alert" className="callout callout-error">
            {error}
          </p>
        )}
        {!mine && !error && <div className="panel panel-body text-[13px] text-muted">Loading your verification status…</div>}
        {sent && <p className="callout callout-ok">Application sent. The verifier will review it.</p>}
        {mine && <StatusCard mine={mine} me={me} />}
        {mine && canApply(mine) && (
          <KycForm
            me={me}
            previous={mine.application}
            onSubmitted={() => {
              setSent(true);
              load();
            }}
          />
        )}
      </div>

      <aside className="space-y-5">
        <div className="panel">
          <div className="panel-head">
            <h2 className="panel-title">How verification works</h2>
          </div>
          <ol className="panel-body list-decimal space-y-2 pl-9 text-[13px]">
            <li>You submit your details and a copy of your ID.</li>
            <li>The verifier checks them against the document.</li>
            <li>If approved, the verifier records your wallet in ProviderVerify for one year.</li>
            <li>Your wallet can then bid on jobs and accept engagements.</li>
          </ol>
        </div>
        <div className="panel">
          <div className="panel-head">
            <h2 className="panel-title">Your data</h2>
          </div>
          <div className="panel-body space-y-2 text-[13px] text-muted">
            <p>Your details and document are stored privately and are visible only to you and the verifier.</p>
            <p>The chain holds your wallet address, the verification dates and a hash of the approval. No personal data is written on chain.</p>
          </div>
        </div>
      </aside>
    </div>
  );
}
