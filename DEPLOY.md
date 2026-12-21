# Hosting RateJar on free tiers

The same split as RateSniper, all on free plans:

| Piece | Host (free plan) | Why there |
| --- | --- | --- |
| Web app | **Vercel** | Static Vite build. `vercel.json` forwards `/api/*` to the API, so the browser sees one HTTPS origin (passkeys and sessions just work, no CORS). |
| API, keeper, price relays | **Render** (`render.yaml`) | Needs a process that keeps running. Vercel functions can't run the keeper loop or hold SQLite. |
| Data | **Supabase Storage** (one private bucket) | Render's free plan has no disk. The server keeps SQLite snapshots and the encrypted receipt files here and restores them on every start. |
| Staying awake | **GitHub Actions** (`.github/workflows/keep-awake.yml`) | Render's free plan sleeps after 15 idle minutes, which would pause the keeper. This workflow pings `/api/health` every 10 minutes. |

No step needs a credit card.

## 1. Supabase: one private bucket

1. Sign in at supabase.com and click **New project** (free plan). Pick any name, region and database password.
2. Open **Storage** and click **New bucket**. Name it `ratejar` and leave **Public bucket off**.
3. Open **Project Settings → API keys** (called **API** in some layouts) and copy two values:
   - the **Project URL**, like `https://abcd.supabase.co`;
   - the **service_role** secret key, which is secret: it goes only into Render.

## 2. Collect the Testnet keys

On your PC, in the repo:

```powershell
npm run deploy:env
```

This writes `.env.deploy`, which is gitignored and holds the Testnet signing keys from your Stellar CLI keystore. It prints only the names. Delete the file after step 4.

## 3. Push to GitHub

Commit and push as usual. Keep the repo **public**. GitHub Actions minutes are free and unlimited for public repos, while a private repo's 2,000 free minutes a month wouldn't cover a ping every 10 minutes.

## 4. Render: the API

1. At render.com, go to **New → Blueprint**, pick the RateJar repo, and click **Apply**. It creates `ratejar-api` on the **Free** plan.
2. When Render asks for the values marked `sync: false`, enter:
   - `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` from step 1;
   - every `..._SECRET_KEY` line from `.env.deploy`.

   You can also use the service's **Environment** tab later and add them with **Add from .env**.
3. Wait for the first deploy (about 3–5 minutes). Then open `https://ratejar-api.onrender.com/api/health`. It should show `"contractsConfigured": true`.

If Render gives the service a different URL (because the name was taken), change it in **two places**: the `destination` in `vercel.json`, and the URL in `.github/workflows/keep-awake.yml`. Then commit and push.

## 5. Vercel: the web app

1. At vercel.com, go to **Add New → Project** and import the RateJar repo.
2. Leave **Root Directory** as the repo root (`./`). `vercel.json` sets the install command, the build command and the `web/dist` output, so leave the framework and command overrides empty.
3. No environment variables are needed. Click **Deploy**.
4. Open the `https://<project>.vercel.app` URL.

## 6. Check it

- Open `https://<project>.vercel.app/api/health`, which goes through Vercel to Render. It should show the same JSON as step 4.
- Go to **Explore the demo family → Judge Playground → Run all 6**.
- On your phone, open the Vercel URL and run the passkey checklist in the README.
- In GitHub, open **Actions → keep-awake → Run workflow** once to check that it reaches the API.

## Free-plan limits (all disclosed)

- **Cold start.** If the API slept anyway, the first request takes up to about a minute. Vercel may give up first and show an error. Wait a moment and reload.
- **Last 30 seconds of writes.** Snapshots upload every 30 seconds and once more when Render stops the service normally. A hard crash can lose the writes since the last snapshot.
- **Free-plan rules change.** Render's free hours, Supabase's inactivity pause (the snapshots keep the project active) and GitHub's cron timing are the providers' rules. Check their current terms.
- **Passkeys belong to a domain.** A passkey made on `localhost` won't work on the Vercel URL. Make a new one on the hosted site.

## Other ways to host

The `Dockerfile` runs everything (API, keeper and the built web app) as one container with a disk at `/data`. That suits any Docker host with a persistent volume, but those are usually paid.
