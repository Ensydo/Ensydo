import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { sleep, type Random } from './random';

/** What a bad connection does to a request */
const FAULTS = {
  /** never reaches the server */
  unsent: 3,
  /** breaks off in the middle of the request's body */
  cutRequest: 3,
  /** the server did it, its answer never comes */
  lostAnswer: 5,
  /** the answer breaks off in the middle */
  cutAnswer: 3,
  /** takes a while, on the way there or back */
  slow: 6,
  /** arrives twice, one after the other */
  twice: 3,
  /** arrives twice at the same time */
  twiceAtOnce: 3,
  /** a proxy in front of the server says no */
  unavailable: 2,
};
export type Fault = keyof typeof FAULTS;

interface Answer {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

/**
 * One device's way to the server: everything it sends goes through here, and here it's cut, held
 * up or doubled. Only the app's own API: how a browser loads a page isn't this test's.
 */
export class Line {
  readonly #server: http.Server;
  readonly #agent = new http.Agent({ keepAlive: false });
  readonly #streams = new Set<http.ServerResponse>();
  /** 0: a perfect line */
  faults = 0;
  offline = false;
  /** Up to this long (ms) the answer to a push takes, on a line without faults too */
  late = 0;
  /** Faults met, by kind */
  readonly met: Partial<Record<Fault, number>> = {};
  /** Requests on their way */
  open = 0;
  /** What the server said to a file's copy, each side `list file` */
  onCopy: (copy: { from: string; to: string; status: number }) => void = () => {};

  private constructor(
    readonly name: string,
    readonly target: string,
    readonly address: string,
    readonly random: Random,
    readonly log: (what: string) => void,
  ) {
    this.#server = http.createServer((req, res) => {
      this.open++;
      this.#carry(req, res)
        .catch(() => res.destroy())
        .finally(() => this.open--);
    });
  }

  static async open(
    name: string,
    target: string,
    address: string,
    random: Random,
    log: (what: string) => void,
  ) {
    const line = new Line(name, target, address, random, log);
    await new Promise<void>((done) => line.#server.listen(0, '127.0.0.1', done));
    return line;
  }

  get url() {
    return `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
  }

  /** The event streams end, as when a phone changes networks */
  drop() {
    for (const s of this.#streams) s.destroy();
  }

  async close() {
    this.drop();
    this.#server.closeAllConnections();
    await new Promise((done) => this.#server.close(done));
  }

  #headers(req: http.IncomingMessage) {
    const { host } = new URL(this.target);
    const headers: http.OutgoingHttpHeaders = {
      ...req.headers,
      host,
      'x-forwarded-for': this.address,
    };
    delete headers.connection;
    delete headers['transfer-encoding'];
    if (headers.origin) headers.origin = this.target;
    if (headers.referer) headers.referer = String(headers.referer).replace(this.url, this.target);
    return headers;
  }

  #ask(req: http.IncomingMessage, body: Buffer, stopAfter?: number) {
    return new Promise<Answer>((done, failed) => {
      const headers = this.#headers(req);
      if (body.length || req.method !== 'GET') headers['content-length'] = body.length;
      const up = http.request(
        `${this.target}${req.url}`,
        { method: req.method, headers, agent: this.#agent },
        (res) => {
          const parts: Buffer[] = [];
          res.on('data', (d: Buffer) => parts.push(d));
          res.on('error', failed);
          res.on('end', () =>
            done({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(parts) }),
          );
          const [, to, id] = /^\/api\/spaces\/([^/]+)\/files\/([^/]+)\/copy$/.exec(req.url!) ?? [];
          if (to && id) {
            const { from, source } = JSON.parse(body.toString()) as Record<string, string>;
            this.onCopy({
              from: `${from} ${source ?? id}`,
              to: `${to} ${id}`,
              status: res.statusCode!,
            });
          }
        },
      );
      up.on('error', failed);
      if (stopAfter === undefined) up.end(body);
      else
        up.write(body.subarray(0, stopAfter), () => {
          up.destroy();
          failed(new Error('cut'));
        });
    });
  }

  /** The event stream, passed on as it comes */
  #stream(req: http.IncomingMessage, res: http.ServerResponse) {
    this.#streams.add(res);
    const up = http.get(
      `${this.target}${req.url}`,
      { headers: this.#headers(req), agent: this.#agent },
      (from) => {
        res.writeHead(from.statusCode!, from.headers);
        res.flushHeaders();
        from.pipe(res);
        from.on('error', () => res.destroy());
        from.on('close', () => res.destroy());
      },
    );
    up.on('error', () => res.destroy());
    res.on('close', () => {
      this.#streams.delete(res);
      up.destroy();
    });
  }

  #pick(path: string): Fault | null {
    // (Signing in and the page's files are how the test gets to its start.)
    if (!path.startsWith('/api/') || path.startsWith('/api/auth/')) return null;
    return this.random.chance(this.faults) ? this.random.weighted(FAULTS) : null;
  }

  async #carry(req: http.IncomingMessage, res: http.ServerResponse) {
    const parts: Buffer[] = [];
    for await (const part of req) parts.push(part as Buffer);
    const body = Buffer.concat(parts);
    const path = req.url!;
    if (this.offline && path.startsWith('/api/')) return void res.destroy();
    if (path.startsWith('/api/sync/events')) return this.#stream(req, res);
    let fault = this.#pick(path);
    // (Nothing to cut.)
    if (fault === 'cutRequest' && body.length < 2) fault = 'unsent';
    if (fault) {
      this.met[fault] = (this.met[fault] ?? 0) + 1;
      this.log(`~ ${fault}: ${req.method} ${path.split('?')[0]}`);
    }
    switch (fault) {
      case 'unsent':
        return void res.destroy();
      case 'unavailable':
        return void res.writeHead(503).end();
      case 'cutRequest':
        await this.#ask(req, body, 1 + this.random.below(body.length - 1)).catch(() => undefined);
        return void res.destroy();
    }
    const before = fault === 'slow' && this.random.chance(0.5);
    const long = 200 + this.random.below(2500);
    if (before) await sleep(long);
    let answer: Answer;
    if (fault === 'twiceAtOnce') {
      const [first, second] = await Promise.allSettled([
        this.#ask(req, body),
        this.#ask(req, body),
      ]);
      const got = first.status === 'fulfilled' ? first : second;
      if (got.status === 'rejected') throw got.reason;
      answer = got.value;
    } else {
      if (fault === 'twice') await this.#ask(req, body);
      answer = await this.#ask(req, body);
    }
    if (this.late && path.startsWith('/api/sync/push')) await sleep(this.random.below(this.late));
    if (fault === 'lostAnswer' || this.offline) return void res.destroy();
    if (fault === 'slow' && !before) await sleep(long);
    const headers = { ...answer.headers };
    delete headers.connection;
    delete headers['transfer-encoding'];
    const empty = answer.status === 204 || answer.status === 304;
    if (!empty && req.method !== 'HEAD') headers['content-length'] = String(answer.body.length);
    res.writeHead(answer.status, headers);
    if (fault === 'cutAnswer') {
      res.flushHeaders();
      res.write(answer.body.subarray(0, this.random.below(Math.max(1, answer.body.length))));
      await sleep(5);
      return void res.destroy();
    }
    res.end(answer.body);
  }
}
