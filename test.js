import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { draw, matching, problems, ring } from './src/assign.js';
import { sendAll } from './src/smtp.js';

// --- draw ---
const ids = [1, 2, 3, 4, 5, 6];
const ex = [[1, 2], [3, 4]];
for (let i = 0; i < 500; i++) {
  for (const mode of ['random', 'cycle']) {
    const pairs = draw(ids, ex, mode);
    assert.equal(pairs.length, ids.length);
    assert.deepEqual(pairs.map((p) => p[1]).sort(), [...ids].sort(), 'everyone receives exactly once');
    for (const [g, r] of pairs) {
      assert.notEqual(g, r, 'no self');
      assert.ok(![[1, 2], [2, 1], [3, 4], [4, 3]].some(([a, b]) => a === g && b === r), 'exclusions hold');
    }
    if (mode === 'cycle') {
      const next = new Map(pairs);
      let at = 1, steps = 0;
      do { at = next.get(at); steps++; } while (at !== 1);
      assert.equal(steps, ids.length, 'cycle visits everyone');
    }
  }
}
assert.equal(draw([1, 2], [[1, 2]], 'random'), null, 'impossible draw returns null');
assert.equal(draw([1], [], 'cycle'), null, 'one person cannot draw');
assert.equal(draw([1], [], 'random'), null, 'one person cannot draw');

// Dense exclusions: two groups of 6 where nobody may draw their own group. Valid draws are rare, so
// this leans on the exact fallbacks. Also check the fallbacks directly, so they are always exercised.
const groups = [[1, 2, 3, 4, 5, 6], [7, 8, 9, 10, 11, 12]];
const dense = groups.flatMap((g) => g.flatMap((a) => g.filter((b) => b > a).map((b) => [a, b])));
const all12 = groups.flat();
const sameGroup = (a, b) => groups.some((g) => g.includes(a) && g.includes(b));
const okPair = ([g, r]) => g !== r && !sameGroup(g, r);
for (let i = 0; i < 50; i++) {
  for (const pairs of [draw(all12, dense, 'random'), draw(all12, dense, 'cycle'), matching(all12, okPair), ring(all12, okPair)]) {
    assert.ok(pairs, 'dense exclusions still find a draw');
    assert.deepEqual(pairs.map((p) => p[1]).sort((a, b) => a - b), all12, 'everyone receives exactly once');
    assert.ok(pairs.every(okPair), 'exclusions hold');
  }
  const next = new Map(ring(all12, okPair));
  let at = 1, steps = 0;
  do { at = next.get(at); steps++; } while (at !== 1);
  assert.equal(steps, 12, 'fallback ring visits everyone');
}
assert.equal(matching([1, 2, 3], ([g, r]) => g !== r && r !== 3), null, 'matching: nobody can give to 3');
assert.equal(ring([1, 2, 3, 4], ([g, r]) => g !== r && !(g === 1 || r === 1) || (g === 1 && r === 2)), null, 'ring: 1 cannot be entered');

// --- problems ---
const row = (g, r, t) => ({ giver_id: g, giver_name: `P${g}`, receiver_id: r, theme_id: t, theme: `T${t}` });
assert.deepEqual(problems([row(1, 2, 1), row(2, 1, 2)], []), []);
assert.deepEqual(problems([row(1, 1, 1), row(2, 1, 1)], [[1, 2]]), [
  'P1 gives to themselves',
  'P2 → P1 is an excluded pair',
  'Theme "T1" is used more than once',
  'P1 receives 2 gifts',
  'P2 receives 0 gifts',
]);

// --- smtp, against a scripted fake server ---
function fakeServer() {
  const log = [];
  let out, inData = false, pending = '';
  const reply = (s) => out.enqueue(new TextEncoder().encode(s));
  const readable = new ReadableStream({ start(c) { out = c; reply('220 hi\r\n'); } });
  const writable = new WritableStream({
    write(chunk) {
      pending += new TextDecoder().decode(chunk);
      let i;
      while ((i = pending.indexOf('\r\n')) >= 0) {
        const line = pending.slice(0, i);
        pending = pending.slice(i + 2);
        if (inData) {
          if (line === '.') { inData = false; reply('250 queued\r\n'); } else log.push(line);
          continue;
        }
        log.push(line);
        if (line.startsWith('EHLO')) { reply('250-smtp.test\r\n250-AUTH PLAIN'); reply('\r\n250 SMTPUTF8\r\n'); } // split reply
        else if (line.startsWith('AUTH')) reply('235 ok\r\n');
        else if (line.startsWith('RCPT') && line.includes('bad')) reply('550 no such user\r\n');
        else if (line === 'DATA') { inData = true; reply('354 go\r\n'); }
        else if (line === 'QUIT') { reply('221 bye\r\n'); out.close(); }
        else reply('250 ok\r\n');
      }
    },
  });
  return { log, socket: { readable, writable, close: async () => {} } };
}

