import { describe, expect, it } from 'vitest';
import { listenForLogin, LOGIN_PATH } from '../src/loopback';

describe('the login redirect on 127.0.0.1', () => {
  it('hands the first redirect to the app, says so in the browser, then stops listening', async () => {
    const arrived: string[] = [];
    const login = await listenForLogin('s7ate', (url) => arrived.push(url));
    const base = `http://127.0.0.1:${login.port}`;
    // Only its own path.
    expect((await fetch(`${base}/other`)).status).toBe(404);
    expect(arrived).toEqual([]);

    const res = await fetch(`${base}${LOGIN_PATH}?code=c0de&state=s7ate`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.text()).toContain('Signed in. You can close this tab');
    expect(arrived).toEqual([`${base}${LOGIN_PATH}?code=c0de&state=s7ate`]);
    // One login: nobody gets a second one in.
    await expect(fetch(`${base}${LOGIN_PATH}?code=again&state=s7ate`)).rejects.toThrow();
    expect(arrived).toHaveLength(1);
  });

  it('shows a failed login as one, and closes when the app gives up or the time is over', async () => {
    const arrived: string[] = [];
    const failed = await listenForLogin('s7ate', (url) => arrived.push(url));
    const res = await fetch(
      `http://127.0.0.1:${failed.port}${LOGIN_PATH}?login_error=failed&state=s7ate`,
    );
    expect(await res.text()).toContain('Sign-in failed');
    expect(new URL(arrived[0]!).searchParams.get('login_error')).toBe('failed');

    const closed = await listenForLogin('s7ate', () => {});
    closed.close();
    await expect(fetch(`http://127.0.0.1:${closed.port}${LOGIN_PATH}`)).rejects.toThrow();
    const timedOut = await listenForLogin('s7ate', () => {}, 50);
    await new Promise((r) => setTimeout(r, 100));
    await expect(fetch(`http://127.0.0.1:${timedOut.port}${LOGIN_PATH}`)).rejects.toThrow();
  });

  it("keeps listening through requests that aren't this login's", async () => {
    const arrived: string[] = [];
    const login = await listenForLogin('mine', (url) => arrived.push(url));
    const base = `http://127.0.0.1:${login.port}${LOGIN_PATH}`;
    try {
      // Some other program or page on this computer finds the port first.
      expect((await fetch(`${base}?code=x&state=theirs`)).status).toBe(404);
      expect((await fetch(base)).status).toBe(404);
      expect(arrived).toEqual([]);
      // The server's real redirect still gets through.
      const res = await fetch(`${base}?code=c0de&state=mine`);
      expect(await res.text()).toContain('Signed in');
      expect(arrived).toEqual([`${base}?code=c0de&state=mine`]);
    } finally {
      login.close();
    }
  });

  it('listens at a port of its own for each login', async () => {
    const [a, b] = await Promise.all([
      listenForLogin('s7ate', () => {}),
      listenForLogin('s7ate', () => {}),
    ]);
    expect(a.port).not.toBe(b.port);
    expect(a.port).toBeGreaterThan(1023);
    a.close();
    b.close();
  });

  it('survives a request whose address is none', async () => {
    const arrived: string[] = [];
    const login = await listenForLogin('mine', (url) => arrived.push(url));
    const base = `http://127.0.0.1:${login.port}`;
    try {
      expect((await fetch(`${base}//`)).status).toBe(404);
      expect((await fetch(`${base}${LOGIN_PATH}?code=c0de&state=mine`)).status).toBe(200);
      expect(arrived).toHaveLength(1);
    } finally {
      login.close();
    }
  });
});
