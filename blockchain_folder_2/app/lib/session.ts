"use client";

import { useSyncExternalStore } from "react";
import type { Address, Hash } from "viem";
import { isUserRejection } from "./chain";
import { walletClient } from "./useWallet";

export type Role = "client" | "provider" | "verifier" | "admin";

export type Session = {
  token: string;
  wallet: string;
  expiresAt: string;
  isVerifier: boolean;
  isAdmin: boolean;
};

type AuthState = {
  sessions: Record<string, Session>;
  roles: Record<string, Role>;
  guest: boolean;
};

const SESSIONS_KEY = "sp.sessions";
const ROLES_KEY = "sp.roles";
const GUEST_KEY = "sp.guest";

const EMPTY: AuthState = { sessions: {}, roles: {}, guest: false };
let state: AuthState = EMPTY;
let loaded = false;
const listeners = new Set<() => void>();

function read<T>(storage: Storage, key: string, fallback: T): T {
  try {
    const raw = storage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(storage: Storage, key: string, value: unknown) {
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // storage unavailable; state stays in memory
  }
}

function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  state = {
    sessions: read(window.sessionStorage, SESSIONS_KEY, {}),
    roles: read(window.localStorage, ROLES_KEY, {}),
    guest: read(window.sessionStorage, GUEST_KEY, false),
  };
}

function update(patch: Partial<AuthState>) {
  load();
  state = { ...state, ...patch };
  if (typeof window !== "undefined") {
    write(window.sessionStorage, SESSIONS_KEY, state.sessions);
    write(window.localStorage, ROLES_KEY, state.roles);
    write(window.sessionStorage, GUEST_KEY, state.guest);
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  load();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function snapshot() {
  load();
  return state;
}

export function sessionFor(wallet: string | null | undefined): Session | null {
  load();
  if (!wallet) return null;
  const s = state.sessions[wallet.toLowerCase()];
  if (!s || Date.parse(s.expiresAt) <= Date.now()) return null;
  return s;
}

export function rolesFor(session: Session | null): Role[] {
  if (!session) return [];
  return ["client", "provider", ...(session.isVerifier ? ["verifier" as const] : []), ...(session.isAdmin ? ["admin" as const] : [])];
}

export function useAuth(account: Address | null) {
  const s = useSyncExternalStore(subscribe, snapshot, () => EMPTY);
  const session = account ? sessionForState(s, account) : null;
  const allowed = rolesFor(session);
  const stored = session ? s.roles[session.wallet] : undefined;
  const role: Role | null = session ? (stored && allowed.includes(stored) ? stored : null) : null;
  return { session, role, roles: allowed, guest: s.guest && !session };
}

function sessionForState(s: AuthState, wallet: string): Session | null {
  const found = s.sessions[wallet.toLowerCase()];
  if (!found || Date.parse(found.expiresAt) <= Date.now()) return null;
  return found;
}

export function setRole(wallet: string, role: Role) {
  update({ roles: { ...state.roles, [wallet.toLowerCase()]: role } });
}

export function enterGuest() {
  update({ guest: true });
}

export function leaveGuest() {
  update({ guest: false });
}

export function signOut(wallet: string) {
  const sessions = { ...state.sessions };
  delete sessions[wallet.toLowerCase()];
  update({ sessions, guest: false });
}

export function dropSession(wallet: string) {
  const sessions = { ...state.sessions };
  delete sessions[wallet.toLowerCase()];
  update({ sessions });
}

type Invoke = <T>(body: Record<string, unknown>) => Promise<T>;

export async function signIn(invoke: Invoke): Promise<Session> {
  let wallet;
  try {
    wallet = walletClient();
  } catch {
    throw new Error("No wallet found. Install MetaMask to continue.");
  }
  let account: Address | undefined;
  try {
    [account] = await wallet.requestAddresses();
  } catch (error) {
    if (isUserRejection(error)) throw new Error("You rejected the wallet connection request.");
    throw error;
  }
  if (!account) throw new Error("Connect MetaMask first.");

  const challenge = await invoke<{ nonce: string; typedData: Parameters<typeof wallet.signTypedData>[0] }>({
    action: "challenge",
    operation: "sign_in",
    wallet: account,
  });

  let signature: Hash;
  try {
    signature = await wallet.signTypedData({ ...challenge.typedData, account });
  } catch (error) {
    if (isUserRejection(error)) throw new Error("You rejected the sign-in request. Nothing was changed.");
    throw error;
  }

  const result = await invoke<Session>({ action: "sign_in", wallet: account, nonce: challenge.nonce, signature });
  const session: Session = {
    token: result.token,
    wallet: result.wallet.toLowerCase(),
    expiresAt: result.expiresAt,
    isVerifier: result.isVerifier,
    isAdmin: result.isAdmin,
  };
  update({ sessions: { ...state.sessions, [session.wallet]: session }, guest: false });
  return session;
}

export const ROLE_LABEL: Record<Role, string> = {
  client: "Client",
  provider: "Provider",
  verifier: "Verifier",
  admin: "Admin",
};

export const ROLE_SUMMARY: Record<Role, string> = {
  client: "Post jobs, compare bids, fund the escrow and approve delivered work.",
  provider: "Complete the identity check, bid on open jobs and deliver the work.",
  verifier: "Review identity checks and record approved providers on chain.",
  admin: "Authorize and remove verifier wallets on chain.",
};
