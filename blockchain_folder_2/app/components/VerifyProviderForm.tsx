"use client";

import { useEffect, useState } from "react";
import { getAddress, isAddress, keccak256, stringToHex, type Abi, type Address } from "viem";

import abi from "../../abi.json";
import { ESCROW_ADDRESS, REGISTRY_ADDRESS } from "../escrowConfig";
import { isUserRejection, publicClient, revertReason, sameAddressLoose } from "../lib/chain";
import { useTransaction } from "../lib/useTransaction";
import { useWallet } from "../lib/useWallet";
import TxStatus from "./TxStatus";

const registryAbi = abi as Abi;
const VERIFIER_ROLE = keccak256(stringToHex("VERIFIER_ROLE"));
const VALID_DAYS = 30;

const CREDENTIAL_HASH = keccak256(stringToHex("serviceportal-demo-credential"));

function verifyArgs(provider: Address) {
  const expiresAt = BigInt(Math.floor(Date.now() / 1000) + VALID_DAYS * 24 * 60 * 60);
  return [provider, expiresAt, CREDENTIAL_HASH] as const;
}

function useIsVerifier(account: Address | null) {
  const [result, setResult] = useState<{ account: Address; isVerifier: boolean } | null>(null);
  useEffect(() => {
    if (!account) return;
    let cancelled = false;
    publicClient
      .readContract({ address: REGISTRY_ADDRESS, abi: registryAbi, functionName: "hasRole", args: [VERIFIER_ROLE, account] })
      .then((v) => !cancelled && setResult({ account, isVerifier: v as boolean }))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [account]);
  return account && result && result.account === account ? result.isVerifier : null;
}

export default function VerifyProviderForm() {
  const wallet = useWallet();
  const isVerifier = useIsVerifier(wallet.account);
  const { tx, send, reset, busy } = useTransaction();
  const [provider, setProvider] = useState("");
  const [check, setCheck] = useState<{ ok: boolean; text: string } | null>(null);
  const [simulating, setSimulating] = useState(false);

  function validProvider(): Address | null {
    const value = provider.trim();
    if (!isAddress(value)) {
      setCheck({ ok: false, text: "Enter a valid provider wallet address (0x followed by 40 hex characters)." });
      return null;
    }
    if (sameAddressLoose(value, REGISTRY_ADDRESS) || sameAddressLoose(value, ESCROW_ADDRESS)) {
      setCheck({ ok: false, text: "That is one of the contract addresses, not a provider's wallet." });
      return null;
    }
    return getAddress(value);
  }

  async function simulate() {
    reset();
    setCheck(null);
    const target = validProvider();
    if (!target) return;
    if (!wallet.account) {
      setCheck({ ok: false, text: "Connect your wallet first." });
      return;
    }
    setSimulating(true);
    try {
      await publicClient.simulateContract({
        address: REGISTRY_ADDRESS,
        abi: registryAbi,
        functionName: "verifyProvider",
        args: verifyArgs(target),
        account: wallet.account,
      });
      setCheck({ ok: true, text: "The verification would succeed from this wallet. Nothing has been sent." });
    } catch (error) {
      setCheck({ ok: false, text: isUserRejection(error) ? "Request rejected in MetaMask." : revertReason(error) });
    } finally {
      setSimulating(false);
    }
  }

  async function submit() {
    setCheck(null);
    const target = validProvider();
    if (!target) return;
    const receipt = await send({
      label: "Verify provider",
      address: REGISTRY_ADDRESS,
      abi: registryAbi,
      functionName: "verifyProvider",
      args: verifyArgs(target),
    });
    if (receipt?.status === "success") setProvider("");
  }

  return (
    <div className="panel">
      <div className="panel-head">
        <h2 className="panel-title">Verify a provider</h2>
        <p className="panel-sub">
          Verifier wallet only. Records the provider as verified for {VALID_DAYS} days. Simulate first to check the
          call would succeed.
        </p>
      </div>
      <div className="panel-body">
        {wallet.account && isVerifier === false && (
          <p className="callout callout-warn mb-4">
            Your connected wallet is not the verifier, so the contract will refuse this action. Switch MetaMask to the
            verifier account to verify providers.
          </p>
        )}
        {wallet.account && isVerifier === true && (
          <p className="callout callout-ok mb-4">Your connected wallet is the verifier.</p>
        )}

        <label htmlFor="vp-address" className="label">
          Provider wallet
        </label>
        <input
          id="vp-address"
          type="text"
          value={provider}
          onChange={(e) => {
            setProvider(e.target.value);
            setCheck(null);
          }}
          placeholder="0x…"
          className="input mono"
        />

        <div className="mt-3 flex flex-wrap gap-2">
          <button onClick={simulate} disabled={simulating || busy} className="btn btn-secondary">
            {simulating ? "Checking…" : "Simulate"}
          </button>
          <button onClick={submit} disabled={simulating || busy || !wallet.canTransact} className="btn btn-primary">
            {busy ? "Working…" : "Submit verification"}
          </button>
        </div>

        {check && (
          <p role="status" className={`callout mt-4 break-words ${check.ok ? "callout-ok" : "callout-error"}`}>
            {check.text}
          </p>
        )}
        <TxStatus tx={tx} onDismiss={reset} />
      </div>
    </div>
  );
}
