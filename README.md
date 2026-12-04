# ServicePortal — Blockchain-Assisted Professional Service Marketplace

**Team MS**

- **Team Members:** Sadia Alam and Maisha Islam
- **Live Application:** https://teamms.didlab.org
- **Repository:** https://github.com/Mai1sha/Blockchain-project
- **Network:** DIDLab (Chain ID: 252501)
- **Currency:** TRUST
- **RPC:** https://eth.didlab.org
- **Explorer:** https://explorer.didlab.org

## 1. Project Overview

ServicePortal is a blockchain-assisted professional-service marketplace that connects clients with verified service providers.

Traditional service marketplaces rely on centralized intermediaries for provider verification, engagement management, and payment settlement. ServicePortal addresses these trust concerns through blockchain-based provider verification, transparent engagement records, and smart contract escrow.

The application uses a hybrid architecture in which trust-critical operations are recorded on-chain, while sensitive information and general marketplace activities remain off-chain.

## 2. Core Features

- **Wallet Authentication:** MetaMask connection, DIDLab network switching, wallet-signature authentication, and session management.
- **Provider Verification:** KYC applications, authorized verifier review, and on-chain provider verification status.
- **Job Marketplace:** Job posting, provider bidding, bid selection, and direct hiring.
- **Engagement Management:** Engagement creation, provider acceptance, delivery submission, client approval, and completion.
- **Escrow Payments:** Client-funded engagements, provider withdrawals, and contract-level cancellation, refund, and timeout mechanisms.
- **Blockchain Dashboard:** Live blockchain information, contract addresses, engagement records, and total escrow balance.

### User Roles

| Role | Responsibilities |
|---|---|
| Client | Post jobs, review bids, hire providers, fund engagements, and approve deliveries. |
| Provider | Apply for verification, submit bids, accept engagements, deliver work, and withdraw payments. |
| Verifier | Review KYC applications and manage provider verification. |
| Administrator | Manage authorized contract roles and administrative permissions. |
| Guest | Browse available public information. |

Privileged operations are enforced through smart contract and backend authorization.

## 3. System Architecture

```text
           Client / Provider / Verifier
                        |
                 Next.js Frontend
                        |
           +------------+------------+
           |                         |
     MetaMask / viem           Supabase Backend
           |                         |
       DIDLab RPC              Edge Functions
           |                         |
    DIDLab Blockchain         PostgreSQL / Storage
           |                         |
    +------+------+          Jobs, bids, KYC,
    |             |           and private data
ProviderVerify  EngagementEscrow
```

### Technology Stack

| Layer | Technology |
|---|---|
| Frontend | Next.js, React, TypeScript, CSS |
| Blockchain interaction | MetaMask, viem |
| Smart contracts | Solidity, OpenZeppelin |
| Development and testing | Hardhat, Chai |
| Backend | Supabase, Deno |
| Database | PostgreSQL |
| Network and hosting | DIDLab |

### On-Chain and Off-Chain Data

| On-chain | Off-chain |
|---|---|
| Provider verification status | KYC applications and identity documents |
| Verification timestamps and expiration | Job descriptions and bid proposals |
| Engagement participants and states | Detailed service specifications |
| Specification and delivery commitments | Private deliverable content |
| Escrow balances and payment records | Authentication sessions |

Blockchain provides independently verifiable records of authorized actions without exposing sensitive personal information.

## 4. Smart Contracts and Deployment

### ProviderVerify.sol

Manages provider verification, expiration, suspension, revocation, and authorized verifier permissions.

### EngagementEscrow.sol

Manages funded engagements, provider acceptance, delivery, client approval, payment withdrawal, cancellation, refunds, and deadline-based transitions.

### ProjectAnchor.sol

Initial project contract demonstrating blockchain anchoring through a `bytes32` commitment.

### Deployment Records

Both core contracts were successfully deployed on DIDLab on October 26, 2026.

| Contract | Address |
|---|---|
| ProviderVerify | `0x74483FA46Fc8ee453E0fE03485254dB6D24B1080` |
| EngagementEscrow | `0x3fbeE1dBC1929620cAcdcc3C0DA4F2B60f473C88` |

