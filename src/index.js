import { connect } from 'cloudflare:sockets';
import { draw, problems, shuffle } from './assign.js';
import { sendAll } from './smtp.js';

const json = (data, status = 200) => Response.json(data, { status });
const fail = (error, status = 400) => json({ error }, status);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const MAX = { name: 80, nickname: 80, email: 254, label: 120 };
const MAX_PHOTO = 300 * 1024;
const DEMO = {
  giver: 'You', nickname: 'Mystery Elf', name: 'Juan Dela Cruz', theme: 'Something red',
  photo: '/api/gift/demo/photo',
  event: { venue: 'Casa de Santa, Main Street', date: '2026-12-20', time: '18:00', min_price: 500 },
};
// Real calendar dates only. Date.parse('2026-02-31') doesn't fail: it rolls over to March 3, so compare the round trip.
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s);
const eventReady = (e) => Boolean(e?.venue && e.event_date && e.min_price !== null && e.min_price !== undefined);
const text = (v) => String(v ?? '').trim();
const toB64 = (u8) => {
  let out = '';
  for (let i = 0; i < u8.length; i += 0x8000) out += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(out);
};
const jpeg = (data, version) => new Response(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)), {
  headers: { 'content-type': 'image/jpeg', 'cache-control': version ? 'private, max-age=86400' : 'private, no-cache' },
});

const SECURITY_HEADERS = {
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};

export default {
  async fetch(req, env) {
    const res = await route(req, env);
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
    return out;
  },
};

async function route(req, env) {
  const url = new URL(req.url);
  let admin = false;
  try {
    if (url.pathname.startsWith('/gift/')) return await env.ASSETS.fetch(new Request(new URL('/gift', url)));
    if (url.pathname.startsWith('/join/')) return await env.ASSETS.fetch(new Request(new URL('/join', url)));
    const g = url.pathname.match(/^\/api\/gift\/([\w-]+)(\/opened|\/photo)?$/);
    if (g) return await gift(env, req, g[1], g[2]);
    const j = url.pathname.match(/^\/api\/join\/([\w-]+)(\/photo)?$/);
    if (j) return await join(env, req, j[1], j[2]);
    if (url.pathname.startsWith('/controller/api/')) {
      if (!(admin = await isAdmin(req, env))) return fail('Forbidden', 403);
      return await controller(req, env, url);
    }
    return new Response('Not found', { status: 404 });
  } catch (e) {
    console.error(e);
    // A verified admin gets the real reason (such as Gmail refusing the app password), so setup problems
    // can be fixed. Everyone else gets a generic message, so internals never leak.
    return fail(admin ? e.message : 'Something went wrong on the server.', 500);
  }
}

async function gift(env, req, token, sub) {
  if (sub === '/opened') {
    if (req.method !== 'POST') return fail('Method not allowed', 405);
    // Only counts after the real send, so admin previews don't mark it opened.
    await env.DB.prepare(
      "UPDATE assignments SET opened_at = COALESCE(opened_at, datetime('now')) WHERE token = ? AND sent_at IS NOT NULL",
    ).bind(token).run();
    return new Response(null, { status: 204 });
  }
  if (sub === '/photo') {
    if (token === 'demo') return env.ASSETS.fetch(new Request(new URL('/img/demo-avatar.svg', req.url)));
    // The photo belongs to the receiver, and is only reachable through the giver's own token.
    const row = await env.DB.prepare(
      `SELECT ph.data, ph.updated_at FROM assignments a JOIN photos ph ON ph.participant_id = a.receiver_id WHERE a.token = ?`,
    ).bind(token).first();
    return row ? jpeg(row.data, row.updated_at) : fail('No photo', 404);
  }
  const currency = env.CURRENCY ?? '₱';
  if (token === 'demo') return json({ ...DEMO, event: { ...DEMO.event, currency } });
  const row = await env.DB.prepare(
    `SELECT g.name AS giver, r.nickname, r.name, t.label AS theme, ph.updated_at AS photo_v FROM assignments a
     JOIN participants g ON g.id = a.giver_id JOIN participants r ON r.id = a.receiver_id JOIN themes t ON t.id = a.theme_id
     LEFT JOIN photos ph ON ph.participant_id = r.id
     WHERE a.token = ?`,
  ).bind(token).first();
  if (!row) return fail('This gift link is not valid anymore.', 404);
  const e = (await env.DB.prepare('SELECT venue, event_date, event_time, min_price FROM event WHERE id = 1').first()) ?? {};
  const { photo_v, ...rest } = row;
  return json({
    ...rest,
    photo: photo_v ? `/api/gift/${token}/photo?v=${encodeURIComponent(photo_v)}` : null,
    event: { venue: e.venue ?? null, date: e.event_date ?? null, time: e.event_time ?? null, min_price: e.min_price ?? null, currency },
  });
}

