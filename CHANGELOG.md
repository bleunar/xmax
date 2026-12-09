# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Changed

- The gift reveal fills the whole screen instead of a phone-sized card. Type, spacing and layout scale with the viewport, from phones in portrait or landscape to tablets and wide desktops, and respect notches and safe areas.
- On wide screens the final slide puts the schemer and the summary card side by side. On portrait screens they stack.
- The hint reads "Tap to continue" on touch devices and "Click or press → to continue" with a mouse.

### Added

- Scheming finale: a big wobbling 😏 rubbing its hands (🫱🫲) next to the summary card, over endless falling snow. Snow is hidden when reduced motion is on.
- Custom finale images: drop images into `public/img/schemers/` (PNG, GIF, WebP, JPG or SVG). Each time the finale shows, one is picked at random and replaces the emoji, framed as a wobbling sticker. `scripts/schemers.mjs` lists the folder at dev and deploy time. With an empty folder, the page falls back to the emoji.

### Fixed

- Long nicknames no longer break in the middle of a word on the letter-by-letter slide.

## [0.1.0] - 2026-12-10

First version.

### Added

- Cloudflare Worker with D1 storage, serving the controller, the gift page and their APIs.
- Controller (`/controller`):
  - Participants with name, nickname and email.
  - Gift themes, which must match the participant count.
  - Exclusion pairs.
- Two draw modes: random (no self-assignment) and single cycle. Both respect exclusions.
- Staged draws with manual override. Rule breaks show as warnings, and sending asks for confirmation.
- Gmail SMTP sending over Workers TCP sockets in one session, with per-recipient status and "Retry unsent".
- "Send test email to me", linking to a demo reveal.
- Setup locks once anything is sent. "Reset draw" invalidates all links, and "Delete all data" removes everything.
- Spotify Wrapped–style reveal page (`/gift/<token>`) with story progress bars, tap and keyboard navigation, confetti, and reduced-motion support.
- "Opened" tracking, set when a participant finishes their reveal. Admin previews don't count.
- Cloudflare Access protection for the controller, with the Worker verifying the Access JWT. `workers.dev` and preview URLs are disabled.
- Self-check (`npm test`) for the draw, the rule checks and the SMTP client.
- Documentation: README, setup, admin guide, architecture.