const { log, socket } = fakeServer();
const results = [];
const msg = (to) => ({ to, subject: 'Héllo 🎁', text: 'plain', html: '<b>hi</b>' });
await sendAll(socket, { user: 'me@gmail.com', pass: 'pw' }, [msg('a@x.com'), msg('bad@x.com'), msg('c@x.com')], (m, e) => {
  results.push([m.to, e]);
});
assert.deepEqual(results, [['a@x.com', null], ['bad@x.com', 'SMTP: 550 no such user'], ['c@x.com', null]]);
assert.ok(log.includes(`AUTH PLAIN ${btoa('\0me@gmail.com\0pw')}`));
assert.ok(log.includes('RSET'), 'resets after a failed recipient');
assert.ok(log.includes('Subject: =?UTF-8?B?SMOpbGxvIPCfjoE=?='), 'subject is UTF-8 encoded');
assert.equal(log.at(-1), 'QUIT');

// --- Access JWT check, through the Worker itself ---
// Node has no cloudflare:sockets, so stub it before importing the Worker.
registerHooks({
  resolve: (spec, ctx, next) => spec === 'cloudflare:sockets'
    ? { url: 'data:text/javascript,export const connect = (...a) => globalThis.fakeConnect(...a)', shortCircuit: true }
    : next(spec, ctx),
});
const { default: worker } = await import('./src/index.js');
const rsa = () => crypto.subtle.generateKey(
  { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const team = await rsa();
const stranger = await rsa();
const fetched = [];
globalThis.fetch = async (url) => {
  fetched.push(String(url));
  return Response.json({ keys: [{ ...(await crypto.subtle.exportKey('jwk', team.publicKey)), kid: 'k1' }] });
};
const b64 = (x) => Buffer.from(JSON.stringify(x)).toString('base64url');
async function jwt(claims, { kid = 'k1', alg = 'RS256', key = team.privateKey } = {}) {
  const signed = `${b64({ alg, kid })}.${b64(claims)}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(signed));
  return `${signed}.${Buffer.from(sig).toString('base64url')}`;
}
const emptyDb = { prepare: () => ({ bind() { return this; }, all: async () => ({ results: [] }), first: async () => null }) };
const env = { ACCESS_TEAM_DOMAIN: 'team.example.com', ACCESS_AUD: 'aud-1', DB: emptyDb };
const status = async (token) => (await worker.fetch(new Request('https://gifts.test/controller/api/state',
  { headers: token ? { 'Cf-Access-Jwt-Assertion': token } : {} }), env)).status;
const good = { iss: 'https://team.example.com', aud: ['aud-1'], exp: Date.now() / 1000 + 60 };

assert.equal(await status(await jwt(good)), 200, 'valid Access token');
assert.equal(fetched[0], 'https://team.example.com/cdn-cgi/access/certs');
assert.equal(await status(await jwt({ ...good, aud: 'aud-1' })), 200, 'aud may be a string');
assert.equal(await status(null), 403, 'no token');
assert.equal(await status('aaa.bbb.ccc'), 403, 'garbage token');
assert.equal(await status(await jwt({ ...good, aud: ['other-app'] })), 403, 'wrong audience');
assert.equal(await status(await jwt({ ...good, iss: 'https://evil.cloudflareaccess.com' })), 403, 'wrong issuer');
assert.equal(await status(await jwt({ ...good, exp: Date.now() / 1000 - 1 })), 403, 'expired');
assert.equal(await status(await jwt(good, { key: stranger.privateKey })), 403, 'signed by another key');
assert.equal(await status(await jwt(good, { alg: 'none' })), 403, 'alg none');
const [h, , s] = (await jwt(good)).split('.');
assert.equal(await status(`${h}.${b64({ ...good, aud: ['aud-1', 'x'] })}.${s}`), 403, 'tampered claims');
const before = fetched.length;
assert.equal(await status(await jwt(good, { kid: 'rotated' })), 403, 'unknown key id');
assert.equal(fetched.length, before + 1, 'refetches keys once for an unknown key id');
assert.equal((await worker.fetch(new Request('http://localhost:8787/controller/api/state'), { ...env, DEV_NO_AUTH: 'true' })).status, 200,
  'DEV_NO_AUTH=true skips the check locally (no cf-ray)');
assert.equal((await worker.fetch(new Request('https://gifts.test/controller/api/state', { headers: { 'cf-ray': 'abc' } }), { ...env, DEV_NO_AUTH: 'true' })).status, 403,
  'DEV_NO_AUTH=true does nothing on a real Cloudflare request');
assert.equal(await status(await jwt({ ...good, nbf: Date.now() / 1000 + 3600 })), 403, 'not valid yet');
const secured = await worker.fetch(new Request('https://gifts.test/nope'), env);
assert.equal(secured.headers.get('referrer-policy'), 'no-referrer');
assert.ok(secured.headers.get('content-security-policy').includes("frame-ancestors 'none'"));

// --- controller and gift API, against a real SQLite database with the real migrations ---
function d1() {
  const db = new DatabaseSync(':memory:');
  for (const f of ['0001_init', '0002_send_claim', '0003_event_photos', '0004_rsvp']) db.exec(readFileSync(`./migrations/${f}.sql`, 'utf8'));
  const prepare = (sql) => ({
    args: [],
    bind(...a) { this.args = a; return this; },
    all: async function () { return { results: db.prepare(sql).all(...this.args) }; },
    first: async function () { return db.prepare(sql).get(...this.args) ?? null; },
    run: async function () { return { meta: { changes: Number(db.prepare(sql).run(...this.args).changes) } }; },
  });
  const batch = async (list) => {
    db.exec('BEGIN');
    try { for (const st of list) await st.run(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
  };
  return { prepare, batch };
}
const live = { ...env, DEV_NO_AUTH: 'true', GMAIL_USER: 'me@gmail.com', GMAIL_APP_PASSWORD: 'pw', DB: d1(),
  ASSETS: { fetch: async (r) => new Response(`asset ${new URL(r.url).pathname}`) } };
const call = async (method, path, body) => {
  const res = await worker.fetch(new Request(`http://localhost:8787${path}`, { method, body: body && JSON.stringify(body) }), live);
  const type = res.headers.get('content-type') ?? '';
  return { status: res.status, data: type.includes('json') ? await res.json() : null };
};
const rawCall = async (method, path, body) => {
  const res = await worker.fetch(new Request(`http://localhost:8787${path}`, { method, body }), live);
  const type = res.headers.get('content-type') ?? '';
  return { status: res.status, type, data: type.includes('json') ? await res.json() : new Uint8Array(await res.arrayBuffer()) };
};
const api = (m, p, b) => call(m, `/controller/api/${p}`, b);

for (const [name, nickname, email] of [['Ann', 'Elf A', 'ann@x.com'], ['Bob', 'Elf B', 'bob@x.com'], ['Cy', 'Elf C', 'cy@x.com']]) {
  assert.equal((await api('POST', 'participants', { name, nickname, email })).status, 200);
}
assert.equal((await api('POST', 'participants', { name: 'Dup', nickname: 'D', email: 'ANN@x.com' })).status, 400, 'duplicate email');
assert.equal((await api('POST', 'participants', { name: 'x'.repeat(81), nickname: 'D', email: 'd@x.com' })).status, 400, 'name too long');
assert.equal((await api('DELETE', 'participants/abc')).status, 400, 'non-numeric id');

// Photos: raw JPEG upload, validated, and only reachable by the giver's own token.
const jpegBytes = (extra = 0) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...Array(extra).fill(7)]);
const ann = (await api('GET', 'state')).data.participants.find((p) => p.name === 'Ann');
assert.equal((await rawCall('PUT', '/controller/api/photos/999', jpegBytes())).status, 404, 'photo for unknown participant');
assert.equal((await rawCall('PUT', `/controller/api/photos/${ann.id}`, new Uint8Array([1, 2, 3]))).status, 400, 'not a JPEG');
assert.equal((await rawCall('PUT', `/controller/api/photos/${ann.id}`, jpegBytes(300 * 1024))).status, 413, 'too large');
let up = await rawCall('PUT', `/controller/api/photos/${ann.id}`, jpegBytes(50));
assert.equal(up.status, 200);
assert.equal(up.data.participants.find((p) => p.id === ann.id).has_photo, 1);
assert.equal(up.data.participants.find((p) => p.name === 'Bob').has_photo, 0);
const back = await rawCall('GET', `/controller/api/photos/${ann.id}`);
assert.equal(back.type, 'image/jpeg');
assert.deepEqual([...back.data], [...jpegBytes(50)], 'photo round-trips');
assert.equal((await rawCall('GET', `/controller/api/photos/${(await api('GET', 'state')).data.participants.find((p) => p.name === 'Bob').id}`)).status, 404);

