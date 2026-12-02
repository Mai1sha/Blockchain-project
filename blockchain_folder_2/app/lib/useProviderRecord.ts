"use client";

import { useCallback, useEffect, useState } from "react";
import type { Abi, Address } from "viem";
import abi from "../../abi.json";
import { REGISTRY_ADDRESS } from "../escrowConfig";
import { publicClient } from "./chain";

export type ProviderState = "none" | "verified" | "expired" | "suspended" | "revoked";

export type ProviderRecord = {
  state: ProviderState;
  verifiedAt: number;
  expiresAt: number;
};

export const PROVIDER_CHANGED = "provider:changed";

const STATUS: ProviderState[] = ["none", "verified", "suspended", "revoked"];

export function announceProviderChanged() {
  window.dispatchEvent(new Event(PROVIDER_CHANGED));
}

export async function readProvider(address: Address): Promise<ProviderRecord> {
  const record = (await publicClient.readContract({
    address: REGISTRY_ADDRESS,
    abi: abi as Abi,
    functionName: "getProvider",
    args: [address],
  })) as { status: number; verifiedAt: number | bigint; expiresAt: number | bigint };
  const expiresAt = Number(record.expiresAt);
  const base = STATUS[Number(record.status)] ?? "none";
  const state = base === "verified" && expiresAt * 1000 <= Date.now() ? "expired" : base;
  return { state, verifiedAt: Number(record.verifiedAt), expiresAt };
}

export function useProviderRecord(address: Address | null) {
  const [result, setResult] = useState<{ address: Address; record: ProviderRecord | null } | null>(null);

  const load = useCallback(() => {
    if (!address) return;
    readProvider(address)
      .then((record) => setResult({ address, record }))
      .catch(() => setResult({ address, record: null }));
  }, [address]);

  useEffect(() => {
    const timer = setTimeout(load, 0);
    window.addEventListener(PROVIDER_CHANGED, load);
    return () => {
      clearTimeout(timer);
      window.removeEventListener(PROVIDER_CHANGED, load);
    };
  }, [load]);

  if (!address || !result || result.address.toLowerCase() !== address.toLowerCase()) return undefined;
  return result.record;
}

export const PROVIDER_LABEL: Record<ProviderState, string> = {
  none: "Not verified",
  verified: "Verified",
  expired: "Verification expired",
  suspended: "Suspended",
  revoked: "Revoked",
};

export const PROVIDER_PILL: Record<ProviderState, string> = {
  none: "pill-neutral",
  verified: "pill-ok",
  expired: "pill-warn",
  suspended: "pill-warn",
  revoked: "pill-bad",
};

export function formatDate(seconds: number) {
  return new Date(seconds * 1000).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}
