<div align="center">
  <h1>Bedrock Forge</h1>
  <p><strong>Self-hosted WordPress &amp; Roots Bedrock operations platform</strong> — manage multi-server fleets, Composer updates, zero-agent SSH backups, security scans, uptime monitoring, and Git deployments from one dashboard.</p>
</div>

<div align="center">

[![CI](https://github.com/garamahq/bedrock-forge/actions/workflows/ci.yml/badge.svg)](https://github.com/garamahq/bedrock-forge/actions/workflows/ci.yml)
[![Node.js 22](https://img.shields.io/badge/node-22-brightgreen.svg)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/typescript-5-blue.svg)](https://www.typescriptlang.org/)
[![NestJS 11](https://img.shields.io/badge/nestjs-11-red.svg)](https://nestjs.com/)
[![React 19](https://img.shields.io/badge/react-19-61dafb.svg)](https://react.dev/)
[![Prisma 7](https://img.shields.io/badge/prisma-7-2D3748.svg)](https://www.prisma.io/)
[![Version](https://img.shields.io/github/v/release/garamahq/bedrock-forge?color=orange)](https://github.com/garamahq/bedrock-forge/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

</div>

---

## What It Is

Bedrock Forge is a single-tenant, self-hosted operations control plane for teams running **Roots Bedrock** and standard **WordPress** sites over SSH. Instead of installing persistent agents on managed servers, Forge executes verified, short-lived helper scripts and WP-CLI/Composer commands over a pooled SSH2/SFTP layer, streams step-by-step progress to the dashboard, and cleans up temporary files automatically.

---

## Core Capabilities

| Area | Capabilities |
| :--- | :--- |
| **Servers & SSH Runtime** | Encrypted per-server SSH keys (AES-256-GCM) with global fallback key, peer `known_hosts` TOFU/fingerprint pinning, vhost-aware `lsphp` binary discovery (`json`, `curl`, `zip`, `mysqli`), `sudo -u <owner>` WP-CLI isolation, and CyberPanel helpers. |
| **Clients, Projects & Envs** | Manage clients, projects, `production`/`staging`/`development` environments, root paths, backup paths, protected DB tables/post types, and verified WordPress DB credentials. |
| **Composer Updates & Sync** | Compare `composer.json` / `composer.lock` / disk state across environments, promote selective packages or full lockfiles (`sync:updates`), surface lockfile `content-hash`, disk drift, and unreachable custom repository diagnostics, and roll back safely (`--skip-install=1` on pre-install failures). |
| **Clone & Data Sync** | Clone/push databases and files across environments with mandatory pre-sync backups, serialization-safe PHP `search-replace`, protected table/CPT preservation, and post-import settings restoration. |
| **Backups & Restore** | Full, DB-only, files-only, and incremental `.tar.gz` backups streamed over SFTP to Google Drive via `rclone`, configurable schedules & retention pruning, and same-project cross-environment restore with atomic swap fallback. |
| **Plugins, Themes & Core** | Scan Composer/manual/GitHub-linked plugins and themes, install/update/remove/pin constraints, run scheduled plugin auto-updates with hybrid HTTP + WP-CLI health checks and automatic rollback, link manual plugins to GitHub, and update WordPress Core (`wp:core-update`) with active-job conflict guards. |
| **Git & Release Deploys** | Deploy branches, tags, or latest GitHub Releases via dashboard or webhook triggers with preflight checks (`git -c safe.directory='*'`, dirty-tree detection, disk & PHP/WP compatibility). |
| **Files, `.env` & Tools** | Safe `.env` editor with secret masking and environment comparison, scoped remote file browser, log tailing, archive uploads, maintenance mode, debug toggles, WP cron inspection, DB cleanup, and project notes. |
| **Security & Monitoring** | Scheduled server & WordPress security scans, baseline drift detection, hardening actions, HTTP/SSL/DNS/keyword uptime monitors with confirmation retries, and local/PageSpeed Lighthouse audits with trend charts. |
| **Billing & Platform Ops** | Hosting/support packages, invoice generation, Slack/Google Chat/Webhook notifications, weekly reports, `Cmd/K` global search, RBAC (`admin`, `manager`, `maintainer`, `client`), and full audit/job execution logs. |

---

## Architecture

```mermaid
flowchart LR
  User["Operator Browser"] -->|"HTTPS / WSS"| Web["web (Nginx + React 19 / Vite)"]
  Web -->|"/api/* & /ws"| API["forge API (NestJS 11)"]
  API -->|"Prisma 7"| PG[("PostgreSQL 16")]
  API <-->|"BullMQ / PubSub"| Redis[("Redis 7")]
  Worker["forge Worker (BullMQ)"] <-->|"Consume Jobs & Events"| Redis
  Worker -->|"Prisma 7"| PG
  API -->|"Sync SSH Probes"| SSH["RemoteExecutor (SSH2 Pool + SFTP)"]
  Worker -->|"Jobs + Helper PHP Scripts"| SSH
  SSH -->|"CyberPanel / OLS / Bedrock"| Targets["Managed WordPress Servers"]
  Worker -->|"rclone"| GDrive["Google Drive Backups"]
```

### Key Reliability & Safety Guarantees

- **Non-Destructive Rollbacks:** Pre-install Composer errors (DNS/repository outages or solver conflicts before package mutation) restore `composer.json`/`composer.lock` with `--skip-install=1`, preventing silent WordPress Core downgrades on disk.
- **Hybrid Health Auto-Rollback:** Scheduled updates and `sync:updates` verify target availability via both public HTTP checks and local WP-CLI/PHP autoloader probes, rolling back to a pre-update snapshot on failure.
- **Vhost-Matched PHP Execution:** Composer and WP-CLI commands resolve the site's LiteSpeed `lsphp` binary (validating `curl`, `zip`, `json`, `mysqli`) and run under the site Linux user (`sudo -u <owner>`) instead of minimal system `/usr/bin/php`.
- **Preflight & Concurrency Protection:** Per-environment Redis locks prevent overlapping mutating jobs, `wp:core-update` rejects duplicate active requests with `409 Conflict`, and preflight checks flag low disk space, dirty Git trees, unreachable Composer hosts, and disk-vs-lockfile drift before execution.
- **Zero-Agent SSH Hygiene:** Credentials are encrypted at rest with AES-256-GCM; temporary `my.cnf` files use `HOME=/nonexistent` isolation; helper PHP scripts are pushed on demand and cleaned up after execution.

---

## Monorepo Layout

| Path | Purpose |
| :--- | :--- |
| `apps/web` | React 19 + Vite dashboard, TanStack Query hooks, Zustand UI stores, Tailwind/shadcn UI, and Socket.IO client. |
| `apps/api` | NestJS 11 REST API (`Controller -> Service -> Repository`), JWT/TOTP MFA auth, RBAC guards, `class-validator` DTOs, and WebSocket gateway. |
| `apps/worker` | Standalone NestJS BullMQ worker runtime, job processors, and remote PHP helper scripts (`apps/worker/scripts/`). |
| `packages/shared` | Shared queue names, job types, Zod schemas, roles, WS events, and browser-safe remote runtime helpers. |
| `packages/remote-executor` | Pooled `ssh2` executor, SFTP streaming transfers, host-key pinning, and WordPress DB credential parser. |
| `prisma` | PostgreSQL schema, migrations, and seed scripts. |
| `docs` | Getting started, operator guides, architecture notes, and improvement plans. |

---

## Quick Start

**Prerequisites:** Docker Engine 24+, Docker Compose v2+, `curl`, `openssl`.

```bash
git clone https://github.com/garamahq/bedrock-forge.git
cd bedrock-forge
./install.sh
```

| Service URL | Purpose |
| :--- | :--- |
| `http://localhost:3002` | Web dashboard |
| `http://localhost:3001/health` | API health check |

Initial admin login created by `./install.sh`:
- **Email:** `admin@bedrockforge.local`
- **Password:** Randomly generated and printed once during installation (existing admin accounts are preserved on re-runs).

See [docs/getting-started/QUICK_START.md](docs/getting-started/QUICK_START.md) and [docs/guides/USAGE.md](docs/guides/USAGE.md) for onboarding your first server, project, and backup schedule.

---

## Development & Verification

```bash
pnpm install
./dev.sh
```

Run the full monorepo verification suite:

```bash
pnpm --filter @bedrock-forge/shared build
pnpm --filter @bedrock-forge/remote-executor build && pnpm --filter @bedrock-forge/remote-executor test
pnpm --filter @bedrock-forge/api lint && pnpm --filter @bedrock-forge/api test && pnpm --filter @bedrock-forge/api build
pnpm --filter @bedrock-forge/worker lint && pnpm --filter @bedrock-forge/worker test && pnpm --filter @bedrock-forge/worker build
pnpm --filter @bedrock-forge/web lint && pnpm --filter @bedrock-forge/web test && pnpm --filter @bedrock-forge/web build
```

---

## Production Deployment & Operations

```bash
./deploy.sh                  # build locally, stream Docker images via SSH, and deploy
./update.sh                  # rebuild/restart Forge and apply Prisma migrations
./restore.sh --help          # disaster recovery restore (crash or security breach mode)
./deploy.sh --cleanup-only   # prune unused remote images and old build cache safely
./reset.sh                   # destructive reset: wipes volumes and regenerates secrets
docker compose ps
docker compose logs -f forge
```

> **Backup Reminder:** Back up both **PostgreSQL data** and **`.env`** (`ENCRYPTION_KEY` is required to decrypt stored SSH keys, database passwords, and integration credentials).

---

## Documentation

| Document | Purpose |
| :--- | :--- |
| [Quick Start](docs/getting-started/QUICK_START.md) | First local install and first site workflow. |
| [Installation](docs/getting-started/INSTALLATION.md) | Docker setup, environment variables, ports, and reverse proxy notes. |
| [Usage Guide](docs/guides/USAGE.md) | Day-to-day operator workflows across the dashboard. |
| [Feature Guide](docs/guides/FEATURES.md) | Detailed feature map and safety guardrails. |
| [Deployment](docs/guides/DEPLOYMENT.md) | Remote deployment, updates, SSL, backup strategy, and rollback. |
| [Disaster Recovery](docs/runbooks/disaster-recovery.md) | Team runbook for restoring Forge after server crash or security breach. |
| [Development](docs/guides/DEVELOPMENT.md) | Module, worker processor, and frontend conventions. |
| [Architecture](docs/reference/ARCHITECTURE.md) | System design, queues, and security model. |
| [Improvement Roadmap](docs/reference/IMPROVEMENT_ROADMAP.md) | Prioritized reliability, security, and operational enhancements. |

---

## License

MIT — see [LICENSE](LICENSE) for details.
