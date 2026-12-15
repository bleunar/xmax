# Architecture

One Worker serves everything. Static files in `public/` are served by Workers Static Assets. Anything that isn't a file goes to `src/index.js`.

```
Browser ──► Cloudflare edge
              ├─ /controller           static page (Access login required)
              ├─ /controller/api/*     Worker → Access JWT check → D1 / Gmail SMTP
              ├─ /gift/<token>         Worker → serves public/gift.html
              └─ /api/gift/<token>     Worker → D1 (public, token is the secret)
```

## Routes

### Public

| Method & path | Purpose |
|---|---|
| `GET /gift/<token>` | Reveal page (HTML) |
| `GET /api/gift/<token>` | `{ giver, nickname, name, theme, photo, event }`, or 404 if the token is unknown or was reset. `photo` is a URL or `null`, and `event` is `{ venue, date, time, min_price, currency }` |
| `GET /api/gift/<token>/photo` | The JPEG of the person this token's owner drew. 404 if none. Nobody else's photo is reachable |
| `GET /api/gift/demo` | Fixed demo data, used by the test email |
| `GET /join/<token>` | Invitation page (HTML) |
| `GET /api/join/<token>` | `{ name, nickname, status, closed, allow_nickname, allow_photo, event }`, or 404. `demo` returns sample data |
| `POST /api/join/<token>` | `{ response: "yes" \| "no", nickname? }`. First answer only. 409 once answered or once a draw exists |
| `PUT /api/join/<token>/photo` | Raw JPEG body. Only if the admin allowed photos, sign-ups are open and the person hasn't declined |
| `POST /api/gift/<token>/opened` | Marks the assignment opened. Only counts after it was sent. Returns 204 |

### Controller (Access JWT required)

Every call returns the full state on success: `{ participants, themes, exclusions, assignments, locked, warnings }`. Errors are `{ error }` with status 400 (bad input), 403 (no valid Access token), 409 (locked, or send blocked by warnings), 500 or 502.

| Method & path | Body | Notes |
|---|---|---|
| `GET state` | | |
| `POST participants` | `{ name, nickname, email, rsvp? }` | Email is unique and case-insensitive. `rsvp: "pending"` waits for an invitation answer. Without it the person is confirmed. Nickname may be empty for a pending person when invitees may choose theirs |
| `PUT rsvp/<id>` | `{ status, nickname? }` | Admin override: `pending` (reopen), `confirmed` or `declined`. Confirming needs a nickname |
| `PUT settings` | `{ allow_nickname, allow_photo }` | What invitees may do on the join page |
| `POST invite` | `{ remind? }` | Emails invitations (people not yet invited), or reminders (invited, no answer). Refused while a draw exists |
| `PUT participants/<id>` | `{ name }` | Renames. Allowed after sending, and keeps the staged draw |
| `DELETE participants/<id>` | | Also removes their exclusions |
| `PUT event` | `{ venue, date, time?, min_price }` | Any field may be empty while saving. `send` is refused until venue, date and price are set. Allowed after sending |
| `PUT photos/<id>` | raw `image/jpeg` body | At most 300 KB, checked by magic bytes. Allowed after sending |
| `GET photos/<id>` / `DELETE photos/<id>` | | |
| `POST themes` | `{ label }` | |
| `DELETE themes/<id>` | | |
| `POST exclusions` | `{ a, b }` | Participant ids, order doesn't matter |
| `DELETE exclusions/<a>/<b>` | | Ids as listed in state (`a < b`) |
| `POST stage` | `{ mode: "random" \| "cycle" }` | Replaces the staged draw |
| `PUT assignments/<giverId>` | `{ receiver_id, theme_id }` | Manual override |
| `POST test-email` | | Sends a sample to `GMAIL_USER` |
| `POST send` | `{ force?: true }` | Sends every unsent assignment. 409 with `warnings` unless `force` |
| `POST reset` | | Deletes assignments, which unlocks setup and invalidates links |
| `POST wipe` | | Deletes everything |

The paths are relative to `/controller/api/`. Before anything is sent, setup routes (participants, themes, exclusions, stage, assignments) discard the staged draw. After something is sent, they return 409.

## Data model (D1)

See `migrations/0001_init.sql`.

- `participants(id, name, nickname, email UNIQUE, rsvp, invite_token UNIQUE, invited_at, responded_at, invite_error, sending_by, sending_at)`. `rsvp` is `pending`, `confirmed` or `declined`. Only confirmed people are drawn.
- `themes(id, label)`
- `exclusions(a, b)`: unordered pair stored as `a < b`
- `event(id = 1, venue, event_date, event_time, min_price)`: one row, the details shown on the last slide
- `photos(participant_id PK, data, updated_at)`: one JPEG per participant as base64 text, in its own table so listing participants never loads images
- `assignments(giver_id PK, receiver_id, theme_id, token UNIQUE, sent_at, send_error, opened_at, sending_by, sending_at)`: the last two are the send claim, see Email

The event state is derived, not stored:

- No assignments rows means **setting up**.
- Rows with no `sent_at` mean **staged**.
- Any `sent_at` means **locked**.

## The draw (`src/assign.js`)

