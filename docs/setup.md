# Setup and deployment

This is a one-time setup that takes about 30 minutes. At the end you will have:

- `https://<your-host>/controller`: the admin page. Only you can open it, after logging in through Cloudflare Access.
- `https://<your-host>/gift/<link>`: each participant's private reveal. No login is needed.
- Email sent from your Gmail address, and automatic deploys on every push to `main`.

## What you need

- [ ] A **Cloudflare account** (the free plan is enough) with a **domain whose DNS is on Cloudflare**.
- [ ] A **Google account** with Gmail and **2-Step Verification** turned on. App passwords require it.
- [ ] This repository on **GitHub**.
- [ ] **Node.js 22.15 or newer** and npm on your computer. `npm test` uses Node's built-in SQLite, and `npm run deploy` runs the tests before deploying.

## Overview

| Step | What | Where |
|---|---|---|
| 1 | Install and try it locally | Your computer |
| 2 | Create the database | Terminal |
| 3 | Choose the hostname | `wrangler.jsonc` |
| 4 | Protect `/controller` with Cloudflare Access | Cloudflare dashboard, then `wrangler.jsonc` |
| 5 | First deploy | Terminal |
| 6 | Gmail app password, stored as Worker secrets | Google account, then terminal |
| 7 | Deploy from GitHub on every push | Cloudflare dashboard |
| 8 | Check that everything works | Browser |

## 1. Install and try it locally

```sh
git clone https://github.com/<you>/<repo>.git xchange
cd xchange
npm install
cp .dev.vars.example .dev.vars
npm test        # self-check: draw, rule checks, SMTP client, Access login check
npm run dev     # local database + dev server on http://localhost:8787
```

Open <http://localhost:8787/controller> to manage an event, and <http://localhost:8787/gift/demo> to see the reveal.

`.dev.vars` holds local settings and is gitignored:

- `DEV_NO_AUTH=true` skips the Access login locally. **Never set it on the deployed Worker.**
- `GMAIL_USER` and `GMAIL_APP_PASSWORD` are only needed to send email locally. Fill them in after step 6, or leave the example values: everything except sending works without them.

The local database lives in `.wrangler/` and is separate from production.

## 2. Create the database

```sh
npx wrangler login
npx wrangler d1 create xchange
```

Copy the `database_id` it prints into `wrangler.jsonc`, in place of `REPLACE_WITH_D1_ID`. The binding itself (`DB`) is already configured. Only the id is missing.

## 3. Choose the hostname

In `wrangler.jsonc`, replace `gifts.example.com` with the hostname you want, such as `gifts.yourdomain.com`. It must be on a domain in your Cloudflare account, and nothing else may use that exact hostname yet. Cloudflare creates the DNS record and the certificate on the first deploy.

While you're in `wrangler.jsonc`, check `CURRENCY` under `vars`. It's the symbol shown before the minimum gift price on the reveal, and defaults to `₱`.

`workers_dev` and `preview_urls` are deliberately `false`, so the custom domain is the only way in and Access always sits in front of the controller. Don't turn them back on. A `*.workers.dev` URL would skip Access: the Worker would still refuse controller API calls without a valid Access token, but the page itself would be exposed.

## 4. Protect `/controller` with Cloudflare Access

In the Cloudflare dashboard, open **Zero Trust**. The first time, it asks you to pick a team name; the free plan covers up to 50 users. Then go to **Access → Applications → Add an application → Self-hosted**:

- **Application domain**: your hostname from step 3, with path `controller*`. The `*` covers both the page `/controller` and its API under `/controller/api/`.
- **Policy**: action *Allow*, include *Emails*, and your own email address. Add more addresses for co-organisers.
- **Login method**: *One-time PIN* is enough. Access emails you a code.

Save, then copy two values into `wrangler.jsonc` → `vars`:

- `ACCESS_AUD`: the application's **Application Audience (AUD) Tag**, shown in the application's settings.
- `ACCESS_TEAM_DOMAIN`: your team domain, such as `yourteam.cloudflareaccess.com`, shown in the Zero Trust settings. Leave out `https://`.

