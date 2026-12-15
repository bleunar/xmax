# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Security

- Every response carries `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `nosniff` and a same-origin Content-Security-Policy.
- `DEV_NO_AUTH=true` is ignored on real Cloudflare requests (the ones carrying `cf-ray`), and the Access check also rejects tokens that are not valid yet (`nbf`).
- Unexpected server errors no longer send their message to the browser, except to a verified admin in the controller. The admin still sees the real reason, such as Gmail refusing the app password.

### Changed

- The invitation email is redesigned: a plain white card with a red top edge, a short greeting, one "Open my assignment" button and a copyable fallback link. It has no emoji, and neither does the subject ("Your gift exchange assignment").
- The final slide shows the partner's photo (their initials if they have none) instead of a random image or the scheming emoji. The card no longer repeats the photo or the "Your person" label. It starts with their nickname and name, and the Venue, Date and Minimum gift price labels have no emoji.
- The random finale images are no longer used. `public/img/schemers/` and `scripts/schemers.mjs` are left in place but do nothing useful, and the folder can be deleted.

- The controller is simpler and dark-only. It has no emoji, no light theme and no separate step bar:
  - one narrow column of five numbered steps (Participants, Gift themes, Event details, Draw, Send), where each number turns green when done and amber when it needs attention;
  - exclusions moved into the Draw step, where they belong;
  - plain text instead of icons and colored pills: a colored dot and a word for each status, "Remove" and "Remove photo" links, and a small x on theme and exclusion tags;
  - the Reset and Delete buttons are in their own section at the bottom, each with a one-line explanation;
  - on phones each assignment stacks into its own block.
- The partner reveal is a polaroid that drops in on twine, with the photo developing from a blur, a gold ring and sparkle burst, then the nickname and the full name. It falls back to initials without a photo and adapts to phones, landscape phones and wide screens. The slide now lasts 8 s.
- The finale card shows the partner's photo, nickname and full name above the theme, with the venue, date and minimum price below.
- The gift reveal fills the whole screen instead of a phone-sized card. Type, spacing and layout scale with the viewport, from phones in portrait or landscape to tablets and wide desktops, and respect notches and safe areas.
- On wide screens the final slide puts the schemer and the summary card side by side. On portrait screens they stack.
- The first slide is now a wrapped present instead of a Wrapped-style intro:
  - red polka-dot wrapping paper with falling snow;
  - a gold ribbon that ties itself across the screen, with a bow that pops in and shakes every few seconds;
  - a gift tag hanging from the ribbon on red-and-white twine, centred on screen. It settles in with a damped swing, then keeps swaying from the knot.
- The intro no longer auto-advances. It waits for a tap, a click or the → key.
- Each reveal is split into a build-up slide and the reveal itself: "Your gift has to be…" (3 s), then the theme (5 s); "…and it's going to…" (3 s), then the nickname (5 s). Durations are set per slide with `data-dur`; `0` waits for a tap.
- Every slide is Christmas-themed, matching the intro:
  - build-up slides are a night sky (evergreen, then deep red) with twinkling string lights and animated gold dots;
  - the theme is revealed on green tartan paper and the nickname on red striped paper, in cream lettering with gold labels;
  - the finale is an evergreen night with string lights, and the summary is a cream gift card with a gold ribbon edge;
  - confetti and the Replay button use the same red, green, gold and cream palette, and snow falls on every slide.
- The demo reveal (`/gift/demo`) is addressed to "You".
- The controller is laid out as a dashboard:
  - a header with a status badge and a Participants → Themes → Draw → Send step tracker, with ✓ for done steps and ! for steps that need attention;
  - cards for each section, with participants beside themes and exclusions on wide screens;
  - themes and exclusions as removable chips;
  - a Random / Single cycle switch with a one-line explanation;
  - colored status badges and sent / opened / failed totals for the draw;
  - Reset and Delete in a separate danger zone;
  - messages as a dismissible toast at the top of the screen;
  - empty states, light and dark themes, and phone layouts where each assignment stacks into its own card.
- The second exclusion picker defaults to a different person than the first.
- The invitation email matches the reveal: red and gold instead of purple and green, with an "Unwrap my assignment" button.
- The setup guide is a step-by-step walkthrough. It adds a prerequisites checklist, a post-deploy checklist with a rehearsal run, and a troubleshooting table. Secrets are now set after the first deploy, so `wrangler secret put` always finds the Worker.
- `npm run deploy` runs `npm test` first and stops if it fails.
- `npm test` also covers the controller and gift API against a real SQLite database with the migrations, concurrent sends, dense draws and the response headers. It needs Node 22.15 or newer.

### Added

- Participants can be renamed from the controller (**Rename** next to their name). It works at any time, even after sending, and keeps the draw.
- Invitations. Add people by name and email and press **Send invitations**. Each person gets a private link to a short page (`/join/<token>`) where they answer yes or no, in the same Christmas style as the reveal. Only people who say yes are drawn.
  - Each person shows their answer in the controller (not invited yet, invited, confirmed, declined). **Send invitations** and **Remind** email only the right people, with the same protection against double-sending as the assignment emails.
  - Answers are final for the invitee. The admin can confirm, decline or reopen anyone, and gets a nickname prompt when confirming someone without one.
  - Drawing is refused while anyone is still waiting. Answers and invitations close once a draw exists. Themes are counted against confirmed people only.
  - Two settings, both off by default: let invitees choose their own nickname, and let them upload their own photo.
  - People added with *Already confirmed* skip the invitation and go straight into the draw, so existing exchanges work as before. Migration `0004_rsvp.sql` marks everyone already in the database as confirmed.

- Event details (venue, date, optional time, minimum gift price): a new card in the controller, a new **Event** step, and a block on the last slide of every reveal. Sending is blocked until venue, date and price are set. They can be edited after sending.
- A photo for each participant. Upload one from the participants table (the browser crops, shrinks and strips location data), and it is shown to their giver in the reveal. Only the giver's own link can load it. Migration `0003_event_photos.sql`.
- `CURRENCY` variable in `wrangler.jsonc` (default ₱) for the minimum price.
- `npm test` now also checks the Cloudflare Access login with real RS256-signed tokens: a valid token is accepted, and the wrong audience, wrong issuer, an expired token, a foreign key, `alg: none` and tampered claims are rejected. An unknown key id triggers one key refetch.
- Scheming finale: a big wobbling 😏 rubbing its hands (🫱🫲) next to the summary card, over endless falling snow. Snow is hidden when reduced motion is on.
- Custom finale images: drop images into `public/img/schemers/` (PNG, GIF, WebP, JPG or SVG). One is picked at random per page load and replaces the emoji, framed as a wobbling sticker. Next, Replay and the arrow keys keep the same image; only a refresh reshuffles. `scripts/schemers.mjs` lists the folder at dev and deploy time. With an empty folder, the page falls back to the emoji.

### Fixed

- Two simultaneous sends can no longer email anyone twice. A send claims its rows first (new migration `0002_send_claim.sql`), and the second one gets a 409.
- Draws no longer fail when a valid one exists but is rare, such as many dense exclusions. After 2,000 random tries an exact search takes over.
- Manual overrides check that the person and theme exist (400, or 404 for an unknown giver) instead of failing with a database error. Non-numeric ids are rejected, and names, emails and themes have length limits.
- Long nicknames no longer break in the middle of a word on the letter-by-letter slide.
- The gift tag no longer jumps when its entrance animation hands off to the looping swing. The swing now starts from the tag's resting angle and moves through the centre without pausing.
- Pressing Tab no longer outlines most of the screen. The full-screen tap areas now show a small ‹ or › button at the screen edge when focused with the keyboard.
- That ‹ / › button no longer pops up over the content on phones. Tapping or clicking the screen drops focus from the tap areas, so it only appears when you actually navigate with the keyboard.
- Error messages in the controller are readable in dark mode. They were white text on light pink.
- The controller again shows why sending failed, such as missing Gmail secrets or `SMTP: 535 …`, instead of "Something went wrong on the server.".
- On landscape phones, a partner without a photo shows their full initials. They were cropped ("GR" became "GI") because they were sized from the polaroid instead of the photo square.
- Event dates must be real calendar dates. "2026-02-31" used to be accepted and shown as 3 March.
- The date label on the final slide uses 📅, which shows on every system. 🗓 showed as an empty box on some.
- The docs ask for Node 22.15 or newer, which the self-check needs, instead of 20.6. `.node-version` pins Node 22 for Workers Builds.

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
