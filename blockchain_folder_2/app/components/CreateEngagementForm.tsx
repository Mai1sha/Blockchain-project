"use client";

import { useState } from "react";
import { isAddress, keccak256, parseEther, stringToHex, type Log } from "viem";
import { decodeEscrowLog, ESCROW, escrowAbi } from "../lib/escrow";
import { useTransaction } from "../lib/useTransaction";
import { NETWORK_LABEL } from "../escrowConfig";
import { useWallet } from "../lib/useWallet";
import TxStatus from "./TxStatus";

const DELIVERY_PERIOD = 7 * 24 * 60 * 60;
const REVIEW_PERIOD = 3 * 24 * 60 * 60;

const IS_DEV = process.env.NODE_ENV === "development";

export default function CreateEngagementForm() {
  const wallet = useWallet();
  const { tx, send, reset, busy } = useTransaction();
  const [provider, setProvider] = useState("");
  const [amount, setAmount] = useState("0.01");
  const [spec, setSpec] = useState("");
  const [skipSimulation, setSkipSimulation] = useState(false);
  const [inputError, setInputError] = useState("");
  const [createdId, setCreatedId] = useState<bigint | null>(null);

  async function submitEngagement() {
    reset();
    setCreatedId(null);

    if (!isAddress(provider.trim())) return setInputError("Enter a valid provider wallet address.");
    if (!spec.trim()) return setInputError("Describe the service.");

    let value: bigint;
    try {
      value = parseEther(amount.trim());
    } catch {
      return setInputError("Enter a valid TRUST amount.");
    }
    if (value <= BigInt(0)) return setInputError("The amount must be greater than zero.");
    setInputError("");

    const specHash = keccak256(stringToHex(spec.trim()));

    const receipt = await send({
      label: "Create engagement",
      address: ESCROW,
      abi: escrowAbi,
      functionName: "createEngagement",
      args: [provider.trim(), specHash, DELIVERY_PERIOD, REVIEW_PERIOD],
      value,
      skipSimulation: IS_DEV && skipSimulation,
    });

    if (receipt?.status === "success") {
      const created = receipt.logs
        .map((l) => decodeEscrowLog(l as Log))
        .find((e) => e?.name === "EngagementCreated");
      if (created) {
        setCreatedId(created.engagementId);
        window.dispatchEvent(new CustomEvent("engagement:select", { detail: created.engagementId }));
      }
      setSpec("");
    }
  }

  return (
    <div className="panel">
      <div className="panel-head">
        <h2 className="panel-title">Hire a provider directly</h2>
        <p className="panel-sub">
          For a price you have already agreed with a verified provider. Funds lock immediately. Delivery 7 days,
          review 3 days.
        </p>
      </div>
      <div className="panel-body space-y-3">
        <div>
          <label htmlFor="ce-provider" className="label">
            Provider wallet
          </label>
          <input
            id="ce-provider"
            type="text"
            value={provider}
            onChange={(e) => setProvider(e.target.value)}
            placeholder="0x…"
            className="input mono"
          />
        </div>

        <div>
          <label htmlFor="ce-amount" className="label">
            Amount (TRUST)
          </label>
          <input
            id="ce-amount"
            type="text"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="input"
          />
        </div>

        <div>
          <label htmlFor="ce-spec" className="label">
            Service description
          </label>
          <input
            id="ce-spec"
            type="text"
            value={spec}
            onChange={(e) => setSpec(e.target.value)}
            placeholder="Logo design, 3 concepts, 2 revisions"
            className="input"
          />
          <p className="hint">
            Only a hash of this text is stored on chain. Keep a copy to verify it later, and leave out personal
            information.
          </p>
        </div>

        {IS_DEV && (
          <label className="flex items-center gap-2 text-[13px] text-muted">
            <input type="checkbox" checked={skipSimulation} onChange={(e) => setSkipSimulation(e.target.checked)} />
            Skip simulation (dev only: demo an on-chain revert)
          </label>
        )}

        <button onClick={submitEngagement} disabled={busy || !wallet.canTransact} className="btn btn-primary w-full">
          {busy ? "Working…" : "Create and fund engagement"}
        </button>

        {!wallet.canTransact && wallet.ready && (
          <p className="hint">
            {!wallet.hasWallet
              ? "Install MetaMask to create an engagement."
              : !wallet.account
                ? "Connect your wallet to create an engagement."
                : `Switch MetaMask to ${NETWORK_LABEL} to create an engagement.`}
          </p>
        )}

        {inputError && (
          <p role="alert" className="msg-error">
            {inputError}
          </p>
        )}
        <TxStatus tx={tx} onDismiss={reset} />
        {createdId !== null && (
          <p role="status" className="msg-ok">
            Engagement #{createdId.toString()} created and opened on the left. Share the ID with the provider so they
            can accept it.
          </p>
        )}
      </div>
    </div>
  );
}
