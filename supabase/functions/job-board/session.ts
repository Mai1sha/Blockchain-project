import { RequestError } from "./logic.ts";

export const SESSION_TTL_MS = 8 * 60 * 60 * 1000;

export const SIGN_IN_TYPES = {
  SignIn: [
    { name: "wallet", type: "address" },
    { name: "statement", type: "string" },
    { name: "nonce", type: "string" },
    { name: "issuedAt", type: "string" },
    { name: "expiresAt", type: "string" },
  ],
} as const;

export const SIGN_IN_STATEMENT = "Sign in to ServicePortal. This is free and sends no transaction.";

export function signInDomain(chainId: number) {
  return { name: "ServicePortal", version: "1", chainId };
}

export type SessionClaims = { wallet: string; iat: number; exp: number };

const encoder = new TextEncoder();

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64url(text: string): Uint8Array {
  const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

async function hmac(secret: string, data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(data)));
}

function sameBytes(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function issueSession(secret: string, wallet: string, nowMs: number): Promise<{ token: string; claims: SessionClaims }> {
  const claims: SessionClaims = { wallet: wallet.toLowerCase(), iat: nowMs, exp: nowMs + SESSION_TTL_MS };
  const body = base64url(encoder.encode(JSON.stringify(claims)));
  const sig = base64url(await hmac(secret, body));
  return { token: `${body}.${sig}`, claims };
}

export async function readSession(secret: string, token: unknown, nowMs: number): Promise<SessionClaims> {
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) {
    throw new RequestError("Sign in again: the session is missing or malformed.", 401);
  }
  const [body, sig] = token.split(".");
  const expected = await hmac(secret, body);
  if (!sameBytes(expected, fromBase64url(sig))) throw new RequestError("Sign in again: the session is not valid.", 401);
  let claims: SessionClaims;
  try {
    claims = JSON.parse(new TextDecoder().decode(fromBase64url(body)));
  } catch {
    throw new RequestError("Sign in again: the session is not valid.", 401);
  }
  if (typeof claims.wallet !== "string" || typeof claims.exp !== "number") {
    throw new RequestError("Sign in again: the session is not valid.", 401);
  }
  if (claims.exp <= nowMs) throw new RequestError("Your session has expired. Sign in again.", 401);
  return claims;
}
