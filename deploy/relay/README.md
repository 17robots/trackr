# Trackr Zero-Knowledge E2EE Sync Relay — D-Suite Deploy Kit

This folder contains ready-to-use configs for running `trackr relay` locally or on a production VPS using the 17robots D-suite (`draw`, `dam`, `desk`, `dial`, `door`).

## Local smoke run (zero cloud spend)

```bash
just build
./build/trackr relay serve /tmp/relay.db --host 127.0.0.1 --port 7332 --allow-signup
```

Or supervise it locally with `desk`:
```bash
mkdir -p ./.local-data/trackr-relay
desk up deploy/relay/desk.dcf
```

## Production launch checklist (when you're ready to host paid Trackr Sync)

1. **Secrets (`dial`):** Store `TRACKR_STRIPE_WEBHOOK_SECRET`, `TRACKR_RELAY_S3_ACCESS_KEY`, and `TRACKR_RELAY_S3_SECRET_KEY` in `dial` instead of plaintext `.env` files.
2. **Encrypted blob bucket (`dam`):** Point `TRACKR_RELAY_S3_ENDPOINT` + `TRACKR_RELAY_S3_BUCKET` at Cloudflare R2 (10 GB free, $0 egress) so attachments never fill the VPS disk.
3. **Container image (`draw`):** `draw build deploy/relay/draw.dcf` bakes the minimal Debian-slim + `trackr` image.
4. **Provision & deploy (`dam` + `desk` + `door`):** Provision a $5 VPS + DNS record with `dam`, supervise `trackr-relay` behind HTTPS edge ingress with `desk`, and access admin/CLI (`trackr relay user list|plan`) over `door` with no public SSH port.
5. **Stripe webhook:** Point Stripe's webhook endpoint at `https://<your-domain>/relay/v1/webhooks/stripe` for `checkout.session.completed`, `customer.subscription.updated`, and `customer.subscription.deleted` to auto-provision `pro` (10 GiB) vs `free` (500 MiB) accounts.
