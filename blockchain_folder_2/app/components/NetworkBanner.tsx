"use client";

import { useState } from "react";
import { CHAIN_NAME, NETWORK_LABEL } from "../escrowConfig";
import { switchToDidlab, useWallet } from "../lib/useWallet";

export default function NetworkBanner() {
  const wallet = useWallet();
  const [working, setWorking] = useState(false);

  async function onSwitch() {
    setWorking(true);
    try {
      await switchToDidlab();
    } catch {
    } finally {
      setWorking(false);
    }
  }

  if (wallet.ready && !wallet.hasWallet) {
    return (
      <div role="alert" className="border-b border-warn/25 bg-warn-soft px-4 py-2 text-center text-[13px]">
        No wallet detected. You can browse jobs and on-chain data; to post, bid or sign, install{" "}
        <a href="https://metamask.io/download/" target="_blank" rel="noopener noreferrer" className="font-medium underline">
          MetaMask
        </a>{" "}
        and reload.
      </div>
    );
  }

  if (wallet.hasWallet && wallet.chainId !== null && !wallet.onDidlab) {
    return (
      <div role="alert" className="flex flex-wrap items-center justify-center gap-3 border-b border-neg/25 bg-neg-soft px-4 py-2 text-[13px]">
        <span>
          MetaMask is on chain {wallet.chainId}. ServicePortal runs on {NETWORK_LABEL}, so transactions are disabled.
        </span>
        <button onClick={onSwitch} disabled={working} className="btn btn-sm btn-danger">
          Switch to {CHAIN_NAME}
        </button>
      </div>
    );
  }

  return null;
}
