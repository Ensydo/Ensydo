import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

/** dev/download-artifact.sh against a stand-in for GitHub's API and its storage. */
const SCRIPT = resolve(import.meta.dirname, '../../../dev/download-artifact.sh');

// A zip with the one file `image.tar` ("the image\n"), stored.
const ZIP = Buffer.from(
  'UEsDBBQAAAAAAAAAIQA6LyHUCgAAAAoAAAAJAAAAaW1hZ2UudGFydGhlIGltYWdlClBLAQIUAxQAAAAAAAAAIQA6LyHUCgAAAAoAAAAJAAAAAAAAAAAAAACkAQAAAABpbWFnZS50YXJQSwUGAAAAAAEAAQA3AAAAMQAAAAAA',
  'base64',
);

let dir: string;
let server: Server;
/** What each download gets, in turn; the last one again after that. */
let answers: ('whole' | 'crawl' | 'broken' | 'error' | 'cut')[];
let downloads: number;
let artifacts: object[];
const open = new Set<NodeJS.Timeout>();

const artifact = (over: object = {}) => ({
  id: 7,
  name: 'test-image',
  expired: false,
  created_at: '2026-12-28T10:00:00Z',
  digest: `sha256:${createHash('sha256').update(ZIP).digest('hex')}`,
  ...over,
});

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'artifact-'));
  mkdirSync(join(dir, 'out'));
  downloads = 0;
  artifacts = [artifact()];
  server = createServer((req, res) => {
    const url = req.url ?? '';
    if (url.startsWith('/repos/o/r/actions/runs/5/artifacts?name=test-image')) {
      res.end(JSON.stringify({ artifacts }));
    } else if (url === '/repos/o/r/actions/artifacts/7/zip') {
      res.writeHead(302, { location: '/storage' }).end();
    } else if (url === '/storage') {
      const answer = answers[Math.min(downloads++, answers.length - 1)];
      if (answer === 'whole') res.end(ZIP);
      else if (answer === 'broken') res.end(Buffer.concat([ZIP, Buffer.from('x')]));
      else if (answer === 'error') res.writeHead(503).end();
      else if (answer === 'cut') {
        res.writeHead(200, { 'content-length': ZIP.length });
        res.write(ZIP.subarray(0, 20), () => res.destroy());
      } else {
        // A byte every 10 ms: always something, never enough.
        res.writeHead(200, { 'content-length': ZIP.length });
        let i = 0;
        const t = setInterval(() => {
          if (i < ZIP.length) res.write(ZIP.subarray(i, ++i));
          else res.end();
        }, 10);
        open.add(t);
        res.on('close', () => clearInterval(t));
      }
    } else res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
});

afterEach(async () => {
  for (const t of open) clearInterval(t);
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  rmSync(dir, { recursive: true, force: true });
});

const run = (env: Record<string, string> = {}) =>
  new Promise<{ code: number; out: string }>((done) => {
    execFile(
      SCRIPT,
      ['test-image'],
      {
        cwd: join(dir, 'out'),
        env: {
          PATH: process.env.PATH,
          GH_TOKEN: 'secret-token',
          GITHUB_REPOSITORY: 'o/r',
          GITHUB_RUN_ID: '5',
          GITHUB_API_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
          RUNNER_TEMP: dir,
          ARTIFACT_MIN_SPEED: '10000',
          ARTIFACT_SLOW_TIME: '1',
          ARTIFACT_ERROR_PAUSE: '0',
          ...env,
        },
      },
      (e, stdout, stderr) => done({ code: e ? Number(e.code) : 0, out: stdout + stderr }),
    );
  });
const image = () => readFileSync(join(dir, 'out', 'image.tar'), 'utf8');

it('downloads and unpacks the artifact', async () => {
  answers = ['whole'];
  const r = await run();
  expect(r).toMatchObject({ code: 0 });
  expect(image()).toBe('the image\n');
  expect(downloads).toBe(1);
  expect(r.out).not.toContain('secret-token');
});

it('starts a crawling download again on a new connection', async () => {
  answers = ['crawl', 'whole'];
  const r = await run();
  expect(r.out).toContain('try 1 of 3');
  expect(r.code).toBe(0);
  expect(image()).toBe('the image\n');
  expect(downloads).toBe(2);
});

it('lets the last try take its time', async () => {
  answers = ['crawl'];
  const r = await run();
  expect(r.code).toBe(0);
  expect(image()).toBe('the image\n');
  expect(downloads).toBe(3);
});

it('never unpacks what does not match its checksum', async () => {
  answers = ['broken'];
  const r = await run();
  expect(r.code).toBe(1);
  expect(r.out).toContain("the checksum doesn't match");
  expect(() => image()).toThrow();
});

it.each(['error', 'cut'] as const)('gets over one %s, and fails when it stays', async (bad) => {
  answers = [bad, 'whole'];
  expect((await run()).code).toBe(0);
  expect(image()).toBe('the image\n');

  rmSync(join(dir, 'out', 'image.tar'));
  downloads = 0;
  answers = [bad];
  const r = await run();
  expect(r.code).toBe(1);
  expect(r.out).toContain("couldn't download artifact test-image");
  expect(downloads).toBe(3);
  expect(() => image()).toThrow();
});

it('takes the newest artifact of the name, and says so when there is none', async () => {
  answers = ['whole'];
  artifacts = [artifact(), artifact({ id: 6, created_at: '2026-12-28T09:00:00Z' })];
  expect((await run()).code).toBe(0);
  artifacts = [artifact({ expired: true })];
  const none = await run();
  expect(none.code).toBe(1);
  expect(none.out).toContain('no artifact test-image');
});
