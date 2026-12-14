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
    const g = url.pathname.match(/^\/api\/gift\/([\w-]+)(\/opened|\/photo)?$/);
    if (g) return await gift(env, req, g[1], g[2]);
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
  const [participants, themes, exclusions, assignments, event] = await Promise.all([
    all(`SELECT p.*, ph.participant_id IS NOT NULL AS has_photo, ph.updated_at AS photo_v FROM participants p
         LEFT JOIN photos ph ON ph.participant_id = p.id ORDER BY p.name`),
    all('SELECT * FROM themes ORDER BY id'),
    all('SELECT a, b FROM exclusions'),
    all(`SELECT a.*, g.name AS giver_name, g.email, r.name AS receiver_name, r.nickname AS receiver_nickname, t.label AS theme
         FROM assignments a JOIN participants g ON g.id = a.giver_id JOIN participants r ON r.id = a.receiver_id
         JOIN themes t ON t.id = a.theme_id ORDER BY g.name`),
    all('SELECT venue, event_date AS date, event_time AS time, min_price FROM event WHERE id = 1'),
  ]);
  return {
    event: event[0] ?? { venue: null, date: null, time: null, min_price: null },
    participants,
    themes,
    exclusions,
    assignments,
    locked: assignments.some((a) => a.sent_at),
    warnings: problems(assignments, exclusions.map((e) => [e.a, e.b])),
  };
}

function message(a, link) {
  return {
    giver_id: a.giver_id,
    to: a.email,
    subject: '🎁 Your gift exchange assignment is here',
    text: `Hi ${a.giver_name}!\n\nYour gift exchange assignment is ready. Open it here:\n${link}\n\nKeep it secret 🤫`,
    html: `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto;padding:32px;text-align:center;background:#b3001b;color:#fff8e7;border-radius:16px;border-top:8px solid #f5c542">
<p style="font-size:18px;margin:0">Hi ${esc(a.giver_name)}! 🎄</p>
<h1 style="font-size:30px;margin:8px 0 24px">Your gift exchange assignment is ready 🎁</h1>
<a href="${esc(link)}" style="display:inline-block;background:#f5c542;color:#7a0012;font-weight:800;padding:14px 28px;border-radius:999px;text-decoration:none">Unwrap my assignment</a>
<p style="opacity:.7;margin:24px 0 0">Keep it secret 🤫</p></div>`,
  };
}

function send(env, messages, onResult) {
  if (!env.GMAIL_USER || !env.GMAIL_APP_PASSWORD) throw new Error('GMAIL_USER and GMAIL_APP_PASSWORD secrets are not set');
  const socket = connect({ hostname: 'smtp.gmail.com', port: 465 }, { secureTransport: 'on' });
  return sendAll(socket, { user: env.GMAIL_USER, pass: env.GMAIL_APP_PASSWORD.replace(/\s/g, '') }, messages, onResult);
}

// Setup changes are refused once anything is sent; before that they discard the staged draw.
const SETUP = ['POST participants', 'DELETE participants', 'POST themes', 'DELETE themes', 'POST exclusions', 'DELETE exclusions', 'POST stage', 'PUT assignments'];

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
  const text = (v) => String(v ?? '').trim();

  switch (route) {
    case 'GET state':
      return json(s);

    case 'POST participants': {
      const [name, nickname, email] = [text(body.name), text(body.nickname), text(body.email).toLowerCase()];
      if (!name || !nickname || !EMAIL.test(email) || email.length > MAX.email) return fail('Name, nickname and a valid email are required');
      if (name.length > MAX.name || nickname.length > MAX.nickname) return fail(`Names can be at most ${MAX.name} characters`);
      if (s.participants.some((p) => p.email === email)) return fail('That email is already in the list');
      await db.batch([unstage, q('INSERT INTO participants (name, nickname, email) VALUES (?, ?, ?)', name, nickname, email)]);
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
      const people = s.participants.map((p) => p.id);
      if (people.length < 2) return fail('Add at least 2 participants');
      if (s.themes.length !== people.length) return fail(`There are ${people.length} participants but ${s.themes.length} themes`);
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
      if (!s.participants.some((p) => p.id === receiver)) return fail('Unknown receiver');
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
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length > MAX_PHOTO) return fail('That photo is too large', 413);
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return fail('Photos must be JPEG images');
    await db.prepare(
      `INSERT INTO photos (participant_id, data) VALUES (?, ?)
       ON CONFLICT (participant_id) DO UPDATE SET data = excluded.data, updated_at = datetime('now')`,
    ).bind(pid, toB64(bytes)).run();
  } else if (req.method === 'DELETE') {
    await one('DELETE FROM photos WHERE participant_id = ?').run();
  } else return fail('Method not allowed', 405);
  return json(await state(db));
}
