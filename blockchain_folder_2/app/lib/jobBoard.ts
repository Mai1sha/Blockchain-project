"use client";

import { formatEther, type Address, type Hash } from "viem";
import { isUserRejection } from "./chain";
import { dropSession, sessionFor, signIn as signInWith, type Session } from "./session";
import { supabase } from "./supabase";
import { getEthereum, walletClient } from "./useWallet";

const FUNCTION = "job-board";
export const DAY_SECONDS = 24 * 60 * 60;

export type JobStatus = "open" | "awarded" | "funded" | "cancelled";
export type BidStatus = "active" | "withdrawn" | "selected" | "not_selected";

export type Job = {
  id: string;
  client_wallet: Address;
  title: string;
  description: string;
  budget_wei: string | null;
  bid_deadline: string;
  review_days: number;
  status: JobStatus;
  selected_bid_id: string | null;
  spec_text: string | null;
  spec_hash: Hash | null;
  engagement_id: string | null;
  funded_tx: Hash | null;
  created_at: string;
  bidding_open: boolean;
  bid_count: number;
  selected_bid: {
    id: string;
    provider_wallet: Address;
    amount_wei: string;
    delivery_days: number;
  } | null;
};

export type Bid = {
  id: string;
  job_id: string;
  provider_wallet: Address;
  amount_wei: string;
  delivery_days: number;
  message: string;
  status: BidStatus;
  created_at: string;
  updated_at: string;
  provider_verified?: boolean | null;
};

export type MyBid = Bid & {
  job: {
    id: string;
    title: string;
    status: JobStatus;
    bid_deadline: string;
    review_days: number;
    engagement_id: string | null;
    selected_bid_id: string | null;
    client_wallet: Address;
  } | null;
};

export type SignedOperation =
  | "post_job"
  | "submit_bid"
  | "withdraw_bid"
  | "select_bid"
  | "cancel_job"
  | "list_bids"
  | "my_bids";

async function describeError(error: unknown): Promise<string> {
  const context = (error as { context?: unknown })?.context;
  if (context instanceof Response) {
    try {
      const body = await context.clone().json();
      if (body && typeof body.error === "string") return body.error;
    } catch {
    }
    return `The job board service returned HTTP ${context.status}.`;
  }
  const name = (error as { name?: string })?.name;
  if (name === "FunctionsFetchError" || name === "FunctionsRelayError") {
    return "Could not reach the job board service. Check your connection and try again.";
  }
  return error instanceof Error ? error.message : "Unknown error.";
}

export class SessionExpiredError extends Error {}

async function invoke<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke<T>(FUNCTION, { body });
  if (error) {
    const message = await describeError(error);
    const status = (error as { context?: Response })?.context?.status;
    if (status === 401 && body.token) throw new SessionExpiredError(message);
    throw new Error(message);
  }
  if (data === null || data === undefined) throw new Error("The job board service returned no data.");
  return data;
}

export function callPublic<T>(action: "list_jobs" | "link_engagement", payload: Record<string, unknown> = {}) {
  return invoke<T>({ action, payload });
}

async function currentAccount(): Promise<Address | null> {
  const ethereum = getEthereum();
  if (!ethereum) return null;
  const accounts = (await ethereum.request({ method: "eth_accounts" })) as string[];
  return (accounts[0] as Address) ?? null;
}

export function signIn(): Promise<Session> {
  return signInWith(invoke);
}

export async function callSession<T>(action: string, payload: Record<string, unknown> = {}, wallet?: string): Promise<T> {
  const account = await currentAccount();
  if (wallet && account?.toLowerCase() !== wallet.toLowerCase()) throw new Error("The MetaMask account changed.");
  const session = sessionFor(account);
  if (!account || !session) throw new Error("Sign in with MetaMask first.");
  try {
    return await invoke<T>({ action, token: session.token, payload });
  } catch (error) {
    if (error instanceof SessionExpiredError) {
      dropSession(account);
      throw new Error("Your session has expired. Sign in again.");
    }
    throw error;
  }
}

export async function callSigned<T>(operation: SignedOperation, payload: Record<string, unknown> = {}): Promise<T> {
  const active = await currentAccount();
  if (active && sessionFor(active)) return callSession<T>(operation, payload);
  let wallet;
  try {
    wallet = walletClient();
  } catch {
    throw new Error("No wallet found. Install MetaMask to continue.");
  }

  let account: Address | undefined;
  try {
    [account] = await wallet.requestAddresses();
  } catch (error) {
    if (isUserRejection(error)) throw new Error("You rejected the wallet connection request.");
    throw error;
  }
  if (!account) throw new Error("Connect MetaMask first.");

  const challenge = await invoke<{ message: string; nonce: string }>({
    action: "challenge",
    operation,
    wallet: account,
    payload,
  });

  let signature: Hash;
  try {
    signature = await wallet.signMessage({ account, message: challenge.message });
  } catch (error) {
    if (isUserRejection(error)) throw new Error("You rejected the signature request. Nothing was changed.");
    throw error;
  }

  return invoke<T>({ action: operation, wallet: account, payload, nonce: challenge.nonce, signature });
}

export function trust(wei: string | bigint | null | undefined): string {
  if (wei === null || wei === undefined) return "—";
  return formatEther(typeof wei === "string" ? BigInt(wei) : wei);
}

export function fmtDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function timeLeft(iso: string, nowMs = Date.now()): string {
  const ms = Date.parse(iso) - nowMs;
  if (Number.isNaN(ms) || ms <= 0) return "closed";
  const hours = ms / 3_600_000;
  if (hours < 1) return `in ${Math.max(1, Math.round(ms / 60_000))} min`;
  if (hours < 48) return `in ${Math.round(hours)} h`;
  return `in ${Math.round(hours / 24)} days`;
}

export function shortAddr(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}

export const JOB_STATUS_LABEL: Record<JobStatus, string> = {
  open: "Open",
  awarded: "Awaiting funding",
  funded: "Funded",
  cancelled: "Cancelled",
};

export const JOB_STATUS_PILL: Record<JobStatus, string> = {
  open: "pill-info",
  awarded: "pill-warn",
  funded: "pill-ok",
  cancelled: "pill-neutral",
};

export const BID_STATUS_PILL: Record<BidStatus, string> = {
  active: "pill-info",
  withdrawn: "pill-neutral",
  selected: "pill-ok",
  not_selected: "pill-neutral",
};

export const BID_STATUS_LABEL: Record<BidStatus, string> = {
  active: "Active",
  withdrawn: "Withdrawn",
  selected: "Selected",
  not_selected: "Not selected",
};

export const JOBS_CHANGED = "jobboard:changed";
export function announceJobsChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(JOBS_CHANGED));
}