// The join page: a person answers their invitation with their own private link. The link is the only credential,
// and it only ever touches that one person's row. Answers are final, and close once a draw exists.
const DEMO_JOIN = { name: 'Juan Dela Cruz', nickname: null, status: 'pending', closed: false, allow_nickname: true, allow_photo: true };
async function join(env, req, token, sub) {
  const db = env.DB;
  const currency = env.CURRENCY ?? '₱';
  const settings = await loadSettings(db);
  const e = (await db.prepare('SELECT venue, event_date, event_time, min_price FROM event WHERE id = 1').first()) ?? {};
  const event = { venue: e.venue ?? null, date: e.event_date ?? null, time: e.event_time ?? null, min_price: e.min_price ?? null, currency };
  if (token === 'demo') {
    if (req.method !== 'GET') return json({ ...DEMO_JOIN, ...settings, event, status: 'confirmed', nickname: 'Mystery Elf' });
    return json({ ...DEMO_JOIN, allow_nickname: true, allow_photo: true, event: { venue: 'Casa de Santa, Main Street', date: '2026-12-20', time: '18:00', min_price: 500, currency } });
  }
  const read = () => db.prepare('SELECT id, name, nickname, rsvp FROM participants WHERE invite_token = ?').bind(token).first();
  let p = await read();
  if (!p) return fail('This invitation link is not valid.', 404);
  const closed = Boolean(await db.prepare('SELECT 1 AS x FROM assignments LIMIT 1').first());
  const view = () => ({ name: p.name, nickname: p.nickname || null, status: p.rsvp, closed, ...settings, event });

  if (sub === '/photo') {
    if (req.method !== 'PUT') return fail('Method not allowed', 405);
    if (!settings.allow_photo || closed || p.rsvp === 'declined') return fail('A photo cannot be added right now.', 409);
    const bad = await savePhoto(db, p.id, req);
    return bad ?? new Response(null, { status: 204 });
  }
  if (req.method === 'POST') {
    const body = await req.json().catch(() => ({}));
    if (closed) return fail('Sign-ups are closed. Please contact the organizer.', 409);
    if (p.rsvp !== 'pending') return fail("You've already answered. Please contact the organizer if you need to change it.", 409);
    if (body.response !== 'yes' && body.response !== 'no') return fail('Please choose yes or no');
    const yes = body.response === 'yes';
    let nickname = p.nickname;
    if (yes) {
      if (settings.allow_nickname && text(body.nickname)) nickname = text(body.nickname);
      if (!nickname) return fail(settings.allow_nickname ? 'Please choose a nickname.' : 'The organizer has not set your nickname yet.');
      if (nickname.length > MAX.nickname) return fail(`Nicknames can be at most ${MAX.nickname} characters`);
    }
    const done = await db.prepare("UPDATE participants SET rsvp = ?, nickname = ?, responded_at = datetime('now') WHERE id = ? AND rsvp = 'pending'")
      .bind(yes ? 'confirmed' : 'declined', nickname ?? '', p.id).run();
    if (!done.meta.changes) return fail("You've already answered.", 409);
    p = await read();
    return json(view());
  }
  if (req.method !== 'GET') return fail('Method not allowed', 405);
  return json(view());
}

