# Setup and deployment

This is a one-time setup. You need a Cloudflare account with your domain on Cloudflare DNS, a Gmail account, and this repo on GitHub.

## 1. Log in and create the database

```sh
npm install
npx wrangler login
npx wrangler d1 create xchange
```

Copy the `database_id` it prints into `wrangler.jsonc` in place of `REPLACE_WITH_D1_ID`.

## 2. Choose the domain

In `wrangler.jsonc`, replace `gifts.example.com` with the hostname you want, such as `gifts.yourdomain.com`. Cloudflare creates the DNS record and certificate on the first deploy.

`workers_dev` and `preview_urls` are deliberately `false`. The custom domain is the only way in, and Cloudflare Access protects it. Don't turn them back on: a `*.workers.dev` URL would bypass Access. The Worker would still refuse controller API calls without a valid Access token, but the page itself would be exposed.

## 3. Gmail app password

1. Turn on 2-Step Verification for the Google account. App passwords require it.
2. Create an app password at <https://myaccount.google.com/apppasswords>.
3. Store both values as Worker secrets:

```sh
npx wrangler secret put GMAIL_USER          # you@gmail.com
npx wrangler secret put GMAIL_APP_PASSWORD  # the 16-character app password; spaces are fine
```

Mail goes out from this address, and participant replies land in its inbox.

To revoke access at any time, delete the app password in your Google account. The app then stops sending until you set a new one.

## 4. Cloudflare Access (protects `/controller`)

In the Cloudflare dashboard, go to **Zero Trust → Access → Applications → Add an application → Self-hosted**:

- **Domain**: your hostname from step 2, with **path** `controller*`. The `*` covers both the page `/controller` and the API under `/controller/api/`.
- **Policy**: Action *Allow*, Include *Emails*, and your email address. The login method can be the one-time PIN sent by email.

Save, then copy two values into `wrangler.jsonc` → `vars`:

- `ACCESS_AUD`: the application's **Application Audience (AUD) Tag**, shown in the application's settings.
- `ACCESS_TEAM_DOMAIN`: your team domain, such as `yourteam.cloudflareaccess.com`, shown in the Zero Trust settings.

The Worker checks the signature, audience, issuer and expiry of the `Cf-Access-Jwt-Assertion` token on every controller API call. If the controller page loads but every action says **Forbidden**, one of these two values is wrong, or the Access path doesn't cover `/controller/api/*`.

Leave `/gift/*` and `/api/gift/*` public. Participants don't log in.

## 5. First deploy

```sh
npm run deploy   # applies D1 migrations remotely, then runs wrangler deploy
```

Commit the edited `wrangler.jsonc`. It contains no secrets: the database ID, hostname and Access AUD are identifiers, not credentials.

## 6. Deploy from GitHub (Workers Builds)

In the Cloudflare dashboard, go to **Workers & Pages → xchange → Settings → Builds → Connect** and pick this repository.

- **Production branch**: `main`
- **Build command**: leave empty
- **Deploy command**: `npm run deploy`. This lists the custom finale images in `public/img/schemers/` and applies any new migrations before deploying. With plain `npx wrangler deploy`, the reveal falls back to the emoji finale.

Every push to `main` then deploys. Secrets set in step 3 persist across deploys.

If the build log shows a permissions error on `d1 migrations apply`, give the build's API token D1 edit permission. Alternatively, set the deploy command back to `npx wrangler deploy` and run `npx wrangler d1 migrations apply xchange --remote` yourself when a migration is added.

## 7. Check it works

1. Open `https://<your-host>/controller` and log in through Access.
2. Click **Send test email to me**. It sends a sample to `GMAIL_USER` that links to the demo reveal.
3. If that email arrives and the link opens the reveal, everything is wired up.

## Local development

```sh
cp .dev.vars.example .dev.vars
npm run dev
```

`.dev.vars` is gitignored. Setting `DEV_NO_AUTH=true` skips the Access check, so set it in `.dev.vars` only, never as a deployed variable. The local database lives in `.wrangler/` and is separate from production.