| Deployment | Block Number | Gas Used |
|---|---:|---:|
| ProviderVerify | 6681710 | 1,140,503 |
| EngagementEscrow | 6682519 | 1,241,796 |

Deployment transaction hashes and additional evidence are recorded in `deployments/didlab-252501.json` and the cumulative project report.

The frontend reuses these deployed contracts. Frontend updates do not require smart contract redeployment.

## 5. Repository Structure

```text
Blockchain-project/
├── blockchain_folder_2/   # Next.js frontend
├── contracts/             # Solidity smart contracts
├── deployments/           # Deployment records
├── docs/                  # Reports and project evidence
├── frontend/              # DIDLab hosting configuration
├── dist/                  # Static deployment artifacts
├── scripts/               # Development and deployment scripts
├── supabase/              # Backend, migrations, and tests
├── test/                  # Smart contract tests
├── .env.example
├── .gitignore
├── AI_RECORD.md
├── hardhat.config.js
├── package.json
└── README.md
```

## 6. Installation and Local Setup

### Prerequisites

- Node.js and npm (Node.js 24 recommended)
- Git
- MetaMask
- DIDLab network access
- Funded DIDLab wallet for transactions
- Configured Supabase backend

### Clone and Install

```bash
git clone https://github.com/Mai1sha/Blockchain-project.git
cd Blockchain-project
npm ci
cd blockchain_folder_2
npm ci
```

### Environment Configuration

Create the frontend environment file:

```bash
cp .env.example .env.local
```

Configure the Supabase connection:

```dotenv
NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLISHABLE_KEY
```

The root `.env.example` provides configuration variables for authorized contract deployment and network scripts.

Private deployment keys are not required for normal frontend usage.

Never commit `.env`, `.env.local`, private wallet keys, or Supabase service-role keys.

### Supabase Backend

The existing Supabase deployment can be reused with the correct frontend environment variables.

For a new backend deployment, apply the migrations in `supabase/migrations/` and deploy the `job-board` Edge Function.

Detailed instructions are available in [supabase/README.md](supabase/README.md).

### Run Locally

From `blockchain_folder_2/`:

```bash
npm run dev
```

Open http://localhost:3000.

The frontend runs locally while communicating with the existing DIDLab smart contracts and Supabase backend. A local Hardhat blockchain is not required.

### MetaMask Network Configuration

| Parameter | Value |
|---|---|
| Network Name | DIDLab |
| RPC URL | https://eth.didlab.org |
| Chain ID | 252501 |
| Currency Symbol | TRUST |
| Explorer | https://explorer.didlab.org |

## 7. Application Workflow

### Provider Verification

1. Connect MetaMask and sign in as a provider.
2. Submit a KYC application.
3. An authorized verifier reviews the application.
4. The verifier records the approved verification on-chain.
5. The provider's verification status becomes available through the registry.

### Job Posting and Hiring

1. A client posts a job.
2. Eligible providers submit bids.
3. The client reviews bids and selects a provider.
4. The client creates and funds an engagement.

Clients can also directly hire a verified provider using their wallet address.

### Engagement Lifecycle

```text
Create and Fund Engagement
            |
     Provider Accepts
            |
     Provider Delivers
            |
      Client Approves
            |
    Engagement Completed
            |
     Provider Withdraws
```

The client deposits the agreed service payment when creating the engagement. Upon successful completion, the provider can withdraw the payment.

The client does not pay the service amount twice. Blockchain gas fees are separate from the agreed payment.

The dashboard's escrow balance represents the total TRUST held by the smart contract across engagements, not the connected user's wallet balance.

## 8. Testing

### Smart Contract Tests

From the repository root:

```bash
npx hardhat compile
npx hardhat test
```

The documented Checkpoint 2 baseline contains 44 passing tests.

| Test Suite | Passing Tests (CP2) |
|---|---:|
| ProviderVerify | 12 |
| EngagementEscrow | 28 |
| ProjectAnchor | 4 |
| Total | 44 |

