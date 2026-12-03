"use client";

import { useEffect, useState } from "react";
import MyBidsPanel from "./MyBidsPanel";
import MyJobsPanel from "./MyJobsPanel";
import OpenJobsList from "./OpenJobsList";
import PostJobForm from "./PostJobForm";
import type { Role } from "../../lib/session";
import { useWallet } from "../../lib/useWallet";

const ALL_TABS = [
  { id: "find", label: "Open jobs" },
  { id: "post", label: "Post a job" },
  { id: "jobs", label: "My jobs" },
  { id: "bids", label: "My bids" },
] as const;
type TabId = (typeof ALL_TABS)[number]["id"];

const ROLE_TABS: Record<Role | "guest", TabId[]> = {
  client: ["jobs", "post", "find"],
  provider: ["find", "bids"],
  verifier: ["find"],
  admin: ["find"],
  guest: ["find"],
};

export default function JobBoard({ role }: { role: Role | null }) {
  const wallet = useWallet();
  const ids = ROLE_TABS[role ?? "guest"];
  const TABS = ALL_TABS.filter((t) => ids.includes(t.id)).sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  const [chosen, setChosen] = useState<TabId>(ids[0]);
  const tab = ids.includes(chosen) ? chosen : ids[0];

  useEffect(() => {
    const onTab = (event: Event) => {
      const next = (event as CustomEvent<TabId>).detail;
      if (ALL_TABS.some((t) => t.id === next)) setChosen(next);
    };
    window.addEventListener("jobboard:tab", onTab);
    return () => window.removeEventListener("jobboard:tab", onTab);
  }, []);

  return (
    <div id="job-board" className="panel min-w-0">
      <div role="tablist" aria-label="Job board" className="tabs">
        {TABS.map((t) => (
          <button
            key={t.id}
            id={`tab-${t.id}`}
            role="tab"
            aria-selected={tab === t.id}
            aria-controls={`tabpanel-${t.id}`}
            onClick={() => setChosen(t.id)}
            className="tab"
          >
            {t.label}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`tabpanel-${tab}`} aria-labelledby={`tab-${tab}`} className="panel-body">
        {tab === "find" && <OpenJobsList role={role} />}
        {tab === "post" && <PostJobForm key={wallet.account ?? "none"} onPosted={() => setChosen("jobs")} />}
        {tab === "jobs" && <MyJobsPanel />}
        {tab === "bids" && <MyBidsPanel />}
      </div>
    </div>
  );
}