// Event details.
assert.equal((await api('PUT', 'event', { venue: 'x', date: '2026-13-45', min_price: '5' })).status, 400, 'bad date');
assert.equal((await api('PUT', 'event', { date: '2026-02-31' })).status, 400, 'impossible date (would roll over to March)');
assert.equal((await api('PUT', 'event', { date: '2028-02-29' })).status, 200, 'leap day is a real date');
assert.equal((await api('PUT', 'event', { venue: 'x', date: '2026-12-20', time: '25:00' })).status, 400, 'bad time');
assert.equal((await api('PUT', 'event', { venue: 'x', date: '2026-12-20', min_price: '-5' })).status, 400, 'negative price');
assert.equal((await api('PUT', 'event', { venue: 'x'.repeat(121) })).status, 400, 'venue too long');
assert.equal((await api('PUT', 'event', { venue: 'Casa', date: '2026-12-20' })).status, 200, 'partial save is fine');
for (const label of ['Red', 'Small']) await api('POST', 'themes', { label });
assert.equal((await api('POST', 'stage', { mode: 'cycle' })).status, 400, '2 themes for 3 people');
let st = (await api('POST', 'themes', { label: 'Funny' })).data;
st = (await api('POST', 'stage', { mode: 'cycle' })).data;
assert.equal(st.assignments.length, 3);
assert.deepEqual(st.warnings, []);
const [first, other] = [st.assignments[0], st.assignments[1]];
assert.equal((await api('PUT', `assignments/${first.giver_id}`, { receiver_id: 999, theme_id: first.theme_id })).status, 400, 'unknown receiver');
assert.equal((await api('PUT', `assignments/${first.giver_id}`, { receiver_id: first.receiver_id, theme_id: 999 })).status, 400, 'unknown theme');
assert.equal((await api('PUT', 'assignments/999', { receiver_id: 1, theme_id: 1 })).status, 404, 'unknown giver');
st = (await api('PUT', `assignments/${first.giver_id}`, { receiver_id: other.receiver_id, theme_id: first.theme_id })).data;
assert.ok(st.warnings.length, 'manual override that breaks a rule warns');
assert.equal((await api('POST', 'send', { force: true })).status, 400, 'send blocked until the event is complete, even with force');
st = (await api('PUT', 'event', { venue: ' Casa de Santa ', date: '2026-12-20', time: '18:00', min_price: '500' })).data;
assert.deepEqual(st.event, { venue: 'Casa de Santa', date: '2026-12-20', time: '18:00', min_price: 500 });
assert.equal((await api('POST', 'send')).status, 409, 'send blocked by warnings');
st = (await api('POST', 'stage', { mode: 'random' })).data;
assert.deepEqual(st.warnings, []);

