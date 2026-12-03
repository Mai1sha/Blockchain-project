"use client";
import { useEffect, useState, useRef } from "react";
import { isAddress, zeroAddress, type Address } from "viem";
import { REGISTRY_ADDRESS } from "../../escrowConfig";
import { adminAbi, readAdmin, readVerifierRole, checkVerifier } from "../../lib/admin";
import { useWallet } from "../../lib/useWallet";
import { useTransaction } from "../../lib/useTransaction";
import TxStatus from "../TxStatus";

export default function AdminDashboard({ account }: { account: Address }) {
  const wallet = useWallet();
  const { tx, send, reset, busy } = useTransaction();
  const [admin, setAdmin] = useState<Address | null>(null);
  const [target, setTarget] = useState("");
  const [result, setResult] = useState<{ address: string; verified: boolean } | null>(null);
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    let active = true;
    readAdmin().then(a => { if (active) setAdmin(a); }).catch(() => { if (active) setError("Could not read administrator from DIDLab."); });
    return () => { active = false; };
  }, [account]);
  const authorized = admin?.toLowerCase() === account.toLowerCase();
  const valid = isAddress(target.trim()) && target.trim().toLowerCase() !== zeroAddress;
  async function run(action: "check" | "grantRole" | "revokeRole") {
    if (lock.current || busy || !authorized || !valid) return;
    const address = target.trim() as Address;
    if (action !== "check" && !wallet.canTransact) return;
    if (action === "revokeRole" && address.toLowerCase() === account.toLowerCase()) { setError("Use a different wallet for testing; self-revocation is disabled here."); return; }
    if (action !== "check" && !window.confirm(`${action === "grantRole" ? "Grant" : "Revoke"} verifier permissions for ${address} on DIDLab?`)) return;
    lock.current = true; setWorking(true); setError(""); setResult(null);
    try {
      const current = await readAdmin(); setAdmin(current);
      if (current.toLowerCase() !== account.toLowerCase()) throw new Error("This wallet is no longer the administrator.");
      if (action !== "check") {
        const role = await readVerifierRole();
        const receipt = await send({ label: action === "grantRole" ? "Grant verifier role" : "Revoke verifier role", address: REGISTRY_ADDRESS, abi: adminAbi, functionName: action, args: [role, address] });
        if (receipt?.status !== "success") return;
      }
      setResult({ address, verified: await checkVerifier(address) });
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to complete request."); }
    finally { lock.current = false; setWorking(false); }
  }
  return <div className="panel">
    <div className="panel-head"><h2 className="panel-title">Verifier management</h2><p className="panel-sub">Administrative permissions are enforced by ProviderVerify.</p></div>
    <div className="panel-body space-y-4">
      <p className="text-xs text-muted">Current administrator</p><p className="mono break-all">{admin ?? "Checking DIDLab…"}</p>
      {authorized ? <>
        <span className="pill pill-ok">Authorized administrator</span>
        <label className="block text-sm">Verifier wallet address<input className="mt-2 w-full rounded-md border border-line bg-surface p-3 mono" placeholder="0x..." value={target} disabled={working || busy} onChange={e => { setTarget(e.target.value); setResult(null); setError(""); }} /></label>
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-secondary" disabled={!valid || working || busy} onClick={() => run("check")}>Check verifier status</button>
          <button className="btn btn-primary" disabled={!valid || working || busy || !wallet.canTransact} onClick={() => run("grantRole")}>Grant verifier role</button>
          <button className="btn btn-secondary text-neg" disabled={!valid || working || busy || !wallet.canTransact} onClick={() => run("revokeRole")}>Revoke verifier role</button>
        </div>
        {result && <p className="break-all text-sm">{result.address}: <strong>{result.verified ? "Authorized verifier" : "Not an authorized verifier"}</strong></p>}
        <p className="text-xs text-muted">Role changes are real DIDLab transactions. Sign out and back in to refresh role choices.</p>
      </> : <p className="text-sm text-muted">{admin ? "This wallet is not the current administrator." : "Waiting for administrator check."}</p>}
      {error && <p role="alert" className="msg-error break-words">{error}</p>}
      <TxStatus tx={tx} onDismiss={reset} />
    </div>
  </div>;
}
