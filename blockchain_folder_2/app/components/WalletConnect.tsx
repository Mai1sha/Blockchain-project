"use client";

import { useEffect, useState } from "react";
import { formatEther } from "viem";
import { CHAIN_NAME } from "../escrowConfig";
import { publicClient } from "../lib/chain";
import { switchToDidlab, useWallet } from "../lib/useWallet";
import AccountMenu from "./auth/AccountMenu";

function formatBalance(wei: bigint) {
  const value = Number(formatEther(wei));
  return value >= 1000 ? value.toLocaleString(undefined, { maximumFractionDigits: 0 }) : value.toFixed(value < 1 ? 4 : 2);
}

export default function WalletConnect() {
  const wallet = useWallet();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [balance, setBalance] = useState<{ account: string; wei: bigint } | null>(null);

  useEffect(() => {
    if (!wallet.account || !wallet.onDidlab) return;
    const account = wallet.account;
    let cancelled = false;
    const read = () =>
      publicClient
        .getBalance({ address: account })
        .then((wei) => !cancelled && setBalance({ account, wei }))
        .catch(() => undefined);
    read();
    const timer = setInterval(read, 15000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [wallet.account, wallet.onDidlab]);

  async function run(task: () => Promise<unknown>, failure: string) {
    setError("");
    setWorking(true);
    try {
      await task();
    } catch {
      setError(failure);
    } finally {
      setWorking(false);
    }
  }

  const onSwitchNetwork = () =>
    run(switchToDidlab, `Network switch was rejected. Select ${CHAIN_NAME} in MetaMask.`);

  const message = error || wallet.error;
  const shownBalance =
    balance && wallet.account && balance.account.toLowerCase() === wallet.account.toLowerCase() ? balance.wei : null;

  return (
    <div className="relative flex items-center gap-2">
      {wallet.account &&
        (wallet.onDidlab ? (
          <span className="pill pill-ok hidden 2xl:inline-flex">{CHAIN_NAME}</span>
        ) : (
          <button onClick={onSwitchNetwork} disabled={working} className="btn btn-sm btn-danger">
            Wrong network
          </button>
        ))}

      {!wallet.ready && <span className="text-[13px] text-on-navy-muted">Checking wallet…</span>}

      {wallet.ready && (
        <AccountMenu account={wallet.account} balance={shownBalance !== null ? formatBalance(shownBalance) : undefined} />
      )}

      {message && (
        <p role="alert" className="callout callout-error absolute top-full right-0 z-30 mt-2 w-72">
          {message}
        </p>
      )}
    </div>
  );
}