- **Random**: shuffle the participants (Fisher–Yates) to get receivers, and accept the result if nobody draws themselves or an excluded partner.
- **Single cycle**: shuffle into a ring, where each person gives to the next, and accept the result if no adjacent pair is excluded.
- Both first try up to 2,000 random shuffles, which is uniform and instant when exclusions are loose. If none works, an exact search takes over: a bipartite matching for random mode, and a randomized depth-first search for a ring in single-cycle mode. "No valid draw exists" is therefore reliable, except for single-cycle with very large groups and extremely dense exclusions, where the ring search gives up after 200,000 steps.
- Themes are shuffled separately and given one per giver.
- `problems()` checks a staged draw for: self-assignment, excluded pairs, anyone receiving ≠ 1 gift, and duplicate themes. The controller shows these as warnings, and `send` requires `force` when there are any.

## Email (`src/smtp.js`)

- The client talks to `smtp.gmail.com:465` over implicit TLS, using Workers `connect()`: EHLO → AUTH PLAIN → one MAIL/RCPT/DATA per message → QUIT.
- All messages go over **one session**. A rejected recipient is recorded, followed by `RSET`, and the batch continues. If the connection drops, the rest stay unsent and **Retry unsent** picks them up.
- `onResult` writes each outcome to D1 right after each message, so progress survives a crash midway.
- Messages are `multipart/alternative` (plain text and simple inline-styled HTML), with UTF-8 bodies in base64 and an RFC 2047 encoded subject. Because of base64, no line can start with `.`, so no dot-stuffing is needed.
- **Send claim**: before sending, the Worker marks the unsent rows with a random claim id (`sending_by`, `sending_at`). A second simultaneous send claims nothing and gets 409, so nobody is emailed twice. The claim is released afterwards, and a claim older than 5 minutes counts as abandoned.
- The email contains only the link, not the theme or the person. The reveal happens on the page.

## Gift page (`public/gift.html`)

The page is one HTML file with no build step. It fetches `/api/gift/<token>` and fills its slides:

| Slide | Shows | Advances |
|---|---|---|
| Intro | The wrapped present: ribbon, bow, and a gift tag hanging from the ribbon | Waits for a tap, a click or → |
| Theme build-up | "Your gift has to be…" | After 3 s |
| Theme reveal | The theme | After 5 s |
| Person build-up | "…and it's going to…" | After 3 s |
| Person reveal | A polaroid with the receiver's photo, then their nickname and full name | After 8 s |
| Finale | The partner's photo (initials if none) beside a card with their nickname, name, the theme, venue, date and minimum price, then Replay | Last slide. Reports "opened" unless the URL ends in `#preview` |

Each slide's timing is its `data-dur` attribute in milliseconds, where `0` means wait for a tap. Taps on the left third go back, and taps elsewhere go forward. Snow, string lights and confetti are generated by small functions in the page script. They're hidden when the device asks for reduced motion.

## Partner reveal

The partner slide is a polaroid hanging on twine from the top of the screen. It drops in and swings, the photo "develops" from a dark blur to full colour, a gold ring and sparkles burst out, then the nickname drops in letter by letter and the full name rises beneath it. The photo is preloaded while the intro plays. With no photo (or a broken one) the same sequence plays over the person's initials. Reduced-motion users get the finished card straight away. On short landscape screens the photo sits beside the names.

The finale card repeats the photo, nickname and name, then the theme, and the event details. A blank detail is hidden. The currency symbol is the `CURRENCY` variable (default ₱).

## Security

- **Admin**: Cloudflare Access at the edge. The Worker also verifies the Access JWT (RS256 signature against the team's published keys, plus audience, issuer and expiry). A misconfigured Access policy therefore fails closed, returning 403 for every API call. `workers_dev` and preview URLs are off, so the custom domain is the only way in.
- **Invitation links**: each person's `invite_token` is a `crypto.randomUUID()`. It only reads and writes that one person's row: their name, answer, nickname and photo. Answers are final and refused once any draw exists, so someone can't change the participant list behind the admin's back. A double click or a second tab can't double-send invitations, because a run claims its rows first, like `send` does.
- **Gift links**: `crypto.randomUUID()` gives 122 random bits. The link alone grants access, so treat it like a password. Reset invalidates all links.
- **Headers**: every response carries `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `nosniff` and a Content-Security-Policy (same origin only). Static files get them from `public/_headers`, Worker responses from `src/index.js`.
- **Local bypass**: `DEV_NO_AUTH=true` only works on requests without a `cf-ray` header. Cloudflare adds that header to every real request, so the flag does nothing in production.
- **Errors**: unexpected server errors return a generic message and are logged, not sent to the browser.
- **Photos**: uploaded as raw JPEG, shrunk in the browser (which also strips EXIF/GPS data), checked server-side, and served only through the giver's token with `Cache-Control: private`. Admins can see all of them in the controller.
- **Input**: ids in paths must be numeric, assignment overrides must reference real people and themes, and names (80), emails (254) and themes (120) have length limits. Emails are validated, with no whitespace or angle brackets, which also blocks SMTP header and command injection. The HTML email escapes names. Both pages render user data with `textContent` only.
- **Secrets**: `GMAIL_USER` and `GMAIL_APP_PASSWORD` are Worker secrets, and nothing sensitive is in the repo.
- The gift page sets `noindex`.

## Known limits

- **Gmail** caps daily sending (roughly 500 per day for a personal account). That's far more than one exchange needs. Very large groups would need batching or an email API.
- **A dropped connection can cause one duplicate.** If the SMTP connection dies after Gmail accepted a message but before the reply arrived, that person shows as failed and **Retry unsent** emails them again.
- **Opened is client-reported**: anyone holding a link can mark it opened.
- **One event at a time**: run **Delete all data** between exchanges.
- **No edit-in-place** for participants or themes: remove and add again.
- **Opened** relies on the reveal reaching its last slide. A participant who closes the page early shows as Sent.
