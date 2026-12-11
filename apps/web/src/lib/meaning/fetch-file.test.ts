import { describe, expect, it, vi } from 'vitest';
import { Failure, fetchFile } from './fetch-file';

const URL_ = 'https://ensydo.example/api/models/abc.gz';

/** A fetch that answers each call with the next of `answers` (a status, or 'throw') */
function fake(...answers: (number | 'throw')[]) {
  return vi.fn(async (_u: string | URL | Request, _init?: RequestInit) => {
    const a = answers.shift();
    if (a === undefined || a === 'throw') throw new TypeError('Failed to fetch');
    return new Response(a === 200 ? 'gz' : null, { status: a });
  });
}

const urls = (f: ReturnType<typeof fake>) => f.mock.calls.map((c) => String(c[0]));

describe('fetchFile', () => {
  it('downloads straight away, without cookies or referrer', async () => {
    const get = fake(200);
    expect(await new Response(await fetchFile(URL_, get)).text()).toBe('gz');
    expect(urls(get)).toEqual([URL_]);
    expect(get.mock.calls[0]![1]).toEqual({ credentials: 'omit', referrerPolicy: 'no-referrer' });
  });

  it('goes through the server when the bucket can’t be reached', async () => {
    const get = fake('throw', 200);
    expect(await new Response(await fetchFile(URL_, get)).text()).toBe('gz');
    expect(urls(get)).toEqual([URL_, `${URL_}?via=server`]);
  });

  it('goes through the server when the bucket refuses', async () => {
    const get = fake(403, 200);
    await fetchFile(URL_, get);
    expect(urls(get)).toEqual([URL_, `${URL_}?via=server`]);
  });

  it('doesn’t ask again after too many downloads', async () => {
    const get = fake(429, 200);
    await expect(fetchFile(URL_, get)).rejects.toMatchObject({ code: 'network' });
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('fails as a network failure when both ways fail', async () => {
    await expect(fetchFile(URL_, fake('throw', 'throw'))).rejects.toBeInstanceOf(Failure);
    await expect(fetchFile(URL_, fake(404, 404))).rejects.toThrow(/said 404/);
  });
});
