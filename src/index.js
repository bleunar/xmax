import { connect } from 'cloudflare:sockets';
import { draw, problems, shuffle } from './assign.js';
import { sendAll } from './smtp.js';

const json = (data, status = 200) => Response.json(data, { status });
const fail = (error, status = 400) => json({ error }, status);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const DEMO = { giver: 'You', nickname: 'Mystery Elf', theme: 'Something red' };

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    try {
      if (url.pathname.startsWith('/gift/')) return env.ASSETS.fetch(new Request(new URL('/gift', url)));
      const g = url.pathname.match(/^\/api\/gift\/([\w-]+)(\/opened)?$/);
      if (g) return await gift(env, req.method, g[1], Boolean(g[2]));
      if (url.pathname.startsWith('/controller/api/')) {
        if (!(await isAdmin(req, env))) return fail('Forbidden', 403);
        return await controller(req, env, url);
      }
      return new Response('Not found', { status: 404 });
    } catch (e) {
      return fail(e.message, 500);
    }
  },
};

async function gift(env, method, token, opened) {
  if (opened) {
    if (method !== 'POST') return fail('Method not allowed', 405);
    // Only counts after the real send, so admin previews don't mark it opened.
    await env.DB.prepare(
      "UPDATE assignments SET opened_at = COALESCE(opened_at, datetime('now')) WHERE token = ? AND sent_at IS NOT NULL",
    ).bind(token).run();
    return new Response(null, { status: 204 });
  }
  if (token === 'demo') return json(DEMO);
  const row = await env.DB.prepare(
    `SELECT g.name AS giver, r.nickname, t.label AS theme FROM assignments a
     JOIN participants g ON g.id = a.giver_id JOIN participants r ON r.id = a.receiver_id JOIN themes t ON t.id = a.theme_id
     WHERE a.token = ?`,
  ).bind(token).first();
  return row ? json(row) : fail('This gift link is not valid anymore.', 404);
}

// Defense in depth behind Cloudflare Access: verify the Access JWT, so a gap in the
// Access policy does not expose participant data or the Gmail account.
const b64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const decode = (s) => JSON.parse(new TextDecoder().decode(b64url(s)));
let certs = null;

async function isAdmin(req, env) {
  if (env.DEV_NO_AUTH === 'true') return true;
  try {
    const [h, p, s] = (req.headers.get('Cf-Access-Jwt-Assertion') ?? '').split('.');
    const header = decode(h);
    const claims = decode(p);
    if (header.alg !== 'RS256') return false;
    if (claims.iss !== `https://${env.ACCESS_TEAM_DOMAIN}`) return false;
    if (![claims.aud].flat().includes(env.ACCESS_AUD) || claims.exp * 1000 < Date.now()) return false;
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
  const [participants, themes, exclusions, assignments] = await Promise.all([
    all('SELECT * FROM participants ORDER BY name'),
    all('SELECT * FROM themes ORDER BY id'),
    all('SELECT a, b FROM exclusions'),
    all(`SELECT a.*, g.name AS giver_name, g.email, r.name AS receiver_name, r.nickname AS receiver_nickname, t.label AS theme
         FROM assignments a JOIN participants g ON g.id = a.giver_id JOIN participants r ON r.id = a.receiver_id
         JOIN themes t ON t.id = a.theme_id ORDER BY g.name`),
  ]);
  return {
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
      if (!name || !nickname || !EMAIL.test(email)) return fail('Name, nickname and a valid email are required');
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
    case 'PUT assignments':
      await q('UPDATE assignments SET receiver_id = ?, theme_id = ? WHERE giver_id = ?', Number(body.receiver_id), Number(body.theme_id), Number(id)).run();
      break;

    case 'POST test-email': {
      let error = null;
      await send(env, [message({ giver_name: 'Admin', email: env.GMAIL_USER }, `${url.origin}/gift/demo`)], (m, e) => { error = e; });
      if (error) return fail(error, 502);
      break;
    }
    case 'POST send': {
      if (!s.assignments.length) return fail('Draw assignments first');
      if (s.warnings.length && !body.force) return json({ error: 'The draw has warnings', warnings: s.warnings }, 409);
      // ponytail: no server-side lock against two concurrent sends (the UI blocks double clicks);
      // add a "sending" flag row if more than one admin ever uses the controller.
      const todo = s.assignments.filter((a) => !a.sent_at);
      await send(env, todo.map((a) => message(a, `${url.origin}/gift/${a.token}`)), (m, e) =>
        (e
          ? q('UPDATE assignments SET send_error = ? WHERE giver_id = ?', e, m.giver_id)
          : q("UPDATE assignments SET sent_at = datetime('now'), send_error = NULL WHERE giver_id = ?", m.giver_id)
        ).run(),
      );
      break;
    }

    case 'POST reset':
      await unstage.run();
      break;
    case 'POST wipe':
      await db.batch(['assignments', 'exclusions', 'themes', 'participants'].map((t) => q(`DELETE FROM ${t}`)));
      break;

    default:
      return fail('Not found', 404);
  }
  return json(await state(db));
}
