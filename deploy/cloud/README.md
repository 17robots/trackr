# Trackr Cloud, Team & Enterprise — Hosted `trackr serve --vaults` Deploy Kit

Run managed Trackr Cloud workspaces (multi-tenant or dedicated per-Enterprise tenant container) with Stripe billing, plan quotas (`free` / `pro` / `team` / `enterprise`), and off-box Cloudflare R2 / S3 backups.

## Plan Tiers

| Tier | Price | Vaults / Owner | Members / Vault | Storage Quota | Extras |
|---|---|---|---|---|---|
| **Free** | `$0` | 2 | 3 | 500 MiB | Self-host unrestricted by default |
| **Pro** | `$8/mo` | 10 | 5 | 10 GiB | Full MCP, automations, nightly R2/S3 |
| **Team** | `$15/seat/mo` | 50 | 25 (or purchased seats) | 100 GiB | Shared workspaces, Activity Feed, Live Presence, webhooks |
| **Enterprise** | Custom | Unlimited | Unlimited | 1 TiB+ | Dedicated single-tenant container, custom domain, SLA |

## Multi-tenant Cloud launch checklist

1. **Build container (`draw`):**
   ```bash
   just build-web && just build
   draw build deploy/cloud/draw.dcf
   ```
2. **Configure secrets (`dial`):**
   - `TRACKR_STRIPE_WEBHOOK_SECRET` — enables `POST /api/v1/webhooks/stripe` (supports `metadata.plan = pro|team|enterprise` and `quantity` / `metadata.seats`).
   - `TRACKR_BACKUP_S3_ENDPOINT`, `TRACKR_BACKUP_S3_BUCKET`, `TRACKR_BACKUP_S3_ACCESS_KEY`, `TRACKR_BACKUP_S3_SECRET_KEY` — enables off-box R2/S3 snapshots (`POST /api/v1/server/backup-offbox`).
   - `TRACKR_ENFORCE_PLANS=1` — turns on strict vault & member quota enforcement (HTTP `402`).
3. **Run via `desk`:**
   ```bash
   desk up deploy/cloud/desk.dcf
   ```

## Dedicated Enterprise tenant (1 container per customer)

Each `trackr serve --vaults` instance uses only **~10–15 MB RAM**, so dedicated Enterprise customers can each run their own isolated container + persistent volume + custom subdomain (`acme.trackr.app`) with zero cross-tenant blast radius:

```bash
./build/trackr serve --vaults /var/lib/trackr-tenants/acme --host 0.0.0.0 --port 7331
```
