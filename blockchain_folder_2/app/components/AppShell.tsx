"use client";

import { useEffect, useState, type ReactNode } from "react";
import { CHAIN_ID, CHAIN_NAME, ESCROW_ADDRESS, REGISTRY_ADDRESS } from "../escrowConfig";
import { addressUrl } from "../lib/chain";
import { ROLE_LABEL, setRole, useAuth, type Role } from "../lib/session";
import { goTo, useView, type View } from "../lib/useView";
import { useWallet } from "../lib/useWallet";
import AdminDashboard from "./admin/AdminDashboard";
import SignInScreen from "./auth/SignInScreen";
import KycApplication from "./kyc/KycApplication";
import KycReview from "./kyc/KycReview";
import BlockchainStatus from "./BlockchainStatus";
import CreateEngagementForm from "./CreateEngagementForm";
import EngagementActions from "./EngagementActions";
import EngagementSpecification from "./EngagementSpecification";
import EngagementStatus from "./EngagementStatus";
import JobBoard from "./jobboard/JobBoard";
import NetworkBanner from "./NetworkBanner";
import NetworkStats from "./NetworkStats";
import ProviderVerification from "./ProviderVerification";

import WalletConnect from "./WalletConnect";
import Icon, { type IconName } from "./ui/Icon";
import Logo from "./ui/Logo";

const REPO_URL = "https://github.com/Mai1sha/Blockchain-project";

const NAV_ITEM: Record<View, { label: string; icon: IconName }> = {
  admin: { label: "Administration", icon: "shield" },
  jobs: { label: "Jobs", icon: "briefcase" },
  verification: { label: "Verification", icon: "idcard" },
  kyc: { label: "KYC review", icon: "idcard" },
  engagements: { label: "Engagements", icon: "document" },
  providers: { label: "Providers", icon: "shield" },
  about: { label: "About", icon: "info" },
};

const ROLE_VIEWS: Record<Role | "guest", View[]> = {
  client: ["jobs", "engagements", "providers", "about"],
  provider: ["jobs", "verification", "engagements", "about"],
  verifier: ["kyc", "providers", "engagements", "about"],
  admin: ["admin", "providers", "about"],
  guest: ["jobs", "engagements", "providers", "about"],
};

const BAND: Record<View, { title: string; text: string }> = {
  admin: { title: "Platform administration", text: "Manage verifier authorization on DIDLab." },
  jobs: {
    title: "Hire verified professionals, pay through escrow",
    text: "Post work for free and compare bids from verified providers. Funds are locked only when you choose a bid.",
  },
  engagements: {
    title: "Engagements",
    text: "Every funded job is an engagement in the escrow contract. The client and provider take each step here, and anyone can read its history.",
  },
  verification: {
    title: "Provider verification",
    text: "Complete an identity check once. When the verifier approves it, your wallet is recorded as verified on chain and you can bid on jobs.",
  },
  kyc: {
    title: "Identity checks",
    text: "Review provider applications. Approving one records the provider's wallet in ProviderVerify with a one-year expiry.",
  },
  providers: {
    title: "Providers",
    text: "Providers pass identity checks off chain. The verifier then records their wallet as verified, with an expiry date, in the ProviderVerify contract.",
  },
  about: {
    title: "About ServicePortal",
    text: "A marketplace for online professional services with verified providers and payment held by a smart contract.",
  },
};

function RoleSwitch({ wallet, role, roles }: { wallet: string; role: Role; roles: Role[] }) {
  return (
    <div role="radiogroup" aria-label="Act as" className="flex rounded-md border border-navy-line bg-navy-2 p-0.5">
      {roles.map((r) => (
        <button
          key={r}
          role="radio"
          aria-checked={role === r}
          onClick={() => setRole(wallet, r)}
          className={`rounded px-3 py-1.5 text-[12px] font-medium ${
            role === r ? "bg-surface text-ink" : "text-on-navy-muted hover:text-on-navy"
          }`}
        >
          {ROLE_LABEL[r]}
        </button>
      ))}
    </div>
  );
}

function showJobTab(tab: "find" | "post") {
  window.dispatchEvent(new CustomEvent("jobboard:tab", { detail: tab }));
}

const PROVIDER_JOBS_BAND = {
  title: "Find work and get paid through escrow",
  text: "Bid on open jobs with your price and delivery time. When a client selects your bid, the payment is locked in escrow before you start.",
};

function Band({ view, role, children }: { view: View; role: Role | null; children?: ReactNode }) {
  const band = view === "jobs" && role === "provider" ? PROVIDER_JOBS_BAND : BAND[view];
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="max-w-2xl">
        <h1 className="text-[22px] font-semibold tracking-tight text-on-navy sm:text-[26px]">{band.title}</h1>
        <p className="mt-1.5 text-[14px] text-on-navy-muted">{band.text}</p>
      </div>
      {children}
    </div>
  );
}

function Address({ value }: { value: string }) {
  return (
    <a
      href={addressUrl(value)}
      target="_blank"
      rel="noopener noreferrer"
      title={value}
      className="mono text-accent hover:underline"
    >
      {value}
    </a>
  );
}

