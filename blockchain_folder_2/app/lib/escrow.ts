
import { decodeEventLog, type Abi, type Address, type Hash, type Log } from "viem";
import escrowAbiJson from "../../escrowAbi.json";
import { ESCROW_ADDRESS, ESCROW_DEPLOY_BLOCK } from "../escrowConfig";
import { publicClient } from "./chain";

export const escrowAbi = escrowAbiJson as Abi;
export const ESCROW = ESCROW_ADDRESS as Address;
export { ESCROW_DEPLOY_BLOCK };

export const STATUS = [
  "None",
  "Requested",
  "Accepted",
  "Delivered",
  "Completed",
  "Settled",
  "Cancelled",
  "Refunded",
] as const;

export const CANCEL_REASON = [
  "Client cancelled",
  "Provider declined",
  "Delivery overdue",
];

export const Status = {
  Requested: 1,
  Accepted: 2,
  Delivered: 3,
  Completed: 4,
  Settled: 5,
  Cancelled: 6,
  Refunded: 7,
} as const;

export type Engagement = {
  client: Address;
  status: number;
  clientConfirmed: boolean;
  createdAt: number;
  provider: Address;
  acceptBy: number;
  deliveryPeriod: number;
  deliverBy: number;
  reviewBy: number;
  completedAt: number;
  reviewPeriod: number;
  amount: bigint;
  specHash: Hash;
  deliverableHash: Hash;
};

export async function readLastId(): Promise<bigint> {
  return (await publicClient.readContract({
    address: ESCROW,
    abi: escrowAbi,
    functionName: "lastEngagementId",
  })) as bigint;
}

export async function readEngagement(
  id: bigint
): Promise<Engagement> {
  return (await publicClient.readContract({
    address: ESCROW,
    abi: escrowAbi,
    functionName: "getEngagement",
    args: [id],
  })) as Engagement;
}

export type DecodedEvent = {
  name: string;
  engagementId: bigint;
  args: Record<string, unknown>;
  blockNumber: bigint | null;
  txHash: Hash | null;
};

export function decodeEscrowLog(
  log: Log
): DecodedEvent | null {
  try {
    const decoded = decodeEventLog({
      abi: escrowAbi,
      data: log.data,
      topics: log.topics,
    });

    const args = (decoded.args ?? {}) as Record<
      string,
      unknown
    >;

    return {
      name: String(decoded.eventName),
      engagementId: args.engagementId as bigint,
      args,
      blockNumber: log.blockNumber,
      txHash: log.transactionHash,
    };
  } catch {
    return null;
  }
}

// Cache completed history scans.
// Re-read recent blocks to tolerate short chain reorganizations.

const historyCache = new Map<
  bigint,
  {
    through: bigint;
    events: DecodedEvent[];
  }
>();

const historyQueue = new Map<
  bigint,
  Promise<DecodedEvent[]>
>();

// Locate the engagement's creation block using binary search.

async function creationBlock(
  timestamp: number,
  latest: bigint
): Promise<bigint> {
  let low = ESCROW_DEPLOY_BLOCK;
  let high = latest;

  while (low < high) {
    const mid = (low + high) / BigInt(2);

    const block = await publicClient.getBlock({
      blockNumber: mid,
    });

    if (block.timestamp < BigInt(timestamp)) {
      low = mid + BigInt(1);
    } else {
      high = mid;
    }
  }

  return low;
}

// Retrieve engagement history without repeatedly
// scanning the entire blockchain.

