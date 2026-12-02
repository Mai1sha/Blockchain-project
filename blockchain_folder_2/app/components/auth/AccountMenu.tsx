"use client";

import { useEffect, useRef, useState } from "react";
import type { Address } from "viem";
import { goTo } from "../../lib/useView";
import { PROVIDER_LABEL, PROVIDER_PILL, useProviderRecord } from "../../lib/useProviderRecord";
import { ROLE_LABEL, leaveGuest, rolesFor, setRole, signOut, useAuth } from "../../lib/session";
import { chooseAccount } from "../../lib/useWallet";
import Blockie from "../ui/Blockie";
import Icon from "../ui/Icon";

function short(address: string) {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, close]);
  return ref;
}

export default function AccountMenu({ account, balance }: { account: Address | null; balance?: string }) {
  const { session, role, guest } = useAuth(account);
  const provider = useProviderRecord(session && role === "provider" ? account : null);
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const ref = useDismiss(open, () => setOpen(false));

  if (guest || !session || !account) {
    return (
      <div className="flex items-center gap-2">
        <span className="pill pill-neutral hidden sm:inline-flex">Guest, read only</span>
        <button onClick={leaveGuest} className="btn btn-sm btn-primary">
          Sign in
        </button>
      </div>
    );
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(account!);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  async function switchAccount() {
    setError("");
    try {
      await chooseAccount();
      setOpen(false);
    } catch {
      setError("Account switch was cancelled. You can also switch accounts in MetaMask.");
    }
  }

  const expires = new Date(session.expiresAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="btn btn-sm btn-secondary h-10 gap-2.5 pr-2"
        title={account}
      >
        <Blockie address={account} size={22} />
        <span className="flex flex-col items-start leading-tight">
          <span className="text-[11px] text-muted">{role ? `Signed in as ${ROLE_LABEL[role]}` : "Signed in"}</span>
          <span className="mono text-[12px]">{short(account)}</span>
        </span>
        <Icon name="chevron" size={14} className="text-muted" />
      </button>

      {open && (
        <div role="menu" className="absolute top-full right-0 z-30 mt-2 w-80 rounded-lg border border-line bg-surface text-ink shadow-lg">
          <div className="flex items-start gap-3 border-b border-line-soft p-4">
            <Blockie address={account} size={36} />
            <div className="min-w-0 flex-1">
              <p className="text-[14px] font-semibold">{role ? ROLE_LABEL[role] : "No role selected"}</p>
              <button onClick={copy} className="mono block max-w-full truncate text-left text-[12px] text-muted hover:text-accent" title="Copy address">
                {copied ? "Address copied" : account}
              </button>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {session.isVerifier && <span className="pill pill-info">Verifier wallet</span>}
                {session.isAdmin && <span className="pill pill-info">Admin wallet</span>}
                {role === "provider" && provider && (
                  <span className={`pill ${PROVIDER_PILL[provider.state]}`}>{PROVIDER_LABEL[provider.state]}</span>
                )}
                {balance && <span className="pill pill-neutral">{balance} TRUST</span>}
              </div>
            </div>
          </div>

          <div className="border-b border-line-soft p-2">
            <p className="px-2 pt-1 pb-1.5 text-xs text-muted">Act as</p>
            {rolesFor(session).map((r) => (
              <button
                key={r}
                role="menuitemradio"
                aria-checked={role === r}
                onClick={() => {
                  setRole(session.wallet, r);
                  setOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-md px-2 py-2 text-left text-[13px] hover:bg-canvas ${
                  role === r ? "font-semibold text-accent" : ""
                }`}
              >
                {ROLE_LABEL[r]}
                {role === r && <Icon name="check" size={14} />}
              </button>
            ))}
            {role === "provider" && provider && provider.state !== "verified" && (
              <button
                onClick={() => {
                  goTo("verification");
                  setOpen(false);
                }}
                className="mt-1 w-full rounded-md px-2 py-2 text-left text-[13px] text-accent hover:bg-canvas"
              >
                Complete identity check
              </button>
            )}
          </div>

          <div className="p-2">
            <button role="menuitem" onClick={switchAccount} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-[13px] hover:bg-canvas">
              <Icon name="swap" size={16} className="text-muted" />
              Use another MetaMask account
            </button>
            <button
              role="menuitem"
              onClick={() => signOut(account)}
              className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-[13px] text-neg hover:bg-neg-soft"
            >
              <Icon name="logout" size={16} />
              Sign out
            </button>
            <p className="px-2 pt-1 pb-1 text-xs text-muted">Session ends at {expires}.</p>
            {error && <p className="msg-error px-2">{error}</p>}
          </div>
        </div>
      )}
    </div>
  );
}