function FooterAddress({ value }: { value: string }) {
  return (
    <a
      href={addressUrl(value)}
      target="_blank"
      rel="noopener noreferrer"
      title={value}
      className="mono text-[#a9c1ff] hover:underline"
    >
      {`${value.slice(0, 8)}…${value.slice(-6)}`}
    </a>
  );
}

const CLIENT_STEPS = [
  ["Post a job", "Free. Nothing is sent to the chain."],
  ["Providers bid", "Only wallets verified in ProviderVerify can bid."],
  ["Select a bid", "Bidding closes and the agreed terms are fixed."],
  ["Fund the escrow", "One transaction locks the bid price in EngagementEscrow."],
  ["Deliver and pay", "The provider accepts and delivers, you approve, the provider withdraws."],
];

const PROVIDER_STEPS = [
  ["Get verified", "Pass the identity check. The verifier records your wallet on chain."],
  ["Bid on a job", "Offer a price and a delivery time. Bidding is free."],
  ["Get selected", "The client picks a bid and funds the escrow."],
  ["Accept and deliver", "Accept the engagement, then submit your delivery."],
  ["Withdraw", "After the client approves, withdraw the payment from escrow."],
];

function JobSteps({ role }: { role: Role | null }) {
  const steps = role === "provider" ? PROVIDER_STEPS : CLIENT_STEPS;
  return (
    <div className="panel">
      <div className="panel-head">
        <h2 className="panel-title">How a job runs</h2>
      </div>
      <ol className="panel-body space-y-4">
        {steps.map(([title, text], i) => (
          <li key={title} className="relative flex gap-3">
            {i < steps.length - 1 && <span className="absolute top-6 left-[11px] h-[calc(100%-4px)] w-px bg-line" />}
            <span className="relative mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border border-accent/30 bg-accent-soft text-[11px] font-semibold text-accent">
              {i + 1}
            </span>
            <span>
              <span className="block text-[13px] font-medium">{title}</span>
              <span className="block text-xs text-muted">{text}</span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function About() {
  const split = [
    ["Provider verification status and expiry", "KYC documents, names and contact details"],
    ["Engagement state: requested, accepted, delivered, completed", "Job descriptions, bids and messages"],
    ["Escrowed amount, payment and refund", "Delivered files and work"],
    ["Hashes of the agreed scope and of the delivery", "Provider profiles and reviews"],
  ];
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="panel">
        <div className="panel-body space-y-4 text-[14px] leading-relaxed [&>p]:max-w-[68ch]">
          <p>
            ServicePortal is a marketplace for work delivered online: tutoring, software, design, writing and
            consulting. Clients post jobs, verified providers bid, and payment is held by a smart contract on the
            DIDLab network until the client accepts the work.
          </p>
          <p>
            On most platforms the operator alone decides who is a legitimate provider and keeps the only record of
            what was agreed, delivered and paid. Here those steps are recorded on chain. Neither the client, the
            provider nor the operator can rewrite a confirmed step or take the escrowed payment alone, and anyone can
            check an engagement&apos;s history without access to either party&apos;s account.
          </p>
          <p className="text-muted">
            The chain shows which wallet did what, and when. It does not prove a person&apos;s real-world identity or
            the quality of the work.
          </p>

          <h2 className="pt-2 text-[15px] font-semibold">What is stored where</h2>
          <div className="overflow-x-auto rounded-md border border-line-soft">
            <table className="data-table">
              <thead>
                <tr>
                  <th>On chain (public)</th>
                  <th>Off chain (private)</th>
                </tr>
              </thead>
              <tbody>
                {split.map(([on, off]) => (
                  <tr key={on}>
                    <td>{on}</td>
                    <td>{off}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="space-y-5">
        <div className="panel">
          <div className="panel-head">
            <h2 className="panel-title">Contracts</h2>
            <p className="panel-sub">
              {CHAIN_NAME}, chain ID {CHAIN_ID}
            </p>
          </div>
          <dl className="panel-body space-y-3">
            <div>
              <dt className="text-xs text-muted">ProviderVerify</dt>
              <dd className="mt-0.5 break-all">
                <Address value={REGISTRY_ADDRESS} />
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">EngagementEscrow</dt>
              <dd className="mt-0.5 break-all">
                <Address value={ESCROW_ADDRESS} />
              </dd>
            </div>
          </dl>
        </div>
        <div className="panel">
          <div className="panel-head">
            <h2 className="panel-title">Team</h2>
          </div>
          <div className="panel-body text-[13px]">
            <p>Sadia Alam and Maisha Islam</p>
            <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-accent hover:underline">
              Source code on GitHub
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function AppShell() {
  const [selectedEngagementId, setSelectedEngagementId] = useState<bigint | null>(null);
  const wallet = useWallet();
  const auth = useAuth(wallet.account);
  const requested = useView();
  const views = ROLE_VIEWS[auth.role ?? "guest"];
  const view = views.includes(requested) ? requested : views[0];
  const NAV = views.map((v) => ({ view: v, ...NAV_ITEM[v] }));
  const signedIn = !!auth.session && !!auth.role;

  useEffect(() => {
    if ((signedIn || auth.guest) && requested !== view) goTo(view);
  }, [signedIn, auth.guest, requested, view]);

  if (!wallet.ready) return <div className="min-h-screen bg-navy" />;
  if (!signedIn && !auth.guest) return <SignInScreen session={auth.session} />;

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-20 border-b border-navy-line bg-navy">
        <div className="mx-auto flex h-15 max-w-6xl items-center gap-6 px-4 sm:px-6">
          <a href={`#${views[0]}`} className="flex items-center gap-2.5 text-[16px] font-semibold tracking-tight text-on-navy">
            <Logo />
            ServicePortal
          </a>
          <nav aria-label="Main" className="hidden h-full items-stretch gap-1 md:flex">
            {NAV.map((item) => (
              <a
                key={item.view}
                href={`#${item.view}`}
                aria-current={view === item.view ? "page" : undefined}
                className={`flex items-center gap-2 border-b-2 px-3 text-[13px] font-medium whitespace-nowrap ${
                  view === item.view
                    ? "border-accent text-on-navy"
                    : "border-transparent text-on-navy-muted hover:text-on-navy"
                }`}
              >
                <Icon name={item.icon} size={16} />
                {item.label}
              </a>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3">
            {auth.session && auth.role && auth.roles.length > 1 && (
              <div className="hidden lg:block">
                <RoleSwitch wallet={auth.session.wallet} role={auth.role} roles={auth.roles} />
              </div>
            )}
            <WalletConnect />
          </div>
        </div>
        <nav aria-label="Sections" className="flex gap-1 overflow-x-auto border-t border-navy-line px-2 md:hidden">
          {NAV.map((item) => (
            <a
              key={item.view}
              href={`#${item.view}`}
              aria-current={view === item.view ? "page" : undefined}
              className={`border-b-2 px-3 py-2 text-[13px] font-medium ${
                view === item.view ? "border-accent text-on-navy" : "border-transparent text-on-navy-muted"
              }`}
            >
              {item.label}
            </a>
          ))}
        </nav>
        <NetworkBanner />
      </header>

      <div className="bg-navy pb-20">
        <div className="mx-auto max-w-6xl space-y-6 px-4 pt-8 sm:px-6">
          <Band view={view} role={auth.role}>
            {view === "jobs" && auth.role === "client" && (
              <div className="flex gap-2">
                <button onClick={() => showJobTab("post")} className="btn btn-primary">
                  <Icon name="plus" size={16} />
                  Post a job
                </button>
                <button
                  onClick={() => showJobTab("find")}
                  className="btn border border-navy-line bg-navy-2 text-on-navy hover:bg-navy-line"
                >
                  Browse jobs
                </button>
              </div>
            )}
          </Band>
          <NetworkStats />
        </div>
      </div>

      <main className="mx-auto -mt-12 w-full max-w-6xl flex-1 px-4 pb-10 sm:px-6">
        <section hidden={view !== "jobs"}>
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
            <JobBoard role={auth.role} />
            <aside>
              <JobSteps role={auth.role} />
            </aside>
          </div>
        </section>

        {view === "verification" && auth.session && (
          <section>
            <KycApplication key={auth.session.wallet} me={auth.session.wallet} />
          </section>
        )}

        {view === "admin" && auth.session && wallet.account && (
          <AdminDashboard key={wallet.account} account={wallet.account} />
        )}

        {view === "kyc" && auth.session && (
          <section>
            <KycReview key={auth.session.wallet} me={auth.session.wallet} />
          </section>
        )}

        <section hidden={view !== "engagements"}>
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
            <div className="min-w-0 space-y-5">
              <EngagementActions readOnly={!signedIn} onSelect={setSelectedEngagementId} />
              {selectedEngagementId !== null && (
                <EngagementSpecification key={`${selectedEngagementId}-${wallet.account ?? "guest"}-${signedIn}`} engagementId={selectedEngagementId} />
              )}
            </div>
            <aside className="min-w-0 space-y-5">
              <EngagementStatus />
              {auth.role === "client" && <CreateEngagementForm />}
            </aside>
          </div>
        </section>

        <section hidden={view !== "providers"}>
          <div className="grid gap-5 lg:grid-cols-2">
            <ProviderVerification />
          </div>
        </section>

        <section hidden={view !== "about"}>
          <About />
        </section>
      </main>

      <footer className="bg-navy text-on-navy-muted">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-3 px-4 py-5 text-xs sm:px-6">
          <span className="flex items-center gap-2 font-medium text-on-navy">
            <Logo size={18} />
            ServicePortal
          </span>
          <BlockchainStatus />
          <span>
            {CHAIN_NAME}, chain {CHAIN_ID}
          </span>
          <span>
            ProviderVerify <FooterAddress value={REGISTRY_ADDRESS} />
          </span>
          <span>
            EngagementEscrow <FooterAddress value={ESCROW_ADDRESS} />
          </span>
          <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className="hover:text-on-navy sm:ml-auto">
            GitHub
          </a>
        </div>
      </footer>
    </div>
  );
}