// Two simultaneous sends: exactly one goes through, and each person gets exactly one email.
const smtp = [];
globalThis.fakeConnect = () => {
  const { log, socket } = fakeServer();
  smtp.push(log);
  return socket;
};
const [s1, s2] = await Promise.all([api('POST', 'send'), api('POST', 'send')]);
assert.deepEqual([s1.status, s2.status].sort(), [200, 409], 'one send wins, the other is refused');
assert.equal(smtp.length, 1, 'only one SMTP session');
assert.equal(smtp[0].filter((l) => l.startsWith('RCPT TO')).length, 3, 'one email each');
st = (await api('GET', 'state')).data;
assert.ok(st.locked && st.assignments.every((a) => a.sent_at && !a.sending_by));
// Renaming is allowed at any time, even after sending, and keeps the draw.
const annNow = st.assignments.find((a) => a.giver_name === 'Ann');
assert.equal((await api('PUT', `participants/${annNow.giver_id}`, { name: '   ' })).status, 400, 'empty name');
assert.equal((await api('PUT', `participants/${annNow.giver_id}`, { name: 'x'.repeat(81) })).status, 400, 'name too long');
assert.equal((await api('PUT', 'participants/999', { name: 'Ghost' })).status, 404, 'unknown participant');
assert.equal((await api('PUT', 'participants/abc', { name: 'Ghost' })).status, 400, 'bad id');
let renamed = (await api('PUT', `participants/${annNow.giver_id}`, { name: '  Ann Marie ' })).data;
assert.equal(renamed.participants.find((p) => p.id === annNow.giver_id).name, 'Ann Marie', 'trimmed and saved');
assert.equal(renamed.assignments.length, st.assignments.length, 'rename keeps the draw');
assert.equal((await call('GET', `/api/gift/${annNow.token}`)).data.giver, 'Ann Marie', 'reveal shows the new name');
await api('PUT', `participants/${annNow.giver_id}`, { name: 'Ann' });
assert.equal((await api('POST', 'participants', { name: 'Late', nickname: 'L', email: 'l@x.com' })).status, 409, 'setup locked after sending');
assert.equal((await api('POST', 'send')).status, 409, 'nothing left to send');

