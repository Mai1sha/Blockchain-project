"use client";

import { useSyncExternalStore } from "react";

export const VIEWS = ["jobs", "verification", "kyc", "engagements", "providers", "about", "admin"] as const;
export type View = (typeof VIEWS)[number];

function subscribe(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

function current(): View {
  const hash = window.location.hash.replace(/^#/, "");
  return (VIEWS as readonly string[]).includes(hash) ? (hash as View) : "jobs";
}

export function useView(): View {
  return useSyncExternalStore(subscribe, current, () => "jobs");
}

export function goTo(view: View) {
  if (current() !== view) window.location.hash = view;
  window.scrollTo({ top: 0 });
}

export function openEngagement(id: string | bigint) {
  goTo("engagements");
  window.dispatchEvent(new CustomEvent("engagement:select", { detail: BigInt(id) }));
}