On every controller API call, the Worker checks the signature, audience, issuer and expiry of the Access token (`Cf-Access-Jwt-Assertion`). If either value is wrong, every action in the controller fails with **Forbidden**. That is safe, but it needs fixing (see [Troubleshooting](#troubleshooting)).

Leave `/gift/*` and `/api/gift/*` public. Participants don't log in.

## 5. First deploy

```sh
npm run deploy
```

This lists the finale images in `public/img/schemers/`, creates the tables in the production database, and deploys the Worker. Give the new hostname a minute or two for DNS and the certificate.

Then commit the edited `wrangler.jsonc` and push. It contains no secrets: the database id, hostname and AUD tag are identifiers, not credentials.

## 6. Gmail app password

1. Make sure 2-Step Verification is on: <https://myaccount.google.com/signinoptions/two-step-verification>.
2. Create an app password at <https://myaccount.google.com/apppasswords>. Name it something like "gift exchange". Google shows a 16-letter password once.
3. Store both values as Worker secrets. Each command prompts for the value, so it never lands in your shell history:

```sh
npx wrangler secret put GMAIL_USER          # you@gmail.com
npx wrangler secret put GMAIL_APP_PASSWORD  # the 16-letter app password; spaces are fine
```

Secrets take effect immediately and survive every later deploy. You can also manage them in the dashboard under **Workers & Pages → xchange → Settings → Variables and Secrets**.

Mail goes out from this address, and any replies land in its inbox. To cut the app off at any time, delete the app password in your Google account.

## 7. Deploy from GitHub (Workers Builds)

In the Cloudflare dashboard, go to **Workers & Pages → xchange → Settings → Builds → Connect** and pick this repository:

- **Production branch**: `main`
- **Build command**: leave empty
- **Deploy command**: `npm run deploy`

From then on, every push to `main` deploys, including new finale images and new database migrations. The build uses the Node version in `.node-version`, which is new enough for the self-check that runs before each deploy.

`npm run deploy` matters here. With plain `npx wrangler deploy`, the image list isn't generated, so the reveal falls back to the 😏 emoji, and new migrations aren't applied.

## 8. Check that everything works

Do these once after the first deploy:

- [ ] `https://<your-host>/gift/demo` shows the wrapped-present reveal, with a sample photo and event details on the last slide, without any login.
- [ ] In a private or incognito window, `https://<your-host>/controller` shows the **Cloudflare Access login**, not the controller.
- [ ] After logging in, the controller loads and the header says **Setting up**. Adding a participant works. If it says *Forbidden*, see Troubleshooting.
- [ ] **Send test email to me** says it was sent, the email arrives (check spam the first time), and its button opens the demo reveal.

Before the real event, run a **rehearsal**:

1. Add yourself twice, with two addresses you own (for example a work address and your Gmail), plus two themes. Give one of them a photo, and fill in the event details.
2. Draw, then **Send to everyone**. Both emails should arrive, and each link should show the right theme and nickname.
3. Watch one reveal to the end. Its status turns **Opened** in the controller.
4. Finish with **Delete all data**, so the real event starts clean.

## Updating

Push to `main` and Workers Builds deploys it. If a change adds a file to `migrations/`, `npm run deploy` applies it before the new code goes live.

To run a new exchange later, open the controller and use **Delete all data**, then start again. The setup above doesn't need repeating.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| Every controller action says **Forbidden** | `ACCESS_AUD` or `ACCESS_TEAM_DOMAIN` in `wrangler.jsonc` doesn't match the Access application, or the application's path doesn't cover `/controller/api/*` (use `controller*`). Fix the values, then redeploy: they're baked in at deploy time. |
| `/controller` opens **without** asking you to log in | The Access application doesn't match this hostname or path. Check the hostname spelling and the `controller*` path. The API still refuses everything, but fix it anyway. |
| `GMAIL_USER and GMAIL_APP_PASSWORD secrets are not set` | Step 6 isn't done for this Worker. Run both `wrangler secret put` commands. Locally, put the values in `.dev.vars` and restart `npm run dev`. |
| `SMTP: 535 … Username and Password not accepted` | The app password is wrong or was revoked, `GMAIL_USER` has a typo, or you used your normal Google password. Create a new app password and set the secret again. |
| A participant's status is **✕ Failed** with `550 …` | Gmail rejected that address, usually a typo. Click **Reset draw**, remove the person, add them again with the right address, then draw and send again. Everyone gets a new link. |
| Emails land in **spam** | Common the first time a personal Gmail sends the same message to several people. Tell everyone to check spam, and mark the first one as "Not spam". The rehearsal in step 8 shows this early. |
| `There are N participants but M themes` | Add or remove themes until both numbers match. The counter in the Themes card turns green. |
| `No valid draw exists with these exclusions` | Too many exclusions for the group size. With 3 people, a single exclusion already makes a draw impossible. Remove some. |
| A page or API call returns `no such table: participants` | The database has no tables yet. Run `npx wrangler d1 migrations apply xchange --remote` (production) or `npm run dev` (local). |
| Deploy fails because the hostname **already has DNS records** | Something else already uses that exact hostname. Delete its DNS record in the Cloudflare dashboard, or choose another hostname in step 3. |
| Deploy fails with `database_id` errors | `REPLACE_WITH_D1_ID` is still in `wrangler.jsonc`, or the id is from another account. Redo step 2. |
| Workers Builds log shows a permission error on `d1 migrations apply` | Give the build's API token D1 edit permission. Alternatively, set the deploy command to `npx wrangler deploy` and run `npx wrangler d1 migrations apply xchange --remote` yourself whenever a migration is added. |
| The finale shows the 😏 emoji instead of your images | The deploy didn't run `npm run deploy`, so `img/schemers/index.json` is missing. Locally, restart `npm run dev` after adding images. |
| `npm run dev` says the port is in use | Another dev server is still running. Stop it, or run `npx wrangler dev --port 8788`. |
