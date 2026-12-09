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
| `GET /api/gift/<token>` | `{ giver, nickname, theme }`, or 404 if the token is unknown or was reset |
| `GET /api/gift/demo` | Fixed demo data, used by the test email |
| `POST /api/gift/<token>/opened` | Marks the assignment opened. Only counts after it was sent. Returns 204 |

### Controller (Access JWT required)

Every call returns the full state on success: `{ participants, themes, exclusions, assignments, locked, warnings }`. Errors are `{ error }` with status 400 (bad input), 403 (no valid Access token), 409 (locked, or send blocked by warnings), 500 or 502.

| Method & path | Body | Notes |
|---|---|---|
| `GET state` | | |
| `POST participants` | `{ name, nickname, email }` | Email is unique and case-insensitive |
| `DELETE participants/<id>` | | Also removes their exclusions |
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

- `participants(id, name, nickname, email UNIQUE)`
- `themes(id, label)`
- `exclusions(a, b)`: unordered pair stored as `a < b`
- `assignments(giver_id PK, receiver_id, theme_id, token UNIQUE, sent_at, send_error, opened_at)`

The event state is derived, not stored:

- No assignments rows means **setting up**.
- Rows with no `sent_at` mean **staged**.
- Any `sent_at` means **locked**.

## The draw (`src/assign.js`)

- **Random**: shuffle the participants (Fisher–Yates) to get receivers, and accept the result if nobody draws themselves or an excluded partner.
- **Single cycle**: shuffle into a ring, where each person gives to the next, and accept the result if no adjacent pair is excluded.
- Both retry up to 10,000 times, then report that no valid draw exists. This rejection sampling is instant for groups under about 50. Very dense exclusion lists could need a backtracking search instead.
- Themes are shuffled separately and given one per giver.
- `problems()` checks a staged draw for: self-assignment, excluded pairs, anyone receiving ≠ 1 gift, and duplicate themes. The controller shows these as warnings, and `send` requires `force` when there are any.

## Email (`src/smtp.js`)

- The client talks to `smtp.gmail.com:465` over implicit TLS, using Workers `connect()`: EHLO → AUTH PLAIN → one MAIL/RCPT/DATA per message → QUIT.
- All messages go over **one session**. A rejected recipient is recorded, followed by `RSET`, and the batch continues. If the connection drops, the rest stay unsent and **Retry unsent** picks them up.
- `onResult` writes each outcome to D1 right after each message, so progress survives a crash midway.
- Messages are `multipart/alternative` (plain text and simple inline-styled HTML), with UTF-8 bodies in base64 and an RFC 2047 encoded subject. Because of base64, no line can start with `.`, so no dot-stuffing is needed.
- The email contains only the link, not the theme or the person. The reveal happens on the page.

## Gift page (`public/gift.html`)

The page is one HTML file with no build step. It fetches `/api/gift/<token>` and fills its slides:

| Slide | Shows | Advances |
|---|---|---|
| Intro | The wrapped present: ribbon, bow, and a gift tag hanging from the ribbon | Waits for a tap, a click or → |
| Theme build-up | "Your gift has to be…" | After 3 s |
| Theme reveal | The theme | After 5 s |
| Person build-up | "…and it's going to…" | After 3 s |
| Person reveal | The receiver's nickname | After 5 s |
| Finale | The summary card, a finale image and Replay | Last slide. Reports "opened" unless the URL ends in `#preview` |

Each slide's timing is its `data-dur` attribute in milliseconds, where `0` means wait for a tap. Taps on the left third go back, and taps elsewhere go forward. Snow, string lights and confetti are generated by small functions in the page script. They're hidden when the device asks for reduced motion.

## Gift page finale images

Static assets can't be listed at runtime. Instead, `scripts/schemers.mjs` runs before `dev` and `deploy` and writes `public/img/schemers/index.json`, a JSON array of filenames. That file is gitignored and regenerated on every deploy.

The gift page fetches the list, preloads the images, and picks one at random once per page load. It's kept across Next, Replay and arrow keys, and repeated presses on the current slide are ignored. A missing or empty list keeps the emoji version.

## Security

- **Admin**: Cloudflare Access at the edge. The Worker also verifies the Access JWT (RS256 signature against the team's published keys, plus audience, issuer and expiry). A misconfigured Access policy therefore fails closed, returning 403 for every API call. `workers_dev` and preview URLs are off, so the custom domain is the only way in.
- **Gift links**: `crypto.randomUUID()` gives 122 random bits. The link alone grants access, so treat it like a password. Reset invalidates all links.
- **Input**: emails are validated, with no whitespace or angle brackets, which also blocks SMTP header and command injection. The HTML email escapes names. Both pages render user data with `textContent` only.
- **Secrets**: `GMAIL_USER` and `GMAIL_APP_PASSWORD` are Worker secrets, and nothing sensitive is in the repo.
- The gift page sets `noindex`.

## Known limits

- **Gmail** caps daily sending (roughly 500 per day for a personal account). That's far more than one exchange needs. Very large groups would need batching or an email API.
- **No server-side send lock**: two simultaneous **Send** requests could double-send. The UI blocks double clicks, and there is a single admin.
- **One event at a time**: run **Delete all data** between exchanges.
- **No edit-in-place** for participants or themes: remove and add again.
- **Opened** relies on the reveal reaching its last slide. A participant who closes the page early shows as Sent.
