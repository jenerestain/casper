// Throwaway SMTP catcher for local/e2e tests (no dependencies). NOT part of the compose stack:
// `infra/scripts/mail-catcher.sh up` runs it in a one-off container next to Kratos.
//   SMTP  :1025  accepts everything, keeps the messages in memory
//   HTTP  :4437  GET /mail -> [{from,to,subject,body,date}]   DELETE /mail -> clear
import http from 'node:http';
import net from 'node:net';

const mails = [];

net
  .createServer((sock) => {
    let data = false;
    let buf = '';
    let cur = { from: '', to: [], raw: '' };
    const say = (l) => sock.write(`${l}\r\n`);
    say('220 casper-sink ESMTP');
    sock.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      for (;;) {
        if (data) {
          cur.raw += buf;
          buf = '';
          const end = cur.raw.indexOf('\r\n.\r\n');
          if (end < 0) return;
          buf = cur.raw.slice(end + 5);
          cur.raw = cur.raw.slice(0, end);
          data = false;
          const [head, ...rest] = cur.raw.split('\r\n\r\n');
          const header = (n) => (head.match(new RegExp(`^${n}:\\s*(.*)$`, 'im')) ?? [])[1] ?? '';
          mails.push({ from: cur.from, to: cur.to, subject: header('Subject'), date: header('Date'), body: decodeQp(rest.join('\r\n\r\n')) });
          cur = { from: '', to: [], raw: '' };
          say('250 OK queued');
          continue;
        }
        const nl = buf.indexOf('\r\n');
        if (nl < 0) return;
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 2);
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === 'EHLO') say('250 casper-sink');
        else if (cmd === 'HELO') say('250 casper-sink');
        else if (cmd === 'MAIL') (cur.from = line.replace(/^MAIL FROM:\s*<?([^>\s]*)>?.*$/i, '$1')), say('250 OK');
        else if (cmd === 'RCPT') (cur.to.push(line.replace(/^RCPT TO:\s*<?([^>\s]*)>?.*$/i, '$1')), say('250 OK'));
        else if (cmd === 'DATA') ((data = true), say('354 end with <CRLF>.<CRLF>'));
        else if (cmd === 'QUIT') (say('221 bye'), sock.end());
        else say('250 OK'); // RSET / NOOP / anything else
      }
    });
    sock.on('error', () => {});
  })
  .listen(1025, '0.0.0.0');

function decodeQp(s) {
  return s.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

http
  .createServer((req, res) => {
    if (req.method === 'DELETE') mails.length = 0;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(mails));
  })
  .listen(4437, '0.0.0.0');
