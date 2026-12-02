"use client";

import { useEffect, useState } from "react";
import { isAddress } from "viem";
import abi from "../../abi.json";
import { REGISTRY_ADDRESS } from "../escrowConfig";
import { publicClient } from "../lib/chain";

const CONTRACT_ADDRESS = REGISTRY_ADDRESS;

export default function ProviderVerification() {
  const [address, setAddress] = useState("");
  const [verificationStatus, setVerificationStatus] = useState<
    boolean | null
  >(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function checkVerification() {
    setError("");
    setVerificationStatus(null);

    if (!isAddress(address)) {
      setError("Please enter a valid Ethereum wallet address.");
      return;
    }

    try {
      setLoading(true);

      const result = await publicClient.readContract({
        address: CONTRACT_ADDRESS,
        abi,
        functionName: "isVerifiedProvider",
        args: [address],
      });

      setVerificationStatus(result as boolean);
    } catch (err) {
      console.error(err);
      setError("Unable to read provider verification status.");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
  if (!isAddress(address)) return;

  const unwatch = publicClient.watchContractEvent({
    address: CONTRACT_ADDRESS,
    abi,
    eventName: "ProviderVerified",
    args: {
      provider: address,
    },

    onLogs: async (logs) => {
      if (logs.length === 0) return;

      console.log("ProviderVerified event detected:", logs);

      try {
        const result = await publicClient.readContract({
          address: CONTRACT_ADDRESS,
          abi,
          functionName: "isVerifiedProvider",
          args: [address],
        });

        setVerificationStatus(result as boolean);
        setError("");
      } catch (err) {
        console.error("Unable to refresh verification status:", err);
      }
    },

    onError: (error) => {
      console.error("Event listener error:", error);
    },
  });

  return () => {
    unwatch();
  };
}, [address]);

  return (
    <div className="panel">
      <div className="panel-head">
        <h2 className="panel-title">Check a provider</h2>
        <p className="panel-sub">Reads the wallet&apos;s current status from ProviderVerify. No wallet needed.</p>
      </div>
      <div className="panel-body">
        <label htmlFor="pv-address" className="label">
          Provider wallet
        </label>
        <div className="flex gap-2">
          <input
            id="pv-address"
            type="text"
            value={address}
            onChange={(e) => {
              setAddress(e.target.value);
              setVerificationStatus(null);
              setError("");
            }}
            onKeyDown={(e) => e.key === "Enter" && checkVerification()}
            placeholder="0x…"
            className="input mono"
          />
          <button onClick={checkVerification} disabled={loading} className="btn btn-primary">
            {loading ? "Checking…" : "Check"}
          </button>
        </div>

        {verificationStatus !== null && (
          <p className="mt-4">
            {verificationStatus ? (
              <span className="pill pill-ok">Verified provider</span>
            ) : (
              <span className="pill pill-neutral">Not verified</span>
            )}
          </p>
        )}

        {error && (
          <p role="alert" className="msg-error mt-3">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
