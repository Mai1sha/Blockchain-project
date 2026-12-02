"use client";

import { useEffect, useState } from "react";
import { CHAIN_NAME } from "../escrowConfig";
import { publicClient } from "../lib/chain";

export default function BlockchainStatus() {
  const [block, setBlock] = useState<bigint | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const read = () =>
      Promise.all([publicClient.getChainId(), publicClient.getBlockNumber()])
        .then(([id, number]) => {
          if (cancelled) return;
          setChainId(id);
          setBlock(number);
          setError(false);
        })
        .catch(() => !cancelled && setError(true));
    read();
    const timer = setInterval(read, 12000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  if (error) return <span className="pill pill-bad">{CHAIN_NAME} RPC unreachable</span>;
  if (block === null) return <span className="pill pill-neutral">Connecting to {CHAIN_NAME}…</span>;
  return (
    <span className="pill pill-ok" title={`Chain ID ${chainId}`}>
      Block {block.toLocaleString()}
    </span>
  );
}
