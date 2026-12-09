// Minimal SMTP client for Gmail over implicit TLS (smtp.gmail.com:465).
// The socket is passed in so this file runs outside Workers (see test.js).

const b64 = (str) => btoa(String.fromCharCode(...new TextEncoder().encode(str)));
const wrap = (s) => s.match(/.{1,76}/g).join('\r\n');

// Bodies are base64, so no line can start with "." and dot-stuffing is not needed.
export function mime(from, { to, subject, text, html }) {
  const b = `b${crypto.randomUUID()}`;
  return [
    `From: Gift Exchange <${from}>`,
    `To: <${to}>`,
    `Subject: =?UTF-8?B?${b64(subject)}?=`,
    `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${b}"`,
    '',
    `--${b}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrap(b64(text)),
    `--${b}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrap(b64(html)),
    `--${b}--`,
  ].join('\r\n');
}

// Sends every message over one session. onResult(message, errorOrNull) runs after each one,
// so progress is saved even if the session dies midway. Auth/connection failures throw.
export async function sendAll(socket, { user, pass }, messages, onResult) {
  const writer = socket.writable.getWriter();
  const reader = socket.readable.pipeThrough(new TextDecoderStream()).getReader();
  const enc = new TextEncoder();
  let buf = '';

  const cmd = async (line, code) => {
    if (line !== null) await writer.write(enc.encode(`${line}\r\n`));
    for (;;) {
      const m = buf.match(/^(\d{3}) .*\r?\n/m); // final reply line: code followed by a space
      if (m) {
        const reply = buf.slice(0, m.index + m[0].length);
        buf = buf.slice(reply.length);
        if (Number(m[1]) !== code) throw new Error(`SMTP: ${reply.trim()}`);
        return reply;
      }
      const { value, done } = await reader.read();
      if (done) throw new Error('SMTP: connection closed');
      buf += value;
    }
  };

  await cmd(null, 220);
  await cmd('EHLO xchange', 250);
  await cmd(`AUTH PLAIN ${b64(`\0${user}\0${pass}`)}`, 235);
  for (const m of messages) {
    try {
      await cmd(`MAIL FROM:<${user}>`, 250);
      await cmd(`RCPT TO:<${m.to}>`, 250);
      await cmd('DATA', 354);
      await cmd(`${mime(user, m)}\r\n.`, 250);
      await onResult(m, null);
    } catch (e) {
      await onResult(m, e.message);
      await cmd('RSET', 250); // throws if the connection is gone, leaving the rest unsent
    }
  }
  await cmd('QUIT', 221).catch(() => {});
  await socket.close();
}
