"use client";

import { useEffect, useState } from "react";
import { keccak256, stringToHex, type Address, type Hash } from "viem";
import { callSession } from "./jobBoard";
import type { ProviderRecord } from "./useProviderRecord";

export type KycStatus = "submitted" | "approved" | "rejected";
export type IdType = "passport" | "national_id" | "driving_licence";

export type KycApplication = {
  id: string;
  wallet: Address;
  legal_name: string;
  country: string;
  id_type: IdType;
  status: KycStatus;
  review_note: string | null;
  reviewed_at: string | null;
  reviewer_wallet: Address | null;
  credential_id: string | null;
  chain_tx: Hash | null;
  chain_recorded_at: string | null;
  created_at: string;
  email?: string;
  date_of_birth?: string;
  id_number?: string;
  document_type?: string;
  provider?: ProviderRecord | null;
};

export type KycSubmission = {
  legalName: string;
  email: string;
  country: string;
  dateOfBirth: string;
  idType: IdType;
  idNumber: string;
  consent: boolean;
  document: { type: string; data: string };
};

export const ID_TYPE_LABEL: Record<IdType, string> = {
  passport: "Passport",
  national_id: "National ID card",
  driving_licence: "Driving licence",
};

export const KYC_STATUS_LABEL: Record<KycStatus, string> = {
  submitted: "Waiting for review",
  approved: "Approved",
  rejected: "Rejected",
};

export const KYC_STATUS_PILL: Record<KycStatus, string> = {
  submitted: "pill-info",
  approved: "pill-ok",
  rejected: "pill-bad",
};

export const DOCUMENT_TYPES = ["application/pdf", "image/jpeg", "image/png"];
export const MAX_DOCUMENT_BYTES = 3 * 1024 * 1024;
export const VERIFICATION_DAYS = 365;

export function credentialHash(credentialId: string): Hash {
  return keccak256(stringToHex(`serviceportal-kyc-credential:${credentialId}`));
}

export function verificationExpiry(days = VERIFICATION_DAYS): bigint {
  return BigInt(Math.floor(Date.now() / 1000) + days * 24 * 60 * 60);
}

export function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result);
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(new Error("The file could not be read."));
    reader.readAsDataURL(file);
  });
}

export function useKycDocument(id: string | null, wallet?: string) {
  const [doc, setDoc] = useState<{ id: string; url: string; type: string } | null>(null);
  const [error, setError] = useState<{ id: string; text: string } | null>(null);

  useEffect(() => {
    if (!id) return;
    let url = "";
    let cancelled = false;
    callSession<{ type: string; data: string }>("kyc_document", { id }, wallet)
      .then(({ type, data }) => {
        if (cancelled) return;
        const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
        url = URL.createObjectURL(new Blob([bytes], { type }));
        setDoc({ id, url, type });
      })
      .catch((e) => !cancelled && setError({ id, text: e instanceof Error ? e.message : "The document could not be loaded." }));
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, wallet]);

  return {
    doc: doc && doc.id === id ? doc : null,
    error: error && error.id === id ? error.text : "",
  };
}

export function fmtDay(iso: string | null | undefined) {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}
