"use client";

import { useCallback, useEffect, useState } from "react";
import { formatEther } from "viem";
import { ESCROW_ADDRESS } from "../escrowConfig";
import { publicClient } from "../lib/chain";
import { readLastId } from "../lib/escrow";
import { callPublic, JOBS_CHANGED, type Job } from "../lib/jobBoard";
import Icon, { type IconName } from "./ui/Icon";

type Stats = { openJobs?: number; engagements?: bigint; escrowed?: bigint; block?: bigint };

function formatTrust(wei: bigint) {
  const value = Number(formatEther(wei));
  return value.toLocaleString(undefined, { maximumFractionDigits: value < 10 ? 3 : 1 });
}

function Tile({ icon, label, value }: { icon: IconName; label: string; value: string }) {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-navy-line bg-navy-2 px-4 py-3">
      <span className="flex size-9 items-center justify-center rounded-md bg-white/5 text-on-navy-muted">
        <Icon name={icon} />
      </span>
      <div className="min-w-0">
        <p className="text-xs text-on-navy-muted">{label}</p>
        <p className="truncate text-[17px] font-semibold text-on-navy tabular-nums">{value}</p>
      </div>
    </div>
  );
}

export default function NetworkStats() {
  const [stats, setStats] = useState<Stats>({});

  const readChain = useCallback(async () => {
    const [engagements, escrowed, block] = await Promise.all([
      readLastId().catch(() => undefined),
      publicClient.getBalance({ address: ESCROW_ADDRESS }).catch(() => undefined),
      publicClient.getBlockNumber().catch(() => undefined),
    ]);
    setStats((s) => ({ ...s, engagements, escrowed, block }));
  }, []);

  const readJobs = useCallback(async () => {
    try {
      const { jobs } = await callPublic<{ jobs: Job[] }>("list_jobs");
      setStats((s) => ({ ...s, openJobs: jobs.length }));
    } catch {
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(() => {
      readChain();
      readJobs();
    }, 0);
    const chainTimer = setInterval(readChain, 12000);
    const jobsTimer = setInterval(readJobs, 30000);
    window.addEventListener(JOBS_CHANGED, readJobs);
    return () => {
      clearTimeout(first);
      clearInterval(chainTimer);
      clearInterval(jobsTimer);
      window.removeEventListener(JOBS_CHANGED, readJobs);
    };
  }, [readChain, readJobs]);

  const dash = "–";
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Tile icon="briefcase" label="Open jobs" value={stats.openJobs?.toString() ?? dash} />
      <Tile icon="document" label="Engagements" value={stats.engagements?.toString() ?? dash} />
      <Tile icon="lock" label="Held in escrow" value={stats.escrowed !== undefined ? `${formatTrust(stats.escrowed)} TRUST` : dash} />
      <Tile icon="cube" label="Latest block" value={stats.block !== undefined ? stats.block.toLocaleString() : dash} />
    </div>
  );
}
