import { RequestError } from "./logic.ts";

export const ID_TYPES = ["passport", "national_id", "driving_licence"] as const;
export type IdType = (typeof ID_TYPES)[number];

export const DOCUMENT_TYPES: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
};

export const KYC_LIMITS = {
  maxDocumentBytes: 3 * 1024 * 1024,
  minAge: 18,
  verificationDays: 365,
  noteMax: 500,
} as const;

export type KycInput = {
  legalName: string;
  email: string;
  country: string;
  dateOfBirth: string;
  idType: IdType;
  idNumber: string;
  document: { type: string; extension: string; bytes: Uint8Array };
};

function text(value: unknown, field: string, min: number, max: number): string {
  if (typeof value !== "string") throw new RequestError(`${field} is required.`);
  const t = value.trim().replace(/\s+/g, " ");
  if (t.length < min) throw new RequestError(`${field} must be at least ${min} characters.`);
  if (t.length > max) throw new RequestError(`${field} must be at most ${max} characters.`);
  return t;
}

export function decodeBase64(data: string): Uint8Array {
  const clean = data.replace(/^data:[^;]+;base64,/, "");
  if (!/^[A-Za-z0-9+/]+=*$/.test(clean)) throw new RequestError("The document could not be read.");
  const binary = atob(clean);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

export function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function ageOn(dateOfBirth: string, nowMs: number): number {
  const dob = new Date(`${dateOfBirth}T00:00:00Z`);
  const now = new Date(nowMs);
  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  const beforeBirthday =
    now.getUTCMonth() < dob.getUTCMonth() ||
    (now.getUTCMonth() === dob.getUTCMonth() && now.getUTCDate() < dob.getUTCDate());
  if (beforeBirthday) age--;
  return age;
}

export function validateKyc(payload: Record<string, unknown>, nowMs: number): KycInput {
  const legalName = text(payload.legalName, "Full legal name", 2, 120);
  const email = text(payload.email, "Email", 5, 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new RequestError("Email is not valid.");
  const country = text(payload.country, "Country", 2, 60);

  if (typeof payload.dateOfBirth !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(payload.dateOfBirth)) {
    throw new RequestError("Date of birth is required.");
  }
  if (Number.isNaN(Date.parse(`${payload.dateOfBirth}T00:00:00Z`))) throw new RequestError("Date of birth is not valid.");
  const age = ageOn(payload.dateOfBirth, nowMs);
  if (age < KYC_LIMITS.minAge) throw new RequestError("Providers must be at least 18 years old.");
  if (age > 120) throw new RequestError("Date of birth is not valid.");

  if (!(ID_TYPES as readonly unknown[]).includes(payload.idType)) throw new RequestError("Choose an ID document type.");
  const idNumber = text(payload.idNumber, "ID number", 4, 40).toUpperCase();
  if (!/^[A-Z0-9 -]+$/.test(idNumber)) throw new RequestError("ID number may contain only letters, digits, spaces and dashes.");

  if (payload.consent !== true) throw new RequestError("You must agree to the identity check.");

  const doc = payload.document as { type?: unknown; data?: unknown } | undefined;
  if (!doc || typeof doc.type !== "string" || typeof doc.data !== "string") {
    throw new RequestError("Attach a photo or scan of your ID document.");
  }
  const extension = DOCUMENT_TYPES[doc.type];
  if (!extension) throw new RequestError("The document must be a PDF, JPG or PNG file.");
  const bytes = decodeBase64(doc.data);
  if (bytes.length === 0) throw new RequestError("The document is empty.");
  if (bytes.length > KYC_LIMITS.maxDocumentBytes) throw new RequestError("The document must be 3 MB or smaller.");

  return {
    legalName,
    email,
    country,
    dateOfBirth: payload.dateOfBirth,
    idType: payload.idType as IdType,
    idNumber,
    document: { type: doc.type, extension, bytes },
  };
}

export function validateReview(payload: Record<string, unknown>): { decision: "approve" | "reject"; note: string } {
  const decision = payload.decision;
  if (decision !== "approve" && decision !== "reject") throw new RequestError("Decision must be approve or reject.");
  const raw = typeof payload.note === "string" ? payload.note.trim() : "";
  if (raw.length > KYC_LIMITS.noteMax) throw new RequestError("The note must be at most 500 characters.");
  if (decision === "reject" && raw.length < 5) throw new RequestError("Give the provider a reason for the rejection.");
  return { decision, note: raw };
}

export const PROVIDER_STATUS = ["none", "verified", "suspended", "revoked"] as const;

export function providerState(
  record: { status: number; verifiedAt: number; expiresAt: number },
  nowSeconds: number,
): { state: "none" | "verified" | "expired" | "suspended" | "revoked"; verifiedAt: number; expiresAt: number } {
  const base = PROVIDER_STATUS[record.status] ?? "none";
  const state = base === "verified" && record.expiresAt <= nowSeconds ? "expired" : base;
  return { state, verifiedAt: record.verifiedAt, expiresAt: record.expiresAt };
}

export function credentialPreimage(credentialId: string): string {
  return `serviceportal-kyc-credential:${credentialId}`;
}
