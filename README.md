# xchange 🎁

A small gift exchange (Secret Santa) app that runs entirely on Cloudflare.

An admin lists the participants and a set of gift themes ("something red", "something small", …) and draws who gives to whom. Then they email everyone a private link. Each link opens a Spotify Wrapped–style reveal of the giver's theme and the nickname of the person they're buying for.

- **Controller** (`/controller`): admin-only, behind Cloudflare Access. Manage participants, themes and exclusions, draw and adjust assignments, then send.
- **Gift page** (`/gift/<token>`): one unguessable link per participant. It works on every visit.

## Stack

| Piece | Choice |
|---|---|
| Runtime | One Cloudflare Worker (API and static pages) |
| Database | Cloudflare D1 (SQLite) |
| Admin auth | Cloudflare Access, plus the Worker verifying the Access JWT |
| Email | Gmail SMTP (app password) over Workers TCP sockets |
| Deploy | Cloudflare Workers Builds from GitHub |
| Frontend | Plain HTML, CSS and JS. No framework, no build step |

The only dependency is `wrangler` (dev).

## Quick start (local)

Requires Node 20+.

```sh
npm install
cp .dev.vars.example .dev.vars   # DEV_NO_AUTH=true skips Access locally
npm run dev                       # applies D1 migrations locally, starts wrangler dev
```

Open <http://localhost:8787/controller>. To try the reveal without any data, open <http://localhost:8787/gift/demo>.

Sending email locally needs real `GMAIL_USER` and `GMAIL_APP_PASSWORD` values in `.dev.vars`.

```sh
npm test   # draw algorithm, rule checks and SMTP client, against a fake server
```

## Documentation

- [Setup and deployment](docs/setup.md): D1, Gmail, custom domain, Cloudflare Access, Workers Builds
- [Admin guide](docs/usage.md): running an exchange from start to finish
- [Architecture](docs/architecture.md): routes, data model, the draw, security, limits
- [Changelog](CHANGELOG.md)

## Project layout

```
src/index.js          Worker: routing, controller API, gift API, Access JWT check, emails
src/assign.js         Draw algorithm (random / single cycle) and rule checks
src/smtp.js           Minimal SMTP client (implicit TLS) and MIME builder
public/controller.html  Admin UI
public/gift.html      Reveal page
public/img/schemers/  Drop your own finale images here (random pick per reveal)
scripts/schemers.mjs  Lists that folder at dev/deploy time
migrations/           D1 schema
test.js               Self-check: node test.js
```