async function scanHistory(
  id: bigint,
  createdAt?: number
): Promise<DecodedEvent[]> {
  const latestBlock = await publicClient.getBlockNumber({
    cacheTime: 0,
  });

  const batchSize = BigInt(500);
  const cached = historyCache.get(id);

  let start = ESCROW_DEPLOY_BLOCK;

  if (cached && cached.through <= latestBlock) {
    const tail = cached.through - BigInt(12);

    start = tail > start ? tail : start;
  } else if (
    createdAt &&
    Number.isSafeInteger(createdAt)
  ) {
    try {
      start = await creationBlock(
        createdAt,
        latestBlock
      );
    } catch (err) {
      console.warn(
        "Creation block lookup failed; using deployment block",
        err
      );
    }
  }

  const events =
    cached && cached.through <= latestBlock
      ? cached.events.filter(
          (event) =>
            event.blockNumber !== null &&
            event.blockNumber < start
        )
      : [];

  const idTopic = `0x${id
    .toString(16)
    .padStart(64, "0")}`;

  for (
    let fromBlock = start;
    fromBlock <= latestBlock;
    fromBlock += batchSize
  ) {
    const end =
      fromBlock + batchSize - BigInt(1);

    const toBlock =
      end > latestBlock ? latestBlock : end;

    // Raw RPC preserves the indexed engagement-ID filter.

    const logs = await publicClient.request({
      method: "eth_getLogs",
      params: [
        {
          address: ESCROW,
          fromBlock: `0x${fromBlock.toString(16)}`,
          toBlock: `0x${toBlock.toString(16)}`,
          topics: [null, idTopic as Hash],
        },
      ],
    });

    for (const raw of logs) {
      const log = {
        ...raw,
        blockNumber:
          raw.blockNumber === null
            ? null
            : BigInt(raw.blockNumber),
        logIndex:
          raw.logIndex === null
            ? null
            : Number(raw.logIndex),
        transactionIndex:
          raw.transactionIndex === null
            ? null
            : Number(raw.transactionIndex),
      } as Log;

      const event = decodeEscrowLog(log);

      if (event && event.engagementId === id) {
        events.push(event);
      }
    }
  }

  events.sort((a, b) => {
    const blockA = a.blockNumber ?? BigInt(0);
    const blockB = b.blockNumber ?? BigInt(0);

    return blockA < blockB
      ? -1
      : blockA > blockB
        ? 1
        : 0;
  });

  historyCache.set(id, {
    through: latestBlock,
    events,
  });

  return events;
}

// Serialize history refreshes for the same engagement.

export function readHistory(
  id: bigint,
  createdAt?: number
): Promise<DecodedEvent[]> {
  const previous = historyQueue.get(id);

  const task = (
    previous
      ? previous.catch(() => [])
      : Promise.resolve([])
  ).then(() => scanHistory(id, createdAt));

  historyQueue.set(id, task);

  const cleanup = () => {
    if (historyQueue.get(id) === task) {
      historyQueue.delete(id);
    }
  };

  void task.then(cleanup, cleanup);

  return task;
}

// Human-readable descriptions of blockchain events.

export function describeEvent(
  e: DecodedEvent,
  fmtEther: (v: bigint) => string
): string {
  const a = e.args;

  switch (e.name) {
    case "EngagementCreated":
      return `Created and funded with ${fmtEther(
        a.amount as bigint
      )} TRUST`;

    case "EngagementAccepted":
      return `Provider accepted; deliver by ${fmtTime(
        Number(a.deliverBy)
      )}`;

    case "DeliverySubmitted":
      return `Delivery submitted; review by ${fmtTime(
        Number(a.reviewBy)
      )}`;

    case "EngagementCompleted":
      return a.clientConfirmed
        ? "Client accepted the delivery"
        : "Completed after the review window";

    case "EngagementCancelled":
      return `Cancelled (${
        CANCEL_REASON[Number(a.reason)] ??
        "unknown reason"
      })`;

    case "PaymentWithdrawn":
      return `Provider withdrew ${fmtEther(
        a.amount as bigint
      )} TRUST`;

    case "RefundWithdrawn":
      return `Client withdrew a refund of ${fmtEther(
        a.amount as bigint
      )} TRUST`;

    default:
      return e.name;
  }
}

export function fmtTime(seconds: number) {
  return seconds === 0
    ? "—"
    : new Date(seconds * 1000).toLocaleString();
}

export const sameAddress = (
  a?: string | null,
  b?: string | null
) =>
  !!a &&
  !!b &&
  a.toLowerCase() === b.toLowerCase();
