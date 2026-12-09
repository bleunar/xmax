import assert from 'node:assert/strict';
import { register } from 'node:module';
import { draw, problems } from './src/assign.js';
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
register(`data:text/javascript,${encodeURIComponent(
  "export const resolve = (s, c, next) => s === 'cloudflare:sockets' ? { url: 'data:text/javascript,export const connect = () => {}', shortCircuit: true } : next(s, c);",
)}`);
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
const emptyDb = { prepare: () => ({ bind() { return this; }, all: async () => ({ results: [] }) }) };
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
assert.equal((await worker.fetch(new Request('https://gifts.test/controller/api/state'), { ...env, DEV_NO_AUTH: 'true' })).status, 200,
  'DEV_NO_AUTH=true skips the check (local only)');

console.log('ok');
