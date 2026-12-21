# Hosting RateJar

RateJar runs as **one service**: the Express API, the keeper and price-relay loop, and the built web app, all on one HTTPS origin. Passkeys need HTTPS, and one origin means no CORS setup. The `Dockerfile` builds exactly that.

What the host needs:

| Need | Why |
| --- | --- |
| A Docker web service that stays running | The keeper triggers orders and the relays post signed prices every minute. A service that sleeps when idle stops both. |
| A persistent disk mounted at `/data` | SQLite (accounts, households, invites, signing requests) and the encrypted receipt blobs. Without one, every restart wipes them. |
| Secret environment variables | The Testnet signing keys, read at runtime. They are never baked into the image. |

Contract IDs and WASM hashes come from `deployments/testnet.json`, which is in the image, so no contract settings are needed.

## 1. Collect the secret values

```powershell
npm run deploy:env
```

This reads the Testnet keys from your local Stellar CLI keystore into `.env.deploy`, which is gitignored. It prints only the variable names. You paste the file into your host in step 2, then delete it. Every key is a **Testnet** key that controls test money only.

## 2a. Render (Blueprint)

1. Push the repo to GitHub.
2. In Render, go to **New → Blueprint** and pick the repo. Render reads `render.yaml`: one Docker web service, a 1 GB disk at `/data`, and a health check on `/api/health`.
3. When asked for the `sync: false` variables, paste the values from `.env.deploy`.
4. When the deploy finishes, open the `https://<name>.onrender.com` URL.

The blueprint uses the `starter` plan because Render attaches disks only to paid instances. A free instance would work for a quick look, but it sleeps after inactivity and forgets every account on restart.

## 2b. Railway

1. Create a **New Project** from your GitHub repo. Railway finds the `Dockerfile`.
2. Add a **Volume** to the service, mounted at `/data`.
3. Open **Variables → Raw Editor** and paste `.env.deploy`.
4. Under **Settings → Networking**, choose **Generate Domain**.

## 2c. Any other Docker host

```powershell
docker build -t ratejar .
```
```powershell
docker run --env-file .env.deploy -p 8787:8787 -v ratejar-data:/data ratejar
```

Put an HTTPS proxy (for example Caddy or the host's own TLS) in front of port 8787.

## 3. Check it

- `https://<your-host>/api/health` shows `"contractsConfigured": true`.
- On the landing page, **Explore the demo family**, then open the **Judge Playground** and run all six proofs.
- On a phone, go to **Create my account → Passkey wallet → Create**, then use Face ID, a fingerprint or the screen lock (see the passkey checklist in the README).

## Notes

- **Passkeys** are bound to the domain they were created on (the WebAuthn RP ID defaults to the page's own host). A passkey made on `localhost` won't work on the hosted URL, and one made on the hosted URL won't work on another domain. `VITE_PASSKEY_RP_ID` overrides this at build time, but leave it unset unless you serve RateJar from several subdomains.
- **Quick test accounts and post-quantum lock keys** live in each visitor's browser storage. Clearing site data loses them. That's fine on Testnet; it's disclosed in the README.
- **Demo controls** (simulated FX spikes, stale feed, receipt tampering) are on in the blueprint because the Judge Playground needs them. They only touch the shared demo family and are always badged as simulated.
- `ADMIN_API_TOKEN` protects merchant-link creation, crypto-shredding and manual keeper runs. The blueprint generates one.