// Gift API: token reveals only that person's assignment; "opened" is recorded once, after sending.
const tok = st.assignments[0];
const g = await call('GET', `/api/gift/${tok.token}`);
assert.deepEqual(Object.keys(g.data).sort(), ['event', 'giver', 'name', 'nickname', 'photo', 'theme']);
assert.equal(g.data.giver, tok.giver_name);
assert.equal(g.data.name, tok.receiver_name);
assert.deepEqual(g.data.event, { venue: 'Casa de Santa', date: '2026-12-20', time: '18:00', min_price: 500, currency: '₱' });
// Only Ann has a photo: whoever draws her sees it, nobody else does.
for (const a of st.assignments) {
  const gg = (await call('GET', `/api/gift/${a.token}`)).data;
  assert.equal(Boolean(gg.photo), a.receiver_id === ann.id, 'photo only for the person who drew Ann');
  const res = await rawCall('GET', `/api/gift/${a.token}/photo`);
  assert.equal(res.status, a.receiver_id === ann.id ? 200 : 404);
}
assert.equal((await rawCall('GET', '/api/gift/nope/photo')).status, 404, 'unknown token has no photo');
assert.equal((await rawCall('GET', '/api/gift/demo/photo')).status, 200, 'demo photo comes from assets');
await api('PUT', 'event', { venue: 'New place', date: '2026-12-21', min_price: '300' });
assert.equal((await call('GET', `/api/gift/${tok.token}`)).data.event.venue, 'New place', 'event stays editable after sending');
assert.equal((await call('GET', '/api/gift/nope')).status, 404);
assert.equal((await call('GET', '/api/gift/demo')).data.giver, 'You');
assert.equal((await call('POST', `/api/gift/${tok.token}/opened`)).status, 204);
assert.ok((await api('GET', 'state')).data.assignments.find((a) => a.giver_id === tok.giver_id).opened_at);
assert.equal((await call('GET', '/gift/anything')).status, 200, 'gift page is served for any token');

// A failed server call does not leak internals.
const log500 = console.error;
console.error = () => {};
const broken = await worker.fetch(new Request('http://localhost:8787/api/gift/x'), { ...live, DB: { prepare: () => { throw new Error('secret table x'); } } });
// ...but a verified admin gets the real reason, so a Gmail setup problem can be fixed.
const noGmail = await worker.fetch(new Request('http://localhost:8787/controller/api/test-email', { method: 'POST' }), { ...live, GMAIL_APP_PASSWORD: undefined });
console.error = log500;
assert.equal(broken.status, 500);
assert.ok(!JSON.stringify(await broken.json()).includes('secret'));
assert.equal(noGmail.status, 500);
assert.match((await noGmail.json()).error, /GMAIL_USER and GMAIL_APP_PASSWORD secrets are not set/);

assert.equal((await api('POST', 'reset')).data.assignments.length, 0);
assert.equal((await call('GET', `/api/gift/${tok.token}`)).status, 404, 'reset invalidates links');
st = (await api('POST', 'wipe')).data;
assert.equal(st.participants.length, 0);
assert.equal(st.event.venue, null, 'wipe clears the event');
assert.equal((await rawCall('GET', `/controller/api/photos/${ann.id}`)).status, 404, 'wipe clears photos');


