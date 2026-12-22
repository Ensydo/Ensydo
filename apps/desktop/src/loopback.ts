import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Where a login in the system browser comes back to the app (RFC 8252 §7.3): a page on
 * 127.0.0.1 at a port the OS picked for this login, served by the app while it waits. The server
 * redirects there only for `to=desktop` with this port (routes/auth.ts). A private-use scheme like
 * `ensydo://` can be claimed by any program (and on Android by any app), which then gets the code
 * and, after a hand-off, the master key; a port only one program
 * can hold, and only on this computer.
 */
export const LOGIN_PATH = '/auth';

/** How long the app waits for the browser: the server's login state lasts as long. */
const WAIT_MS = 10 * 60_000;

const page = (done: boolean) =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Ensydo</title><p style="font:16px system-ui;margin:3em;text-align:center">${
    done
      ? 'Signed in. You can close this tab and go back to the app.'
      : 'Sign-in failed. Go back to the app and try again.'
  }</p>`;

export interface LoginListener {
  port: number;
  close(): void;
}

/**
 * Listens for one login's redirect: the first request to LOGIN_PATH carrying this login's `state`
 * is handed to `arrived` (its full URL, like a link) and the listener closes. Anything else gets a
 * 404 and the listener keeps waiting, so another program or page on this computer finding the port
 * can't end the login.
 */
export async function listenForLogin(
  state: string,
  arrived: (url: string) => void,
  waitMs = WAIT_MS,
): Promise<LoginListener> {
  const server: Server = createServer((req, res) => {
    // (`GET //` parses as no URL at all.)
    const url = URL.parse(req.url ?? '/', `http://127.0.0.1:${port}`);
    if (
      !url ||
      req.method !== 'GET' ||
      url.pathname !== LOGIN_PATH ||
      url.searchParams.get('state') !== state
    ) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
      return;
    }
    // One login: no more requests, and the browser's connection goes once the page is out.
    res.on('finish', () => server.closeIdleConnections());
    server.close();
    clearTimeout(timer);
    res
      .writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
        connection: 'close',
      })
      .end(page(url.searchParams.has('code')));
    arrived(url.href);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = (server.address() as AddressInfo).port;
  const close = () => {
    clearTimeout(timer);
    server.close();
    server.closeAllConnections();
  };
  const timer = setTimeout(close, waitMs);
  timer.unref();
  return { port, close };
}
