# Trackr Cloud, Teams & Enterprise — Hosting Kit

Run managed **Trackr Cloud** (multi-tenant), **Trackr Teams** (shared organizations, seat limits, team vault inheritance, email invites), and **Trackr Enterprise** (dedicated single-tenant container, enforced SSO/OIDC, immutable audit log + CSV export, signed offline license keys) from the exact same single `trackr` binary.

## Plan Tiers

| Tier | Price | Vaults / Owner | Members / Vault | Storage Quota | Key Features |
|---|---|---|---|---|---|
| **Free** | `$0` | 2 | 3 | 500 MiB | Local & self-hosted unrestricted by default |
| **Pro (Cloud)** | `$8/mo` | 10 | 5 | 10 GiB | Self-serve Stripe Checkout & Portal, MCP, automations, nightly R2/S3 |
| **Team** | `$15/seat/mo` | 50 | 25+ (scales w/ seats) | 100 GiB | Organizations (`/api/v1/orgs`), team vault inheritance, email invite links |
| **Enterprise** | Custom | Unlimited | Unlimited | 1 TiB+ | Enforced SSO (`sso_only`), immutable Audit Log + CSV export, dedicated container |

## Ready-to-Use Endpoints

- **Cloud Billing:** `GET /api/v1/plans`, `POST /api/v1/billing/checkout`, `POST /api/v1/billing/portal`, `POST /api/v1/webhooks/stripe`
- **Account Recovery & Invites:** `POST /api/v1/auth/forgot-password`, `POST /api/v1/auth/reset-password`, `POST /api/v1/users/:id/reset-link`, `POST /api/v1/invites` (auto-emails via Resend & returns `/?invite=<code>`)
- **Teams / Organizations:** `GET|POST /api/v1/orgs`, `GET|PATCH|DELETE /api/v1/orgs/:slug`, `POST|DELETE /api/v1/orgs/:slug/members`, `POST|DELETE /api/v1/orgs/:slug/vaults`
- **Enterprise Governance:** `GET /api/v1/audit`, `GET /api/v1/audit/export.csv`, `PATCH /api/v1/server/settings` (`allow_signup`, `enforce_plans`, `sso_only`), OIDC providers (`/api/v1/server/auth-providers`)

## Quick Deploy (VPS / Hetzner / AWS / Fly / `desk`)

1. Copy [`env.example`](./env.example) and fill in your domain, Stripe keys, Resend API key, and R2/S3 bucket credentials.
2. Start the server behind any TLS reverse proxy (Caddy, Nginx, Cloudflare Tunnel, or Fly):
   ```bash
   set -a && source .env && set +a
   trackr serve --vaults /var/lib/trackr-cloud/vaults --host 0.0.0.0 --port 7331 --allow-signup
   ```
3. Or build and run the OCI container with `draw` + `desk`:
   ```bash
   just build-web && just build
   draw build deploy/cloud/draw.dcf
   desk up deploy/cloud/desk.dcf
   ```

## Dedicated Enterprise Tenant

Because each `trackr serve --vaults` server uses only **~8–15 MB RAM** and stores each vault as an isolated `.trackr` SQLite file, Enterprise customers can each run their own single-tenant instance + custom domain (`acme.trackr.app`) with zero cross-tenant blast radius:

```bash
TRACKR_PUBLIC_URL=https://acme.trackr.app \
TRACKR_SSO_ONLY=1 \
TRACKR_ENTERPRISE_LICENSE="trlic_Acme Corp|250|2028-12-31|<sig>" \
trackr serve --vaults /var/lib/trackr-tenants/acme --host 0.0.0.0 --port 7331
```