// --- Invitations: invite by email, answer through a private link, only confirmed people are drawn ---
const jpegOnly = (n = 10) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...Array(n).fill(1)]);
const join = (method, token, body) => call(method, `/api/join/${token}`, body);
const person = async (name) => (await api('GET', 'state')).data.participants.find((p) => p.name === name);
let inv = [];
globalThis.fakeConnect = () => { const { log, socket } = fakeServer(); inv.push(log); return socket; };

// Admin sets nicknames (default): a pending person still needs one.
assert.equal((await api('GET', 'state')).data.settings.allow_nickname, false, 'settings default to off');
assert.equal((await api('POST', 'participants', { name: 'Zoe', email: 'zoe@x.com', rsvp: 'pending' })).status, 400, 'nickname required when invitees cannot choose');
for (const [name, nickname, email] of [['Ivy', 'Elf I', 'ivy@x.com'], ['Jon', 'Elf J', 'jon@x.com'], ['Kim', 'Elf K', 'kim@x.com']]) {
  assert.equal((await api('POST', 'participants', { name, nickname, email, rsvp: 'pending' })).status, 200);
}
st = (await api('GET', 'state')).data;
assert.ok(st.participants.every((x) => x.rsvp === 'pending' && !x.invited_at));

// Invite everyone once; a second run has nobody left, and a reminder reaches only people who have not answered.
let r = await api('POST', 'invite');
assert.equal(r.status, 200);
assert.equal(inv.length, 1, 'one SMTP session');
assert.equal(inv[0].filter((l) => l.startsWith('RCPT TO')).length, 3, 'three invitations');
assert.ok(inv[0].some((l) => l.startsWith('Subject:')), 'has a subject');
assert.ok((await api('GET', 'state')).data.participants.every((x) => x.invited_at && !x.sending_by));
assert.equal((await api('POST', 'invite')).status, 409, 'everyone already invited');
const ivy = await person('Ivy'), jon = await person('Jon'), kim = await person('Kim');
assert.ok(ivy.invite_token && ivy.invite_token !== jon.invite_token);

// The join page data: only that person, plus the event. Unknown or malformed links are 404.
let j = await join('GET', ivy.invite_token);
assert.deepEqual(Object.keys(j.data).sort(), ['allow_nickname', 'allow_photo', 'closed', 'event', 'name', 'nickname', 'status']);
assert.equal(j.data.name, 'Ivy');
assert.equal(j.data.status, 'pending');
assert.equal((await join('GET', 'nope')).status, 404);
assert.equal((await call('GET', '/api/join/bad%20token')).status, 404);
assert.equal((await call('GET', '/join/anything')).status, 200, 'join page is served for any token');
assert.equal((await join('GET', 'demo')).data.name, 'Juan Dela Cruz', 'demo invitation');

// Answering: validated, and final.
assert.equal((await join('POST', ivy.invite_token, { response: 'maybe' })).status, 400);
j = await join('POST', ivy.invite_token, { response: 'yes', nickname: 'Hacker' });
assert.equal(j.status, 200);
assert.equal(j.data.status, 'confirmed');
assert.equal(j.data.nickname, 'Elf I', 'nickname from the form is ignored while the admin owns nicknames');
assert.equal((await join('POST', ivy.invite_token, { response: 'no' })).status, 409, 'first answer is final');
assert.equal((await join('POST', jon.invite_token, { response: 'no' })).data.status, 'declined');
assert.equal((await rawCall('PUT', `/api/join/${kim.invite_token}/photo`, jpegOnly())).status, 409, 'photos off by default');

// Reminder goes to the one person still waiting.
inv = [];
assert.equal((await api('POST', 'invite', { remind: true })).status, 200);
assert.equal(inv[0].filter((l) => l.startsWith('RCPT TO')).length, 1, 'only Kim is reminded');
assert.equal((await api('POST', 'invite', { remind: true })).status, 200, 'a reminder can be repeated');
assert.equal((await api('POST', 'invite')).status, 409);

