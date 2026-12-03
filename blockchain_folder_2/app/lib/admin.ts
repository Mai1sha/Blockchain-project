import { parseAbi, type Address } from "viem";
import { REGISTRY_ADDRESS } from "../escrowConfig";
import { publicClient } from "./chain";

export const adminAbi = parseAbi([
  "function defaultAdmin() view returns (address)",
  "function VERIFIER_ROLE() view returns (bytes32)",
  "function hasRole(bytes32 role, address account) view returns (bool)",
  "function grantRole(bytes32 role, address account)",
  "function revokeRole(bytes32 role, address account)",
]);
export const readAdmin = () => publicClient.readContract({ address: REGISTRY_ADDRESS, abi: adminAbi, functionName: "defaultAdmin" });
export const readVerifierRole = () => publicClient.readContract({ address: REGISTRY_ADDRESS, abi: adminAbi, functionName: "VERIFIER_ROLE" });
export async function checkVerifier(account: Address) {
  const role = await readVerifierRole();
  return publicClient.readContract({ address: REGISTRY_ADDRESS, abi: adminAbi, functionName: "hasRole", args: [role, account] });
}
