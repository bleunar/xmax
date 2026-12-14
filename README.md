# xchange 🎁

A small gift exchange (Secret Santa) app that runs entirely on Cloudflare.

An admin lists the participants and a set of gift themes ("something red", "something small", …) and draws who gives to whom. Then they email everyone a private link. Each link opens a full-screen, story-style Christmas reveal: a wrapped present that unwraps into the giver's theme, then the nickname of the person they're buying for.

- **Controller** (`/controller`): an admin-only dashboard behind Cloudflare Access. Invite people by email and see who is joining, manage participants (with photos), themes, exclusions and the event details (venue, date, minimum price), draw (random or one big loop), adjust assignments, then send and track who has opened their reveal.
- **Invitation page** (`/join/<token>`): a private link per person to answer "are you joining?", and optionally choose a nickname and add a photo.
- **Gift page** (`/gift/<token>`): one unguessable link per participant. It works on every visit, on phones, tablets and desktops.

**Setting it up?** Follow [docs/setup.md](docs/setup.md). It goes from zero to a deployed app in 8 steps, with a checklist and troubleshooting.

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

Requires Node 22.15+. The self-check uses Node's built-in SQLite, and `npm run deploy` runs it first.

```sh
npm install
cp .dev.vars.example .dev.vars   # DEV_NO_AUTH=true skips Access locally
npm run dev                       # applies D1 migrations locally, starts wrangler dev
```

Open <http://localhost:8787/controller>. To try the reveal without any data, open <http://localhost:8787/gift/demo>.

Sending email locally needs real `GMAIL_USER` and `GMAIL_APP_PASSWORD` values in `.dev.vars`.

```sh
npm test
```

The self-check covers:

- the draw: random and single cycle, with exclusions;
- the rule checks behind the warnings;
- the SMTP client, against a scripted fake server;
- the Access login check, with real signed tokens: valid, wrong audience, wrong issuer, expired, foreign key, `alg: none`, tampered claims and key rotation.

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
public/img/schemers/  Unused: the page no longer shows these (safe to delete)
scripts/schemers.mjs  Lists that folder at dev/deploy time (unused)
migrations/           D1 schema
test.js               Self-check: node test.js
```