// Drawing waits until everyone has answered, then uses confirmed people only.
await api('POST', 'themes', { label: 'A' });
await api('POST', 'themes', { label: 'B' });
assert.match((await api('POST', 'stage', { mode: 'random' })).data.error, /not answered/);
assert.equal((await api('PUT', `rsvp/${kim.id}`, { status: 'confirmed' })).status, 200, 'admin can confirm for someone');
assert.equal((await api('PUT', `rsvp/${kim.id}`, { status: 'bogus' })).status, 400);
assert.equal((await api('PUT', 'rsvp/999', { status: 'confirmed' })).status, 404);
r = await api('POST', 'stage', { mode: 'cycle' });
assert.equal(r.status, 200);
assert.deepEqual(r.data.assignments.map((a) => a.giver_name).sort(), ['Ivy', 'Kim'], 'declined Jon is not drawn');
assert.equal((await api('PUT', `assignments/${ivy.id}`, { receiver_id: jon.id, theme_id: r.data.themes[0].id })).status, 400, 'cannot give to someone who declined');

// Sign-ups close once a draw exists.
assert.equal((await api('POST', 'participants', { name: 'Lia', nickname: 'L', email: 'lia@x.com', rsvp: 'pending' })).status, 200, 'adding unstages the draw');
const lia = await person('Lia');
await api('POST', 'invite');
j = await join('POST', lia.invite_token, { response: 'yes' });
assert.equal(j.data.status, 'confirmed', 'open again after the draw was cleared');
await api('PUT', `rsvp/${jon.id}`, { status: 'pending' });
assert.equal((await join('GET', jon.invite_token)).data.status, 'pending', 'admin can reopen an answer');
await api('PUT', `rsvp/${jon.id}`, { status: 'confirmed' });
await api('POST', 'themes', { label: 'C' });
await api('POST', 'themes', { label: 'D' });
assert.equal((await api('POST', 'stage', { mode: 'random' })).status, 200);
await api('POST', 'participants', { name: 'Max', nickname: 'M', email: 'max@x.com', rsvp: 'pending' });
assert.equal((await api('POST', 'stage', { mode: 'random' })).status, 400, 'new pending person blocks the draw');
const max = await person('Max');
assert.equal((await api('PUT', `rsvp/${max.id}`, { status: 'declined' })).status, 200);
st = (await api('POST', 'stage', { mode: 'random' })).data;
assert.equal(st.assignments.length, 4);
assert.equal((await api('POST', 'invite')).status, 409, 'no invitations while a draw exists');
const late = await person('Max');
assert.equal((await join('POST', late.invite_token, { response: 'yes' })).status, 409, 'answers are refused once drawn');
assert.equal((await join('GET', late.invite_token)).data.closed, true);
await api('POST', 'reset');

// Invitees may choose their nickname and add a photo when the admin allows it.
assert.equal((await api('PUT', 'settings', { allow_nickname: true, allow_photo: true })).data.settings.allow_photo, true);
assert.equal((await api('POST', 'participants', { name: 'Ned', email: 'ned@x.com', rsvp: 'pending' })).status, 200, 'nickname optional now');
assert.equal((await api('POST', 'participants', { name: 'Oli', email: 'oli@x.com' })).status, 400, 'but still required for confirmed people');
const ned = await person('Ned');
assert.equal((await api('PUT', `rsvp/${ned.id}`, { status: 'confirmed' })).status, 400, 'admin must set a nickname first');
assert.equal((await join('POST', ned.invite_token, { response: 'yes' })).status, 400, 'invitee must choose one');
assert.equal((await join('POST', ned.invite_token, { response: 'yes', nickname: 'x'.repeat(81) })).status, 400, 'too long');
assert.equal((await rawCall('PUT', `/api/join/${ned.invite_token}/photo`, new Uint8Array([1, 2, 3]))).status, 400, 'photo must be a JPEG');
assert.equal((await rawCall('PUT', `/api/join/${ned.invite_token}/photo`, jpegOnly(300 * 1024))).status, 413);
assert.equal((await rawCall('PUT', `/api/join/${ned.invite_token}/photo`, jpegOnly())).status, 204);
assert.equal((await join('POST', ned.invite_token, { response: 'yes', nickname: ' Neddy ' })).data.nickname, 'Neddy');
assert.equal((await person('Ned')).has_photo, 1, 'the photo is attached to that person');
assert.equal((await api('PUT', `rsvp/${ned.id}`, { status: 'declined' })).status, 200);
assert.equal((await rawCall('PUT', `/api/join/${ned.invite_token}/photo`, jpegOnly())).status, 409, 'no photos once declined');
assert.equal((await api('POST', 'wipe')).data.participants.length, 0);

console.log('ok');
