function setting(value: string | undefined, fallback: string): string {
  return value && value.trim() ? value.trim() : fallback;
}

export const CHAIN_ID = Number(setting(process.env.NEXT_PUBLIC_CHAIN_ID, "252501"));
export const CHAIN_NAME = setting(process.env.NEXT_PUBLIC_CHAIN_NAME, "DIDLab");
export const RPC_URL = setting(process.env.NEXT_PUBLIC_RPC_URL, "https://eth.didlab.org");
export const EXPLORER_URL = setting(process.env.NEXT_PUBLIC_EXPLORER_URL, "https://explorer.didlab.org");

export const ESCROW_ADDRESS = setting(
  process.env.NEXT_PUBLIC_ESCROW_ADDRESS,
  "0x3fbeE1dBC1929620cAcdcc3C0DA4F2B60f473C88",
) as `0x${string}`;

export const REGISTRY_ADDRESS = setting(
  process.env.NEXT_PUBLIC_REGISTRY_ADDRESS,
  "0x74483FA46Fc8ee453E0fE03485254dB6D24B1080",
) as `0x${string}`;

export const ESCROW_DEPLOY_BLOCK = BigInt(setting(process.env.NEXT_PUBLIC_ESCROW_DEPLOY_BLOCK, "6682519"));

export const NETWORK_LABEL = `${CHAIN_NAME} (chain ${CHAIN_ID})`;
