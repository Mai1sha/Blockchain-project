"use client";

import { useEffect, useState } from "react";
import { formatEther, type Log } from "viem";
import { ESCROW_ADDRESS } from "../escrowConfig";
import { publicClient, shortHex } from "../lib/chain";
import { openEngagement } from "../lib/useView";
import Blockie from "./ui/Blockie";
import { decodeEscrowLog, describeEvent, escrowAbi } from "../lib/escrow";

const STATUS_NAMES = [
  "None",
  "Requested",
  "Accepted",
  "Delivered",
  "Completed",
  "Settled",
  "Cancelled",
  "Refunded",
];

type Engagement = {
  client: string;
  provider: string;
  status: number;
  amount: bigint;
  specHash: string;
  createdAt: number;
  acceptBy: number;
  deliveryPeriod: number;
  reviewPeriod: number;
};

export default function EngagementStatus() {
  const [engagementId, setEngagementId] = useState<bigint | null>(null);
  const [engagement, setEngagement] = useState<Engagement | null>(null);
  const [error, setError] = useState("");
  const [events, setEvents] = useState<string[]>([]);

  async function loadState() {
    try {
      const lastId = (await publicClient.readContract({
        address: ESCROW_ADDRESS,
        abi: escrowAbi,
        functionName: "lastEngagementId",
      })) as bigint;

      setEngagementId(lastId);

      if (lastId === BigInt(0)) {
        setEngagement(null);
        setError("");
        return;
      }

      const result = (await publicClient.readContract({
        address: ESCROW_ADDRESS,
        abi: escrowAbi,
        functionName: "getEngagement",
        args: [lastId],
      })) as Engagement;

      setEngagement(result);
      setError("");
    } catch (err) {
      console.error(err);
      setError("Could not read the escrow contract. The DIDLab RPC may be unreachable.");
    }
  }

  useEffect(() => {
    Promise.resolve().then(loadState);

    const unwatch = publicClient.watchContractEvent({
      address: ESCROW_ADDRESS,
      abi: escrowAbi,
      onLogs: (logs) => {
        if (logs.length === 0) return;

        const lines = logs.map((log) => {
          const decoded = decodeEscrowLog(log as unknown as Log);
          if (!decoded) return `Escrow event in block ${log.blockNumber}`;
          return `#${decoded.engagementId}: ${describeEvent(decoded, formatEther)} (block ${log.blockNumber})`;
        });

        setEvents((prev) => [...lines, ...prev].slice(0, 10));
        loadState();
      },
      onError: (err) => {
        console.error("Event listener error:", err);
      },
    });

    return () => {
      unwatch();
    };
  }, []);

  return (
    <div className="panel">
      <div className="panel-head">
        <h2 className="panel-title">Escrow activity</h2>
        <p className="panel-sub">Latest engagement and new contract events, read live from the chain.</p>
      </div>
      <div className="panel-body">
        {error && (
          <p role="alert" className="msg-error">
            {error}
          </p>
        )}
        {engagementId === null && !error && <p className="text-[13px] text-muted">Reading the contract…</p>}
        {engagementId === BigInt(0) && <p className="text-[13px] text-muted">No engagements yet.</p>}

        {engagement && engagementId !== null && (
          <dl className="space-y-2 text-[13px]">
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted">Latest engagement</dt>
              <dd>
                <button onClick={() => openEngagement(engagementId)} className="btn-link">
                  #{engagementId.toString()}
                </button>
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted">Status</dt>
              <dd>{STATUS_NAMES[engagement.status] ?? engagement.status}</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted">Escrowed</dt>
              <dd>{formatEther(engagement.amount)} TRUST</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted">Client</dt>
              <dd className="mono flex items-center gap-1.5" title={engagement.client}>
                <Blockie address={engagement.client} size={14} />
                {shortHex(engagement.client, 4)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted">Provider</dt>
              <dd className="mono flex items-center gap-1.5" title={engagement.provider}>
                <Blockie address={engagement.provider} size={14} />
                {shortHex(engagement.provider, 4)}
              </dd>
            </div>
          </dl>
        )}

        <h3 className="mt-5 mb-2 text-[13px] font-medium">New events</h3>
        {events.length === 0 ? (
          <p className="text-xs text-muted">Listening for escrow events. New ones appear here as they are mined.</p>
        ) : (
          <ul className="space-y-1.5 text-xs">
            {events.map((line, i) => (
              <li key={i} className="border-l-2 border-line pl-2">
                {line}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