async function loadSettings(db) {
  const r = await db.prepare('SELECT allow_nickname, allow_photo FROM event WHERE id = 1').first();
  return { allow_nickname: Boolean(r?.allow_nickname), allow_photo: Boolean(r?.allow_photo) };
}

// Validates and stores a raw image/jpeg body (the browser resizes it first). Returns an error Response, or null.
async function savePhoto(db, pid, req) {
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length > MAX_PHOTO) return fail('That photo is too large', 413);
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return fail('Photos must be JPEG images');
  await db.prepare(
    `INSERT INTO photos (participant_id, data) VALUES (?, ?)
     ON CONFLICT (participant_id) DO UPDATE SET data = excluded.data, updated_at = datetime('now')`,
  ).bind(pid, toB64(bytes)).run();
  return null;
}

// Defense in depth behind Cloudflare Access: verify the Access JWT, so a gap in the
// Access policy does not expose participant data or the Gmail account.
const b64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const decode = (s) => JSON.parse(new TextDecoder().decode(b64url(s)));
let certs = null;

async function isAdmin(req, env) {
  // Cloudflare adds cf-ray to every real request, and clients cannot remove it. `wrangler dev` does not add it,
  // and rewrites the host to the route's custom domain, so the host cannot be used here. A stray DEV_NO_AUTH in
  // production therefore does nothing.
  if (env.DEV_NO_AUTH === 'true' && !req.headers.has('cf-ray')) return true;
  try {
    const [h, p, s] = (req.headers.get('Cf-Access-Jwt-Assertion') ?? '').split('.');
    const header = decode(h);
    const claims = decode(p);
    if (header.alg !== 'RS256') return false;
    if (claims.iss !== `https://${env.ACCESS_TEAM_DOMAIN}`) return false;
    if (![claims.aud].flat().includes(env.ACCESS_AUD) || !(claims.exp * 1000 > Date.now())) return false;
    if (claims.nbf && claims.nbf * 1000 > Date.now() + 60000) return false;
    const keys = async (fresh) => {
      if (fresh || !certs) certs = (await (await fetch(`https://${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`)).json()).keys;
      return certs.find((k) => k.kid === header.kid);
    };
    const jwk = (await keys(false)) ?? (await keys(true)); // refetch once in case keys rotated
    if (!jwk) return false;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64url(s), new TextEncoder().encode(`${h}.${p}`));
  } catch {
    return false;
  }
}

async function state(db) {
  const all = async (sql) => (await db.prepare(sql).all()).results;
  const [participants, themes, exclusions, assignments, event, settings] = await Promise.all([
    all(`SELECT p.*, ph.participant_id IS NOT NULL AS has_photo, ph.updated_at AS photo_v FROM participants p
         LEFT JOIN photos ph ON ph.participant_id = p.id ORDER BY p.name`),
    all('SELECT * FROM themes ORDER BY id'),
    all('SELECT a, b FROM exclusions'),
    all(`SELECT a.*, g.name AS giver_name, g.email, r.name AS receiver_name, r.nickname AS receiver_nickname, t.label AS theme
         FROM assignments a JOIN participants g ON g.id = a.giver_id JOIN participants r ON r.id = a.receiver_id
         JOIN themes t ON t.id = a.theme_id ORDER BY g.name`),
    all('SELECT venue, event_date AS date, event_time AS time, min_price FROM event WHERE id = 1'),
    loadSettings(db),
  ]);
  return {
    event: event[0] ?? { venue: null, date: null, time: null, min_price: null },
    settings,
    participants,
    themes,
    exclusions,
    assignments,
    locked: assignments.some((a) => a.sent_at),
    warnings: problems(assignments, exclusions.map((e) => [e.a, e.b])),
  };
}

