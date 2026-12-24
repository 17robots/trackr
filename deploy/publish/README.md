# Trackr Publish Host — Self-Hosted & Managed Cloud Kit

Run **Trackr Publish** (`trackr publish serve`) either as:
- **Self-Hosted (free & unrestricted by default):** Push public sites from your local Trackr Desktop or Mobile app to your own $5 VPS or homelab while keeping your private vault strictly local.
- **Managed Cloud (`--enforce-plans` / `TRACKR_ENFORCE_PLANS=1`):** Host `publish.trackr.app` with multi-tenant accounts, Free/Pro/Team site limits, and automatic custom-domain HTTPS via Caddy On-Demand TLS.

## Quick Self-Hosted Run (1 command)

```bash
./build/trackr publish serve /var/lib/trackr-publish/publish.db \
  --host 0.0.0.0 --port 7333 \
  --token "your-long-random-publish-token"
```

Then in Trackr Desktop/Web → **Page `⋯` → Publish & Share… → Hosting & Auto-Sync**:
- Set **Remote Publish Host** to `https://publish.yourdomain.com`
- Paste your token
- Leave **Auto-update** ON — every edit to a published page silently syncs only changed pages & referenced images!

## Managed Cloud with Custom Domains (Caddy On-Demand TLS)

1. Start `trackr publish serve` with `--allow-signup --enforce-plans`:
   ```bash
   ./build/trackr publish serve /var/lib/trackr-publish/publish.db \
     --host 127.0.0.1 --port 7333 --allow-signup --enforce-plans
   ```
2. Run Caddy with the included [`Caddyfile`](./Caddyfile). Caddy queries `GET http://127.0.0.1:7333/publish/v1/tls-allow?domain=...` before issuing any Let's Encrypt certificate, so only registered custom domains get automatic HTTPS.
3. Users point a single `CNAME` record (`wiki.example.com` → `publish.trackr.app`), and Trackr routes the custom domain directly to `/` with zero manual ops.