Tests cover access control, provider eligibility, engagement lifecycle, payment settlement, refunds, invalid inputs, and unauthorized operations.

### Backend Tests

Backend rule tests and end-to-end tests are located in:

```text
supabase/functions/job-board/
supabase/tests/e2e/
```

See [supabase/README.md](supabase/README.md) for execution instructions.

### Frontend Build

```bash
cd blockchain_folder_2
npm run build
```

Final release validation includes wallet authentication, provider verification, job posting, bidding, engagement funding, delivery, approval, withdrawal, and failure-path testing.

Test results and blockchain transaction evidence are maintained in the cumulative project report and `docs/evidence/`.

## 9. Deployment and Operational Runbook

### Frontend Deployment

From the repository root:

```bash
cd blockchain_folder_2
npm ci
npm run build
```

The static website is generated in `blockchain_folder_2/out/`.

Create a deployment ZIP:

```bash
cd out
zip -r ../serviceportal-release.zip .
```

Upload and extract the generated website into the DIDLab website directory (`/srv/www`). Ensure `index.html` and `_next/` are located at the website root.

Verify the deployment at https://teamms.didlab.org.

### Troubleshooting and Recovery

| Issue | Recovery |
|---|---|
| Wallet connection fails | Check MetaMask and the selected wallet account. |
| Incorrect network | Switch to DIDLab, chain ID 252501. |
| Blockchain reads fail | Check RPC availability and contract addresses. |
| Transaction fails | Check permissions, engagement state, deadlines, and available TRUST. |
| Authentication or marketplace fails | Verify Supabase configuration, migrations, and Edge Function logs. |
| Frontend deployment fails | Verify build output, hosting directory, and environment variables. |

For backend-specific recovery, refer to [supabase/README.md](supabase/README.md).

If a frontend release fails, restore the previous working static build. Frontend rollback does not reverse blockchain transactions or reset existing contract state.

## 10. Security and Known Limitations

### Security

- Role-based smart contract access control.
- Wallet-based transaction authorization.
- Provider eligibility checks.
- Engagement state-transition restrictions.
- Reentrancy protection and pull-based withdrawals.
- Wallet-signature authentication and backend session validation.
- Separation of sensitive off-chain data from public blockchain records.

### Known Limitations

- The application operates on an educational blockchain network.
- Users require a compatible wallet and sufficient TRUST for transactions.
- Provider verification depends on authorized human verifiers.
- Blockchain cannot independently determine service quality.
- Off-chain functionality depends on Supabase availability.
- Advanced dispute resolution, messaging, and reputation systems are outside the current scope.
- Production-scale performance and independent security auditing require further evaluation.

### Security Review (Guided Lab 3)

The full review is in [`docs/SECURITY_REVIEW.md`](docs/SECURITY_REVIEW.md): scope, method, findings, the verified AI audit, fixes, residual risk and key management.

**This branch (`security-audit-sadia`) differs from what is deployed.** It adds three small fixes to `ProviderVerify.sol` (zero credential hash rejected, expiry capped at 366 days, explicit `IProviderRegistry` interface). They were tested but **not redeployed**; the contracts at the addresses in Section 4 are unchanged. See Section 5 of the review for why.

Run the full suite on this branch with `npx hardhat test` (97 passing), including:

| Suite | Tests |
|---|---:|
| `test/adversarial.test.js`: role boundaries, hostile inputs, deadline boundaries, documented findings | 25 |
| `test/ai-verification.test.js`: checks of the AI audit's claims | 5 |
| `test/attack.test.js`, `test/safevault.test.js`: lab teaching contracts (never deployed) | 6 |

## 11. Team Contributions

| Team Member | Responsibilities |
|---|---|
| Sadia Alam (S2adia) | Provider verification contract and tests, wallet integration, DIDLab connectivity, KYC, authentication, frontend navigation, and deployment. |
| Maisha Islam (Mai1sha) | Engagement escrow contract and tests, engagement lifecycle, job board, bidding, backend integration, and testing. |
| Both | Project planning, architecture, integration, documentation, testing, and evidence collection. |
