/**
 * What a phone's update goes through, for updates.sh, in a container of ways.yaml: GitHub's side (as
 * api.github.com, port 443: the list of releases and the APK, from /feed) and the phone's side (plain on
 * 8080, https on 8443: the app's releases from today's server, everything else from the released one, its
 * download page too: the image under test has no web app. Today's page is app-handoff.spec.ts's).
 *
 * Nothing real is asked: the servers reach this one under GitHub's name, with a throwaway certificate.
 * /feed/mode says what goes wrong, in words:
 *   cut       the first download breaks off half way (the ones after it don't)
 *   damaged   one byte of the APK is another
 *   foreign   the APK is signed by somebody else
 *   nameless  the phone doesn't say which Android it has
 *   next      the release after this one
 */
import { createReadStream, readFileSync, statSync } from 'node:fs';
import * as http from 'node:http';
import * as https from 'node:https';
import { Transform } from 'node:stream';

const FEED = '/feed';
const tls = { cert: readFileSync(`${FEED}/cert.pem`), key: readFileSync(`${FEED}/key.pem`) };
const mode = () => new Set(readFileSync(`${FEED}/mode`, 'utf8').split(/\s+/));

/** Its one release, as GitHub tells it: `next` is the one after it. */
function releases(next: boolean) {
  const [version, build] = next ? ['0.717.0', 2000000001] : ['0.716.0', 2000000000];
  const name = `ensydo-${version}-0123abc-play.apk`;
  const url = `https://api.github.com/asset/${next ? 'next' : 'native'}`;
  return [
    {
      tag_name: `v${version}`,
      body: `What changed\n\nensydo-android: 26\nensydo-build: ${build}\n`,
      published_at: '2026-12-26T00:00:00Z',
      assets: [{ name, size: statSync(file(next)).size, url, browser_download_url: url }],
    },
  ];
}
function file(next: boolean) {
  return `${FEED}/${next ? 'next' : mode().has('foreign') ? 'foreign' : 'native'}.apk`;
}

const github: http.RequestListener = (req, res) => {
  const next = req.url!.includes('next');
  if (req.url!.startsWith('/repos/')) {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(releases(next)));
  } else if (req.url!.startsWith('/asset/')) {
    const path = file(next);
    const { size } = statSync(path);
    res.setHeader('content-length', size);
    const damaged = mode().has('damaged');
    let at = 0;
    createReadStream(path)
      .pipe(
        new Transform({
          transform(chunk: Buffer, _, done) {
            const middle = Math.floor(size / 2) - at;
            if (damaged && middle >= 0 && middle < chunk.length) chunk[middle]! ^= 0xff;
            at += chunk.length;
            done(null, chunk);
          },
        }),
      )
      .pipe(res);
  } else {
    res.writeHead(404).end();
  }
};

let cuts = 0;
const phone: http.RequestListener = (req, res) => {
  const now = mode();
  const app = req.url!.startsWith('/api/app/');
  const headers = { ...req.headers, host: 'localhost:8080' };
  const asks = `phone asks: ${req.method} ${req.url} as ${headers['user-agent'] ?? 'nobody'}`;
  const list = req.url === '/api/app/releases';
  // Read below, so not compressed.
  if (list) delete headers['accept-encoding'];
  if (now.has('nameless')) delete headers['user-agent'];
  if (!now.has('cut')) cuts = 0;
  const cut = now.has('cut') && req.url!.startsWith('/api/app/download/') && cuts++ === 0;
  const host = !app ? 'v0.715.0' : now.has('next') ? 'next' : 'updates';
  const on = http.request(
    { host, port: 8080, method: req.method, path: req.url, headers },
    (answer) => {
      const told = { ...answer.headers };
      // The next try asks again, as a phone does whose download was no good.
      if (app) told['cache-control'] = 'no-store';
      res.writeHead(answer.statusCode!, told);
      if (app && !list) console.log(`${asks}: ${answer.statusCode} ${told.location ?? ''}`);
      const body: Buffer[] = [];
      let left = cut ? Number(told['content-length']) / 2 : Infinity;
      answer.on('data', (chunk: Buffer) => {
        if (left <= 0) return;
        if (list) body.push(chunk);
        left -= chunk.length;
        if (!res.write(chunk)) {
          answer.pause();
          res.once('drain', () => answer.resume());
        }
        if (left > 0) return;
        console.log('  cut off');
        setTimeout(() => {
          res.destroy();
          answer.destroy();
        }, 1000);
      });
      answer.on('end', () => {
        if (left > 0) res.end();
        if (!list) return;
        const text = Buffer.concat(body).toString();
        const offered = answer.statusCode === 200 ? (JSON.parse(text) as unknown[]).length : 'none';
        console.log(`${asks}: ${answer.statusCode}, releases: ${offered}`);
      });
      answer.on('error', () => {
        // (Not when the phone hung up.)
        if (!res.destroyed) console.log('  broken off');
        res.destroy();
      });
    },
  );
  on.on('error', () => res.destroy());
  res.on('close', () => on.destroy());
  req.pipe(on);
};

https.createServer(tls, github).listen(443);
http.createServer(phone).listen(8080);
https.createServer(tls, phone).listen(8443);
