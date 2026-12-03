"use client";

import { useState } from "react";
import { CHAIN_NAME } from "../../escrowConfig";
import { isUserRejection } from "../../lib/chain";
import { signIn } from "../../lib/jobBoard";
import { ROLE_LABEL, ROLE_SUMMARY, enterGuest, rolesFor, setRole, type Role, type Session } from "../../lib/session";
import { chooseAccount, connectWallet, switchToDidlab, useWallet } from "../../lib/useWallet";
import Blockie from "../ui/Blockie";
import Icon, { type IconName } from "../ui/Icon";
import Logo from "../ui/Logo";

const ROLE_ICON: Record<Role, IconName> = {
  client: "briefcase",
  provider: "idcard",
  verifier: "shield",
  admin: "shield",
};

export function RoleChoices({ session, current, onChosen }: { session: Session; current?: Role | null; onChosen?: () => void }) {
  return (
    <div className="space-y-2">
      {rolesFor(session).map((role) => (
        <button
          key={role}
          onClick={() => {
            setRole(session.wallet, role);
            onChosen?.();
          }}
          aria-pressed={current === role}
          className={`flex w-full items-start gap-3 rounded-md border p-3 text-left transition-colors ${
            current === role
              ? "border-accent bg-accent-soft"
              : "border-line bg-surface hover:border-accent/50 hover:bg-canvas"
          }`}
        >
          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md bg-navy text-on-navy">
            <Icon name={ROLE_ICON[role]} size={16} />
          </span>
          <span className="min-w-0">
            <span className="flex items-center gap-2 text-[14px] font-semibold">
              {ROLE_LABEL[role]}
              {current === role && <Icon name="check" size={14} className="text-accent" />}
            </span>
            <span className="block text-[13px] text-muted">{ROLE_SUMMARY[role]}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

function short(address: string) {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export default function SignInScreen({ session }: { session: Session | null }) {
  const wallet = useWallet();
  const [busy, setBusy] = useState<"" | "connect" | "network" | "sign" | "account">("");
  const [error, setError] = useState("");

  async function run(kind: typeof busy, task: () => Promise<unknown>) {
    setError("");
    setBusy(kind);
    try {
      await task();
    } catch (e) {
      setError(
        isUserRejection(e)
          ? "The request was rejected in MetaMask."
          : e instanceof Error
            ? e.message
            : "Something went wrong. Try again."
      );
    } finally {
      setBusy("");
    }
  }

  const step = !wallet.hasWallet ? "install" : !wallet.account ? "connect" : !wallet.onDidlab ? "network" : !session ? "sign" : "role";

  return (
    <div className="flex min-h-screen flex-col bg-navy">
      <header className="mx-auto flex h-15 w-full max-w-6xl items-center px-4 sm:px-6">
        <span className="flex items-center gap-2.5 text-[16px] font-semibold tracking-tight text-on-navy">
          <Logo />
          ServicePortal
        </span>
      </header>

      <main className="mx-auto grid w-full max-w-6xl flex-1 items-center gap-10 px-4 py-10 sm:px-6 lg:grid-cols-[minmax(0,1fr)_440px]">
        <div className="max-w-xl text-on-navy">
          <h1 className="text-[28px] font-semibold tracking-tight sm:text-[34px]">Sign in with your wallet</h1>
          <p className="mt-3 text-[15px] leading-relaxed text-on-navy-muted">
            Your MetaMask account is your login. Signing proves you control the wallet. It is free, sends no
            transaction and keeps you signed in for 8 hours.
          </p>
          <ul className="mt-8 space-y-4 text-[14px]">
            {(["client", "provider", "verifier", "admin"] as Role[]).map((role) => (
              <li key={role} className="flex gap-3">
                <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md border border-navy-line bg-navy-2">
                  <Icon name={ROLE_ICON[role]} size={16} />
                </span>
                <span>
                  <span className="block font-medium">{ROLE_LABEL[role]}</span>
                  <span className="block text-on-navy-muted">{ROLE_SUMMARY[role]}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-8 text-[13px] text-on-navy-muted">
            One wallet can act as both client and provider. Switch at any time from the account menu. The verifier
            role is granted on chain and only appears for wallets that hold it.
          </p>
        </div>

        <div className="panel order-first lg:order-none">
          <div className="panel-head">
            <h2 className="panel-title">{step === "role" ? "How do you want to work?" : "Sign in"}</h2>
            <p className="panel-sub">
              {step === "role"
                ? "You can change this later from the account menu."
                : `Connect MetaMask on ${CHAIN_NAME}, then sign a message.`}
            </p>
          </div>

          <div className="panel-body space-y-4">
            {step === "install" && (
              <>
                <p className="text-[14px]">MetaMask was not found in this browser.</p>
                <a href="https://metamask.io/download/" target="_blank" rel="noopener noreferrer" className="btn btn-primary w-full">
                  Install MetaMask
                </a>
              </>
            )}

            {step === "connect" && (
              <button onClick={() => run("connect", connectWallet)} disabled={!!busy} className="btn btn-primary w-full">
                {busy === "connect" ? "Waiting for MetaMask…" : "Connect MetaMask"}
              </button>
            )}

            {wallet.account && step !== "role" && (
              <div className="flex items-center gap-3 rounded-md border border-line-soft bg-canvas p-3">
                <Blockie address={wallet.account} size={28} />
                <div className="min-w-0 flex-1">
                  <p className="text-xs text-muted">Connected account</p>
                  <p className="mono truncate text-[13px]" title={wallet.account}>
                    {short(wallet.account)}
                  </p>
                </div>
                <button onClick={() => run("account", chooseAccount)} disabled={!!busy} className="btn btn-sm btn-secondary">
                  Change
                </button>
              </div>
            )}

            {step === "network" && (
              <>
                <p className="callout callout-warn">MetaMask is on another network. Sign-in is bound to {CHAIN_NAME}.</p>
                <button onClick={() => run("network", switchToDidlab)} disabled={!!busy} className="btn btn-primary w-full">
                  {busy === "network" ? "Waiting for MetaMask…" : `Switch to ${CHAIN_NAME}`}
                </button>
              </>
            )}

            {step === "sign" && (
              <button onClick={() => run("sign", signIn)} disabled={!!busy} className="btn btn-primary w-full">
                {busy === "sign" ? "Check MetaMask to sign…" : "Sign in with MetaMask"}
              </button>
            )}

            {step === "role" && session && <RoleChoices session={session} />}

            {error && (
              <p role="alert" className="msg-error">
                {error}
              </p>
            )}

            {step !== "role" && (
              <div className="border-t border-line-soft pt-4 text-center">
                <button onClick={enterGuest} className="btn-link text-[13px]">
                  Browse as a guest (read only)
                </button>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