// One plain, minimal layout for every email: a white card with a red top edge and a single button.
function layout({ name, heading, intro, button, link, note }) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f2"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:8px;border-top:4px solid #b3001b;font-family:-apple-system,'Segoe UI',Helvetica,Arial,sans-serif;color:#1c1d1f">
<tr><td style="padding:32px 32px 8px;font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#6a6c70">Gift exchange</td></tr>
<tr><td style="padding:0 32px;font-size:24px;line-height:1.3;font-weight:700">${esc(heading)}</td></tr>
<tr><td style="padding:12px 32px 24px;font-size:16px;line-height:1.5;color:#44474b">${esc(intro)}</td></tr>
<tr><td style="padding:0 32px 28px"><a href="${esc(link)}" style="display:inline-block;background:#b3001b;color:#ffffff;font-size:16px;font-weight:600;text-decoration:none;padding:12px 24px;border-radius:6px">${esc(button)}</a></td></tr>
<tr><td style="padding:20px 32px 32px;border-top:1px solid #e6e6e3;font-size:13px;line-height:1.5;color:#6a6c70">${esc(note)}<br>Button not working? Copy this address into your browser:<br><span style="word-break:break-all;color:#44474b">${esc(link)}</span></td></tr>
</table></td></tr></table>`;
}

function message(a, link) {
  const intro = "Open your private link to see who you're giving to and your gift theme.";
  const note = "This link is just for you, so please don't forward this email.";
  return {
    giver_id: a.giver_id,
    to: a.email,
    subject: 'Your gift exchange assignment',
    text: `Hi ${a.giver_name},\n\nYour gift exchange assignment is ready. ${intro}\n\n${link}\n\n${note}`,
    html: layout({ heading: `Hi ${a.giver_name}, your assignment is ready.`, intro, button: 'Open my assignment', link, note }),
  };
}

function inviteMessage(p, link, remind) {
  const intro = 'Are you joining the gift exchange? Please let us know with one click. It takes a minute.';
  const note = "This link is just for you, so please don't forward this email.";
  return {
    to: p.email,
    subject: remind ? 'Reminder: are you joining the gift exchange?' : "You're invited to a gift exchange",
    text: `Hi ${p.name},\n\n${intro}\n\n${link}\n\n${note}`,
    html: layout({ heading: `Hi ${p.name}, are you joining?`, intro, button: 'Answer the invitation', link, note }),
  };
}

function send(env, messages, onResult) {
  if (!env.GMAIL_USER || !env.GMAIL_APP_PASSWORD) throw new Error('GMAIL_USER and GMAIL_APP_PASSWORD secrets are not set');
  const socket = connect({ hostname: 'smtp.gmail.com', port: 465 }, { secureTransport: 'on' });
  return sendAll(socket, { user: env.GMAIL_USER, pass: env.GMAIL_APP_PASSWORD.replace(/\s/g, '') }, messages, onResult);
}

// Setup changes are refused once anything is sent; before that they discard the staged draw.
const SETUP = ['POST participants', 'DELETE participants', 'POST themes', 'DELETE themes', 'POST exclusions', 'DELETE exclusions', 'POST stage', 'PUT assignments', 'PUT rsvp'];

async function controller(req, env, url) {
  const db = env.DB;
  const q = (sql, ...args) => db.prepare(sql).bind(...args);
  const [, , , resource, id, id2] = url.pathname.split('/'); // /controller/api/<resource>/<id>/<id2>
  const route = `${req.method} ${resource}`;
  for (const part of [id, id2]) if (part !== undefined && !/^\d+$/.test(part)) return fail('Invalid id');
  if (resource === 'photos') return await photos(req, db, id);
  const body = req.method === 'GET' ? {} : await req.json().catch(() => ({}));
  const s = await state(db);
  if (s.locked && SETUP.includes(route)) return fail('Emails were already sent. Reset the draw first.', 409);
  const unstage = q('DELETE FROM assignments');

  switch (route) {
    case 'GET state':
      return json(s);

    case 'POST participants': {
      // Added directly (no rsvp given) means already confirmed. 'pending' waits for an invitation answer.
      const rsvp = body.rsvp === 'pending' ? 'pending' : 'confirmed';
      const [name, nickname, email] = [text(body.name), text(body.nickname), text(body.email).toLowerCase()];
      const nicknameOptional = rsvp === 'pending' && s.settings.allow_nickname;
      if (!name || (!nickname && !nicknameOptional) || !EMAIL.test(email) || email.length > MAX.email) {
        return fail(nicknameOptional ? 'Name and a valid email are required' : 'Name, nickname and a valid email are required');
      }
      if (name.length > MAX.name || nickname.length > MAX.nickname) return fail(`Names can be at most ${MAX.name} characters`);
      if (s.participants.some((p) => p.email === email)) return fail('That email is already in the list');
      await db.batch([unstage, q('INSERT INTO participants (name, nickname, email, rsvp, invite_token) VALUES (?, ?, ?, ?, ?)', name, nickname, email, rsvp, crypto.randomUUID())]);
      break;
    }
    case 'PUT participants': {
      // Fixing a name never changes the draw, so it is allowed at any time, even after sending.
      const name = text(body.name);
      if (!name) return fail('Name is required');
      if (name.length > MAX.name) return fail(`Names can be at most ${MAX.name} characters`);
      if (!s.participants.some((p) => p.id === Number(id))) return fail('No such participant', 404);
      await q('UPDATE participants SET name = ? WHERE id = ?', name, Number(id)).run();
      break;
    }
    case 'DELETE participants':
      await db.batch([unstage, q('DELETE FROM exclusions WHERE a = ?1 OR b = ?1', Number(id)), q('DELETE FROM participants WHERE id = ?', Number(id))]);
      break;

    case 'POST themes': {
      const label = text(body.label);
      if (!label) return fail('Theme is required');
      if (label.length > MAX.label) return fail(`Themes can be at most ${MAX.label} characters`);
      await db.batch([unstage, q('INSERT INTO themes (label) VALUES (?)', label)]);
      break;
    }
    case 'DELETE themes':
      await db.batch([unstage, q('DELETE FROM themes WHERE id = ?', Number(id))]);
      break;

    case 'POST exclusions': {
      const [a, b] = [Number(body.a), Number(body.b)].sort((x, y) => x - y);
      if (!Number.isInteger(a) || !Number.isInteger(b) || a === b) return fail('Pick two different people');
      await db.batch([unstage, q('INSERT OR IGNORE INTO exclusions (a, b) VALUES (?, ?)', a, b)]);
      break;
    }
    case 'DELETE exclusions':
      await db.batch([unstage, q('DELETE FROM exclusions WHERE a = ? AND b = ?', Number(id), Number(id2))]);
      break;

    case 'POST stage': {
      const waiting = s.participants.filter((p) => p.rsvp === 'pending').length;
      if (waiting) return fail(`${waiting} ${waiting === 1 ? 'person has' : 'people have'} not answered yet. Mark them confirmed or declined, or remove them.`);
      const people = s.participants.filter((p) => p.rsvp === 'confirmed').map((p) => p.id);
      if (people.length < 2) return fail('At least 2 people must be confirmed');
      if (s.themes.length !== people.length) return fail(`There are ${people.length} confirmed participants but ${s.themes.length} themes`);
      const pairs = draw(people, s.exclusions.map((e) => [e.a, e.b]), body.mode === 'cycle' ? 'cycle' : 'random');
      if (!pairs) return fail('No valid draw exists with these exclusions. Remove some and try again.');
      const themes = shuffle(s.themes.map((t) => t.id));
      await db.batch([
        unstage,
        ...pairs.map(([g, r], i) =>
          q('INSERT INTO assignments (giver_id, receiver_id, theme_id, token) VALUES (?, ?, ?, ?)', g, r, themes[i], crypto.randomUUID()),
        ),
      ]);
      break;
    }
    case 'PUT rsvp': {
      // Admin override: mark someone confirmed or declined for them, or reopen (pending) so they can answer again.
      const p = s.participants.find((x) => x.id === Number(id));
      if (!p) return fail('No such participant', 404);
      if (!['pending', 'confirmed', 'declined'].includes(body.status)) return fail('Invalid status');
      const nickname = text(body.nickname) || p.nickname;
      if (nickname.length > MAX.nickname) return fail(`Names can be at most ${MAX.nickname} characters`);
      if (body.status === 'confirmed' && !nickname) return fail('Set a nickname first');
      await db.batch([unstage, q(
        "UPDATE participants SET rsvp = ?1, nickname = ?2, responded_at = CASE WHEN ?1 = 'pending' THEN NULL ELSE datetime('now') END WHERE id = ?3",
        body.status, nickname, Number(id),
      )]);
      break;
    }
    case 'PUT settings':
      await q(
        `INSERT INTO event (id, allow_nickname, allow_photo) VALUES (1, ?1, ?2)
         ON CONFLICT (id) DO UPDATE SET allow_nickname = ?1, allow_photo = ?2`,
        body.allow_nickname ? 1 : 0, body.allow_photo ? 1 : 0,
      ).run();
      break;
    case 'POST invite': {
      // body.remind: only people who were invited but haven't answered. Otherwise: people not invited yet.
      if (s.assignments.length) return fail('Sign-ups are closed while a draw exists. Reset the draw to invite more people.', 409);
      const remind = body.remind === true;
      const claim = crypto.randomUUID();
      await q(
        `UPDATE participants SET sending_by = ?, sending_at = datetime('now')
         WHERE rsvp = 'pending' AND invited_at IS ${remind ? 'NOT NULL' : 'NULL'}
           AND (sending_at IS NULL OR sending_at < datetime('now', '-5 minutes'))`,
        claim,
      ).run();
      const mine = (await q('SELECT id, name, email, invite_token FROM participants WHERE sending_by = ?', claim).all()).results;
      if (!mine.length) return fail(remind ? 'Nobody is waiting for a reminder.' : 'Everyone has been invited already, or an invitation run is in progress.', 409);
      try {
        for (const p of mine) {
          if (!p.invite_token) {
            p.invite_token = crypto.randomUUID();
            await q('UPDATE participants SET invite_token = ? WHERE id = ?', p.invite_token, p.id).run();
          }
        }
        await send(env, mine.map((p) => ({ id: p.id, ...inviteMessage(p, `${url.origin}/join/${p.invite_token}`, remind) })), (m, e) =>
          (e
            ? q('UPDATE participants SET invite_error = ? WHERE id = ?', e, m.id)
            : q("UPDATE participants SET invited_at = COALESCE(invited_at, datetime('now')), invite_error = NULL WHERE id = ?", m.id)
          ).run(),
        );
      } finally {
        await q('UPDATE participants SET sending_by = NULL, sending_at = NULL WHERE sending_by = ?', claim).run();
      }
      break;
    }
    case 'PUT event': {
      // Saving a partial form is fine; sending is blocked until venue, date and price are all set.
      const [venue, date, time] = [text(body.venue), text(body.date), text(body.time)];
      const price = text(body.min_price);
      if (venue.length > MAX.label) return fail(`The venue can be at most ${MAX.label} characters`);
      if (date && !isDate(date)) return fail('That date is not valid');
      if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return fail('That time is not valid');
      if (price && !/^\d{1,7}$/.test(price)) return fail('The minimum price must be a whole number, 0 or more');
      await q(
        `INSERT INTO event (id, venue, event_date, event_time, min_price) VALUES (1, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET venue = excluded.venue, event_date = excluded.event_date,
           event_time = excluded.event_time, min_price = excluded.min_price`,
        venue || null, date || null, time || null, price ? Number(price) : null,
      ).run();
      break;
    }
    case 'PUT assignments': {
      const [receiver, theme] = [Number(body.receiver_id), Number(body.theme_id)];
      if (!s.assignments.some((a) => a.giver_id === Number(id))) return fail('No such assignment', 404);
      if (!s.participants.some((p) => p.id === receiver && p.rsvp === 'confirmed')) return fail('Unknown receiver');
      if (!s.themes.some((t) => t.id === theme)) return fail('Unknown theme');
      await q('UPDATE assignments SET receiver_id = ?, theme_id = ? WHERE giver_id = ?', receiver, theme, Number(id)).run();
      break;
    }

    case 'POST test-email': {
      let error = null;
      await send(env, [message({ giver_name: 'Admin', email: env.GMAIL_USER }, `${url.origin}/gift/demo`)], (m, e) => { error = e; });
      if (error) return fail(error, 502);
      break;
    }
    case 'POST send': {
      if (!s.assignments.length) return fail('Draw assignments first');
      if (!eventReady({ ...s.event, event_date: s.event.date })) return fail('Set the event venue, date and minimum price first');
      if (s.warnings.length && !body.force) return json({ error: 'The draw has warnings', warnings: s.warnings }, 409);
      // Claim the unsent rows first. A second simultaneous send claims nothing and is refused, so nobody
      // gets two emails. A claim older than 5 minutes counts as abandoned (the Worker died mid-send).
      const claim = crypto.randomUUID();
      await q(
        `UPDATE assignments SET sending_by = ?, sending_at = datetime('now')
         WHERE sent_at IS NULL AND (sending_at IS NULL OR sending_at < datetime('now', '-5 minutes'))`,
        claim,
      ).run();
      const mine = new Set((await q('SELECT giver_id FROM assignments WHERE sending_by = ?', claim).all()).results.map((r) => r.giver_id));
      if (!mine.size) return fail('A send is already in progress, or everything was already sent.', 409);
      try {
        await send(env, s.assignments.filter((a) => mine.has(a.giver_id)).map((a) => message(a, `${url.origin}/gift/${a.token}`)), (m, e) =>
          (e
            ? q('UPDATE assignments SET send_error = ? WHERE giver_id = ?', e, m.giver_id)
            : q("UPDATE assignments SET sent_at = datetime('now'), send_error = NULL WHERE giver_id = ?", m.giver_id)
          ).run(),
        );
      } finally {
        await q('UPDATE assignments SET sending_by = NULL, sending_at = NULL WHERE sending_by = ?', claim).run();
      }
      break;
    }

    case 'POST reset':
      await unstage.run();
      break;
    case 'POST wipe':
      await db.batch(['assignments', 'exclusions', 'themes', 'photos', 'participants', 'event'].map((t) => q(`DELETE FROM ${t}`)));
      break;

    default:
      return fail('Not found', 404);
  }
  return json(await state(db));
}

// Photo upload: a raw image/jpeg body (the browser resizes it first). Allowed any time, even after sending.
async function photos(req, db, id) {
  if (id === undefined) return fail('Not found', 404);
  const pid = Number(id);
  const one = (sql) => db.prepare(sql).bind(pid);
  if (req.method === 'GET') {
    const row = await one('SELECT data, updated_at FROM photos WHERE participant_id = ?').first();
    return row ? jpeg(row.data, row.updated_at) : fail('No photo', 404);
  }
  if (req.method === 'PUT') {
    if (!(await one('SELECT 1 AS ok FROM participants WHERE id = ?').first())) return fail('No such participant', 404);
    const bad = await savePhoto(db, pid, req);
    if (bad) return bad;
  } else if (req.method === 'DELETE') {
    await one('DELETE FROM photos WHERE participant_id = ?').run();
  } else return fail('Method not allowed', 405);
  return json(await state(db));
}
